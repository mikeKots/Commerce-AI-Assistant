DROP INDEX "products_name_trgm_idx";--> statement-breakpoint
CREATE INDEX "products_name_trgm_gist" ON "products" USING gist ("name" gist_trgm_ops);