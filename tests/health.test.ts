import { describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/health/route';

const ping = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/db/ping', () => ({ pingDb: ping.fn }));

describe('E-T6 / API-T7 — GET /health', () => {
  it('returns 200 {status:ok, db:up} when the ping round-trips', async () => {
    ping.fn.mockResolvedValueOnce(undefined);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', db: 'up' });
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('returns a 503 envelope with code INTERNAL when the ping fails', async () => {
    ping.fn.mockRejectedValueOnce(new Error('db down'));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Internal error', code: 'INTERNAL' });
  });
});
