ALTER TABLE "products" ADD COLUMN "attributes" text;--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN "search";--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "search" tsvector GENERATED ALWAYS AS (setweight(to_tsvector('simple', sku), 'A')
   || setweight(to_tsvector('english', name), 'B')
   || setweight(to_tsvector('english', coalesce(description, '')), 'C')
   || setweight(to_tsvector('english', coalesce(attributes, '')), 'C')) STORED;--> statement-breakpoint
CREATE INDEX "products_search_idx" ON "products" USING gin ("search");