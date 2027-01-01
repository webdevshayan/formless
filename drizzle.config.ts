import { defineConfig } from 'drizzle-kit';

// Production (DEP-T1): DATABASE_URL is a Turso URL + DATABASE_AUTH_TOKEN →
// turso dialect. Local/dev: file: URL → sqlite dialect, no token needed.
const schema = './src/db/schema.ts';
const out = './drizzle';
const url = process.env.DATABASE_URL ?? 'file:./local.db';

export default defineConfig(
  process.env.DATABASE_AUTH_TOKEN
    ? {
        dialect: 'turso',
        schema,
        out,
        dbCredentials: { url, authToken: process.env.DATABASE_AUTH_TOKEN },
      }
    : { dialect: 'sqlite', schema, out, dbCredentials: { url } },
);
