import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

// Local dev reads api/.env; CI and production pass real env vars instead.
if (existsSync('.env')) process.loadEnvFile();

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set (env var or api/.env)');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/**/*.schema.ts',
  out: './drizzle',
  dbCredentials: { url },
});
