import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from '@libsql/client';

export interface MigrationFile {
  name: string;
  forwardSql: string;
  downSql: string;
}

/**
 * Loads checked-in drizzle migrations. Every file opens with a `-- DOWN:` block
 * (data.md §7 reversibility policy) holding the exact reverse SQL; forward SQL
 * statements are separated by drizzle's `--> statement-breakpoint` marker.
 */
export function loadMigrations(drizzleDir: string): MigrationFile[] {
  const files = readdirSync(drizzleDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  return files.map((name) => {
    const raw = readFileSync(join(drizzleDir, name), 'utf8');
    const downMatch = raw.match(/-- DOWN:\n([\s\S]*?)-- END-DOWN\n/);
    if (!downMatch) throw new Error(`migration ${name} is missing its -- DOWN: block`);
    const downSql = downMatch[1]
      .split('\n')
      .map((line) => line.replace(/^-- ?/, ''))
      .filter((line) => line.trim().length > 0)
      .join('\n');
    const forwardSql = raw.slice(downMatch.index! + downMatch[0].length);
    return { name, forwardSql, downSql };
  });
}

export async function applyForward(client: Client, migrations: MigrationFile[]): Promise<void> {
  for (const m of migrations) {
    for (const stmt of m.forwardSql.split('--> statement-breakpoint')) {
      const sql = stmt.trim();
      if (sql.length > 0) await client.execute(sql);
    }
  }
}

export async function applyDown(client: Client, migrations: MigrationFile[]): Promise<void> {
  for (const m of [...migrations].reverse()) {
    for (const stmt of m.downSql.split(';\n')) {
      const sql = stmt.trim().replace(/;$/, '');
      if (sql.length > 0) await client.execute(sql);
    }
  }
}

/** Table + index names created by the migrations (for E-T5 emptiness checks). */
export async function listSchemaObjects(client: Client): Promise<string[]> {
  const res = await client.execute(
    "SELECT name FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_drizzle_%' AND name != 'drizzle_migrations'",
  );
  return res.rows.map((r) => String(r.name));
}
