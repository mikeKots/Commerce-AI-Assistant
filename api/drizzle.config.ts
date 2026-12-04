import { defineConfig } from 'drizzle-kit';

process.loadEnvFile(); // читає api/.env → process.env (вбудовано в Node)

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/**/*.schema.ts', // де шукати таблиці
  out: './drizzle', // куди класти .sql міграції
  dbCredentials: { url: process.env.DATABASE_URL! },
});
