import { createClient } from '@libsql/client';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyDown, applyForward, listSchemaObjects, loadMigrations } from './helpers/migrate';
import { TMP_DIR } from './paths';

const SCRATCH_PATH = resolve(TMP_DIR, 'e5-scratch.db');

const EXPECTED_TABLES = ['users', 'sessions', 'forms', 'submissions', 'notification_deliveries'];
const EXPECTED_INDEXES = [
  'users_email_uq', 'sess_user_idx', 'forms_slug_uq', 'forms_user_idx',
  'subs_form_created_idx', 'subs_form_ip_idx', 'subs_form_score_idx', 'deliveries_sub_idx',
];

describe('E-T5 migration reversibility on a scratch DB', () => {
  beforeEach(() => {
    mkdirSync(TMP_DIR, { recursive: true });
    for (const suffix of ['', '-journal']) {
      if (existsSync(SCRATCH_PATH + suffix)) rmSync(SCRATCH_PATH + suffix);
    }
  });

  afterEach(async () => {
    const client = createClient({ url: `file:${SCRATCH_PATH}` });
    await applyDown(client, loadMigrations('drizzle'));
    client.close();
    for (const suffix of ['', '-journal']) rmSync(SCRATCH_PATH + suffix, { force: true });
  });

  it('forward → DOWN → empty → forward again', async () => {
    const migrations = loadMigrations('drizzle');
    expect(migrations.length).toBeGreaterThanOrEqual(1);
    const client = createClient({ url: `file:${SCRATCH_PATH}` });

    await applyForward(client, migrations);
    let objects = await listSchemaObjects(client);
    for (const t of EXPECTED_TABLES) expect(objects).toContain(t);
    for (const i of EXPECTED_INDEXES) expect(objects).toContain(i);

    await applyDown(client, migrations);
    objects = await listSchemaObjects(client);
    expect(objects).toEqual([]);

    await applyForward(client, migrations);
    objects = await listSchemaObjects(client);
    for (const t of EXPECTED_TABLES) expect(objects).toContain(t);
    client.close();
  });

  it('forward schema matches the data.md contract columns', async () => {
    const client = createClient({ url: `file:${SCRATCH_PATH}` });
    const migrations = loadMigrations('drizzle');
    await applyForward(client, migrations);
    const res = await client.execute(
      "SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name",
    );
    const sqlOf = Object.fromEntries(res.rows.map((r) => [String(r.name), String(r.sql)]));
    // quota columns (D4) — data.md §3
    expect(sqlOf['forms']).toMatch(/quota_used/);
    expect(sqlOf['forms']).toMatch(/quota_period/);
    // plan_tier metadata (D4) — data.md §1
    expect(sqlOf['users']).toMatch(/plan_tier/);
    // notified_at NULL = delivery pending (ADR-001) — data.md §4
    expect(sqlOf['submissions']).toMatch(/notified_at/);
    // spam_flags default '[]' — data.md §4
    expect(sqlOf['submissions']).toMatch(/spam_flags.*'\[\]'/s);
    client.close();
  });
});
