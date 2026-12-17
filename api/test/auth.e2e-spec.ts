import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { ApiKeysService } from '../src/auth/api-keys.service.js';
import { apiKeys } from '../src/auth/api-keys.schema.js';

const product = { sku: 'AUTH-1', name: 'Auth Product', priceCents: 100 };

describe('API key auth (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let keys: ApiKeysService;

  const server = () => app.getHttpServer();
  const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    keys = app.get(ApiKeysService);
  });

  beforeEach(async () => {
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
    await db.execute(
      sql`truncate products, product_embeddings, api_keys restart identity`,
    );
  });

  afterAll(async () => {
    await app.close();
  });

  describe('public reads (no key)', () => {
    it.each([
      ['GET /', '/', 200],
      ['GET /health', '/health', 200],
      ['GET /products', '/products', 200],
      ['GET /products/search', '/products/search?q=bag', 200],
      // 404, not 401: the guard let it through, the product just doesn't exist.
      ['GET /products/:id', '/products/999', 404],
    ])('%s → %i', async (_, path, status) => {
      await request(server()).get(path).expect(status);
    });
  });

  describe('product reads: key optional, but checked when sent', () => {
    // @Authenticate({ optional: true }): a sent key must be valid, so a dead
    // key fails loudly instead of silently falling back to anonymous.
    const reads = [
      ['GET /products', '/products', 200],
      ['GET /products/search', '/products/search?q=bag', 200],
      ['GET /products/:id', '/products/999', 404],
    ] as const;

    it.each(reads)('%s with a valid key → %i', async (_, path, status) => {
      const { key } = await keys.create('e2e');
      await request(server()).get(path).set(bearer(key)).expect(status);
    });

    it.each(reads)('%s with a wrong secret → 401', async (_, path) => {
      const { id } = await keys.create('e2e');
      await request(server())
        .get(path)
        .set(bearer(`cas_${id}_wrong-secret`))
        .expect(401);
    });

    it.each(reads)('%s with a revoked key → 401', async (_, path) => {
      const { key, id } = await keys.create('e2e');
      await keys.revoke(id);
      await request(server()).get(path).set(bearer(key)).expect(401);
    });

    // @Public(): the key is never looked at, even a garbage one.
    it.each([
      ['GET /', '/'],
      ['GET /health', '/health'],
    ])('%s ignores a bad key → 200', async (_, path) => {
      await request(server()).get(path).set(bearer('cas_bad_key')).expect(200);
    });
  });

  describe('writes without a valid key → 401', () => {
    // Every write route. A new write route must be added here, and it is
    // closed even if forgotten (global guard), so this list can only lag safely.
    const writes = [
      ['POST /products', () => request(server()).post('/products')],
      ['PATCH /products/:id', () => request(server()).patch('/products/1')],
      ['DELETE /products/:id', () => request(server()).delete('/products/1')],
    ] as const;

    it.each(writes)('%s with no key', async (_, call) => {
      const res = await call().send(product).expect(401);
      expect(res.headers['www-authenticate']).toBe('Bearer realm="api"');
      expect(res.body).toMatchObject({ errorCode: 'missing_credentials' });
    });

    it.each(writes)('%s with a wrong secret', async (_, call) => {
      const { id } = await keys.create('e2e');
      await call()
        .set(bearer(`cas_${id}_wrong-secret`))
        .send(product)
        .expect(401);
    });

    it('unknown key id → 401', async () => {
      const { key, id } = await keys.create('e2e');
      const forged = key.replace(id, '0000000000000000');
      await request(server())
        .post('/products')
        .set(bearer(forged))
        .send(product)
        .expect(401);
    });

    it('token without the cas_ prefix → 401', async () => {
      await request(server())
        .post('/products')
        .set(bearer('not-an-api-key'))
        .send(product)
        .expect(401);
    });

    it('revoked key → 401 on the very next request (no restart)', async () => {
      const { key, id } = await keys.create('e2e');
      await request(server())
        .post('/products')
        .set(bearer(key))
        .send(product)
        .expect(201);

      await expect(keys.revoke(id)).resolves.toBe(true);

      await request(server())
        .post('/products')
        .set(bearer(key))
        .send({ ...product, sku: 'AUTH-2' })
        .expect(401);
    });

    it('expired key → 401', async () => {
      const { key, id } = await keys.create('e2e', 30);
      await db
        .update(apiKeys)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(apiKeys.id, id));

      await request(server())
        .post('/products')
        .set(bearer(key))
        .send(product)
        .expect(401);
    });
  });

  it('a valid key can create, update and delete', async () => {
    const { key } = await keys.create('e2e');

    const created = await request(server())
      .post('/products')
      .set(bearer(key))
      .send(product)
      .expect(201);
    const id = (created.body as { id: number }).id;

    await request(server())
      .patch(`/products/${id}`)
      .set(bearer(key))
      .send({ priceCents: 200 })
      .expect(200);
    await request(server())
      .delete(`/products/${id}`)
      .set(bearer(key))
      .expect(204);
  });

  describe('ApiKeysService', () => {
    it('stores only the SHA-256 of the key, never the key itself', async () => {
      const { key, id } = await keys.create('magento-adapter');

      const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, id));
      expect(row.name).toBe('magento-adapter');
      expect(row.hash).toBe(
        createHash('sha256').update(key).digest('base64url'),
      );
      // Whole secret: base64url may itself contain '_', so split('_') could
      // yield a 1-char fragment that appears by chance (flaky).
      expect(JSON.stringify(row)).not.toContain(key.slice(`cas_${id}_`.length));
      expect(key).toMatch(new RegExp(`^cas_${id}_.+`));
    });

    it('sets expiresAt N days ahead, or null when no days given', async () => {
      const before = Date.now();
      const limited = await keys.create('e2e', 2);
      const forever = await keys.create('e2e');

      const twoDays = 2 * 24 * 60 * 60 * 1000;
      expect(limited.expiresAt!.getTime()).toBeGreaterThanOrEqual(
        before + twoDays,
      );
      expect(limited.expiresAt!.getTime()).toBeLessThan(
        before + twoDays + 60_000,
      );
      expect(forever.expiresAt).toBeNull();
    });

    it('revoke: true once, then false; first revoke date is kept', async () => {
      const { id } = await keys.create('e2e');

      await expect(keys.revoke(id)).resolves.toBe(true);
      const [first] = await db.select().from(apiKeys).where(eq(apiKeys.id, id));

      await expect(keys.revoke(id)).resolves.toBe(false);
      const [second] = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, id));

      expect(first.revokedAt).not.toBeNull();
      expect(second.revokedAt).toEqual(first.revokedAt);
    });

    it('revoke of an unknown id → false', async () => {
      await expect(keys.revoke('does-not-exist')).resolves.toBe(false);
    });

    it('DB rejects a blank name (api_keys_name_not_blank)', async () => {
      await expect(keys.create('   ')).rejects.toMatchObject({
        cause: { constraint: 'api_keys_name_not_blank' },
      });
    });
  });
});
