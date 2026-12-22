import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, asc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import {
  products,
  productColumns,
  type Product,
  type NewProduct,
} from './products.schema.js';
import type { ListProductsQuery } from './products.schemas.js';
import { AiEmbeddingModels, AiService } from '@nestjs/ai'; // value imports: DI tokens, NOT `import type`
import { defaultModelId } from '../embeddings/default-model-id.js';
import { formatQuery } from '../embeddings/model-format.js';
import { maxVectorDistance } from '../embeddings/vector-threshold.js';
import { QueryEmbeddingCache } from '../embeddings/query-embedding-cache.js';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { SpendGuard } from '../usage/spend-guard.js'; // value import: DI token
import { productEmbeddings } from '../embeddings/product-embeddings.schema.js';

export type Page<T> = { items: T[]; nextCursor: number | null };
// RRF constant from the original paper (Cormack 2009). Bigger k = ranks
// matter less, being in BOTH lists matters more. 60 is the common default.
const RRF_K = 60;
// How many top results each list (full-text, vector) gives to the merge.
// Must be >= max `limit` (50 in searchProductsQuerySchema).
const CANDIDATES = 50;
// pg_trgm word similarity a name needs to be suggested (0..1).
const WORD_SIMILARITY = 0.5;
// A hanging provider must not hold a search (library default: 60 s). Local
// bge-m3 answers in ~15 ms, ~0.6 s when Ollama has to load it first.
const QUERY_EMBEDDING_TIMEOUT_MS = 3000;

// The SKU of one size/colour ("WSH12-28-Red") finds its parent product.
const variantSku = (q: string) =>
  sql`${products.variantSkus} @> array[lower(${q})]::text[]`;
const exactSku = (q: string) =>
  sql`(lower(${products.sku}) = lower(${q}) or ${variantSku(q)})`;
// Imported rows are read-only here: the next sync would undo the change.
const manual = eq(products.source, 'manual');

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);
  private readonly maxDistanceOverride: number | undefined;

  constructor(
    @Inject(DRIZZLE) private readonly db: NodePgDatabase,
    config: ConfigService<Env, true>,
    private readonly queryCache: QueryEmbeddingCache,
    private readonly spend: SpendGuard,
    // Both undefined when no embedding provider is configured
    // (AiModule not registered) → search is full-text only.
    @Optional() private readonly ai?: AiService,
    @Optional() private readonly models?: AiEmbeddingModels,
  ) {
    this.maxDistanceOverride = config.get('VECTOR_MAX_DISTANCE', {
      infer: true,
    });
  }

  // maxPriceCents: a hard budget filter in SQL, so the agent can't suggest
  // products over budget however the model words its answer.
  async search(
    q: string,
    limit: number,
    maxPriceCents?: number,
  ): Promise<Product[]> {
    const model = defaultModelId(this.models);
    if (!this.ai || !model) return this.fullTextSearch(q, limit, maxPriceCents);

    // Normalized text is both the cache key and what gets embedded, so a
    // hit is exactly what the provider would return. Model is fixed per process.
    const key = q.trim().replace(/\s+/g, ' ').toLowerCase();
    let vector = this.queryCache.get(key);
    if (!vector) {
      // Over the cap (or spend unknown): a cached vector is free, a new one is not.
      if (this.spend.refusal('search')) {
        return this.fullTextSearch(q, limit, maxPriceCents);
      }
      try {
        const { embedding } = await this.ai.embed({
          value: formatQuery(model, key),
          label: 'search', // usage totals
          timeout: QUERY_EMBEDDING_TIMEOUT_MS,
          // Voyage embeds queries differently from documents; others ignore it.
          providerOptions: { voyage: { inputType: 'query' } },
        });
        vector = embedding;
        this.queryCache.set(key, vector);
      } catch (err) {
        // Fail open: provider down / rate-limited → worse ranking, not an error.
        this.logger.warn(
          `Embedding failed, full-text fallback: ${String(err)}`,
        );
        return this.fullTextSearch(q, limit, maxPriceCents);
      }
    }
    return this.hybridSearch(q, vector, model, limit, maxPriceCents);
  }

  // As-you-type suggestions: SKU prefix matches first, then names by
  // trigram word similarity (prefixes and typos: "runni", "parca").
  // Never calls the embedding provider.
  async suggest(q: string, limit: number): Promise<Product[]> {
    // Escape LIKE wildcards so "%" and "_" match themselves.
    const skuPrefix = q.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
    return this.db.transaction(async (tx) => {
      // Default 0.6 misses one-letter typos in short words ("parca" = 0.5).
      await tx.execute(
        sql`set local pg_trgm.word_similarity_threshold = ${sql.raw(String(WORD_SIMILARITY))}`,
      );
      // Two indexed queries instead of one OR: each stops after `limit` rows.
      const bySku = await tx
        .select(productColumns)
        .from(products)
        .where(sql`lower(${products.sku}) like ${skuPrefix}`)
        .orderBy(sql`lower(${products.sku})`)
        .limit(limit);
      // Order by distance only: an id tie-break would sort every name at
      // distance 0 (thousands for "black") and lose the index order.
      const byName = await tx
        .select(productColumns)
        .from(products)
        .where(sql`${q} <% ${products.name}`)
        .orderBy(sql`${q} <<-> ${products.name}`)
        .limit(limit);
      const seen = new Set(bySku.map((p) => p.id));
      return [...bySku, ...byName.filter((p) => !seen.has(p.id))].slice(
        0,
        limit,
      );
    });
  }

  private async hybridSearch(
    q: string,
    vector: number[],
    model: string,
    limit: number,
    maxPriceCents?: number,
  ): Promise<Product[]> {
    const withinBudget =
      maxPriceCents === undefined
        ? sql`true`
        : sql`${products.priceCents} <= ${maxPriceCents}`;
    // Only the vector list is cut: full-text matches are always relevant.
    const maxDist = maxVectorDistance(model, this.maxDistanceOverride);
    const withinDistance =
      maxDist === null ? sql`true` : sql`dist <= ${maxDist}`;
    const tsq = sql`(websearch_to_tsquery('english', ${q})
                  || websearch_to_tsquery('simple', ${q}))`;

    // Type modifier (768) can't be a bind parameter → sql.raw.
    // Safe ONLY because it's checked to be a plain integer first.
    const dims = vector.length;
    if (!Number.isInteger(dims) || dims <= 0)
      throw new Error(`bad dims ${dims}`);
    const vec = sql.raw(`vector(${dims})`);
    // pgvector accepts the text form '[0.1,0.2,…]', sent as a normal parameter.
    const qvec = sql`${JSON.stringify(vector)}::${vec}`;

    const ranked = await this.db.transaction(async (tx) => {
      // HNSW returns at most ef_search rows (default 40) → LIMIT 50 would
      // silently give 40. SET LOCAL lasts only until this transaction ends.
      await tx.execute(sql.raw(`set local hnsw.ef_search = ${CANDIDATES}`));
      // A filter applied after the index scan would drop the nearest
      // ef_search rows when all are over budget, and return nothing even if
      // cheaper matches exist further away. Iterative scan (pgvector 0.8+)
      // keeps scanning until enough rows pass the filter.
      if (maxPriceCents !== undefined) {
        await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
      }

      const { rows } = await tx.execute<{ id: number; score: number }>(sql`
        with fts as (
          select ${products.id} as id,
                 ${exactSku(q)} as exact_sku,
                 row_number() over (order by ${exactSku(q)} desc, ts_rank(${products.search}, ${tsq}) desc, ${products.id}) as rank
          from ${products}
          where (${products.search} @@ ${tsq} or ${variantSku(q)}) and ${withinBudget}
          order by rank
          limit ${CANDIDATES}
        ),
        vec as (
          select id, row_number() over (order by dist, id) as rank
          from (
            -- Must match the partial index exactly: same cast + same WHERE model.
            select ${productEmbeddings.productId} as id,
                   ${productEmbeddings.embedding}::${vec} <=> ${qvec} as dist
            from ${productEmbeddings}
            join ${products} on ${products.id} = ${productEmbeddings.productId}
            where ${productEmbeddings.model} = ${model} and ${withinBudget}
            order by dist
            limit ${CANDIDATES}
          ) nearest
          -- After the index scan + limit, so HNSW is still used.
          where ${withinDistance}
        )
        select coalesce(fts.id, vec.id) as id,
               coalesce(1.0 / (${RRF_K} + fts.rank), 0)
             + coalesce(1.0 / (${RRF_K} + vec.rank), 0) as score
        from fts
        full outer join vec on vec.id = fts.id
        -- An exact SKU is what the shopper asked for: never lose it to a
        -- vector neighbour with an equal RRF score.
        order by coalesce(fts.exact_sku, false) desc, score desc, id
        limit ${limit}
      `);
      return rows;
    });

    if (ranked.length === 0) return [];
    const ids = ranked.map((r) => r.id);
    const found = await this.db
      .select(productColumns)
      .from(products)
      .where(inArray(products.id, ids));

    // IN (...) returns rows in any order → restore RRF order.
    const byId = new Map(found.map((p) => [p.id, p]));
    return ids.flatMap((id) => byId.get(id) ?? []); // ?? []: product deleted in between
  }

  private async fullTextSearch(
    q: string,
    limit: number,
    maxPriceCents?: number,
  ): Promise<Product[]> {
    // One user string → two tsqueries, OR-ed: simple matches codes, english matches words.
    // ${q} is sent as a bind parameter, never concatenated → no SQL injection.
    // Words are OR-ed too (any word matches, ts_rank puts more matches first):
    // with no vector list, AND loses most long queries (ESCI eval: nDCG
    // 33.8 → 49.4). Hybrid keeps AND: there OR noise costs ~3 points.
    // ' & ' with spaces = the operator; a lexeme never contains spaces.
    const anyWord = (config: string) =>
      sql`replace(plainto_tsquery(${config}::regconfig, ${q})::text, ' & ', ' | ')::tsquery`;
    const query = sql`(${anyWord('english')} || ${anyWord('simple')})`;

    return this.db
      .select(productColumns)
      .from(products)
      .where(
        and(
          sql`(${products.search} @@ ${query} or ${variantSku(q)})`,
          maxPriceCents === undefined
            ? undefined
            : lte(products.priceCents, maxPriceCents),
        ),
      )
      .orderBy(
        sql`${exactSku(q)} desc`,
        sql`ts_rank(${products.search}, ${query}) desc`,
        asc(products.id), // tie-break: equal rank → stable order
      )
      .limit(limit);
  }

  async list({ limit, after }: ListProductsQuery): Promise<Page<Product>> {
    const rows = await this.db
      .select(productColumns)
      .from(products)
      .where(after ? gt(products.id, after) : undefined) // undefined without WHERE
      .orderBy(asc(products.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async create(data: NewProduct): Promise<Product> {
    const [row] = await this.db
      .insert(products)
      .values(data)
      .returning(productColumns);
    return row;
  }

  async findById(id: number): Promise<Product | null> {
    const [row] = await this.db
      .select(productColumns)
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    return row ?? null;
  }

  // null = not found or imported; findById tells which.
  async update(
    id: number,
    changes: Partial<NewProduct>,
  ): Promise<Product | null> {
    const [row] = await this.db
      .update(products)
      .set(changes)
      .where(and(eq(products.id, id), manual))
      .returning(productColumns);
    return row ?? null;
  }

  async remove(id: number): Promise<boolean> {
    const deleted = await this.db
      .delete(products)
      .where(and(eq(products.id, id), manual))
      .returning({ id: products.id });
    return deleted.length > 0;
  }
}
