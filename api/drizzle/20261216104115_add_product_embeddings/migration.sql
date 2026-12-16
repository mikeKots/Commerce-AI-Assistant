CREATE TABLE "product_embeddings" (
	"product_id" integer,
	"model" text,
	"content_hash" text NOT NULL,
	"embedding" vector NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_embeddings_pkey" PRIMARY KEY("product_id","model")
);
--> statement-breakpoint
CREATE INDEX "product_embeddings_voyage_4_hnsw" ON "product_embeddings" USING hnsw (("embedding"::vector(1024)) vector_cosine_ops) WHERE "model" = 'voyage-4';--> statement-breakpoint
CREATE INDEX "product_embeddings_nomic_embed_text_hnsw" ON "product_embeddings" USING hnsw (("embedding"::vector(768)) vector_cosine_ops) WHERE "model" = 'nomic-embed-text';--> statement-breakpoint
ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;