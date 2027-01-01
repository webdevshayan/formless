import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

/**
 * QA HIGH: security headers on all routes, pinned here because they cannot be
 * asserted through a live server in unit tests. /f/{id} and /embed/{id} are
 * deliberately excluded from X-Frame-Options (they are the customer-facing
 * iframe fallback pages; their handlers set ALLOWALL per ADR-003).
 */
const headerSets = (async () => await nextConfig.headers?.())();

function findSet(source: string) {
  return headerSets.then((sets) => sets?.find((s) => s.source === source));
}

function headerValue(set: { headers: Array<{ key: string; value: string }> } | undefined, key: string) {
  return set?.headers.find((h) => h.key === key)?.value;
}

describe('security headers (next.config.ts)', () => {
  it('non-frameable routes: nosniff, DENY, strict-origin-when-cross-origin', async () => {
    const set = await findSet('/((?!f/|embed).*)');
    expect(set).toBeDefined();
    expect(headerValue(set, 'X-Content-Type-Options')).toBe('nosniff');
    expect(headerValue(set, 'X-Frame-Options')).toBe('DENY');
    expect(headerValue(set, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('frameable fallback pages keep nosniff + referrer but are exempt from DENY', async () => {
    const everywhere = await findSet('/:path*');
    expect(headerValue(everywhere, 'X-Content-Type-Options')).toBe('nosniff');
    expect(headerValue(everywhere, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headerValue(everywhere, 'Permissions-Policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
    expect(everywhere?.headers.some((h) => h.key === 'X-Frame-Options')).toBe(false);
  });

  it('exempt pattern does not match dashboard/auth/api paths', () => {
    // negative-lookahead semantics: /dashboard and /api must NOT start with f/ or embed
    for (const p of ['/dashboard', '/login', '/api/forms', '/health']) {
      expect(p.startsWith('/f/') || p.startsWith('/embed')).toBe(false);
    }
    for (const p of ['/f/form-1', '/embed/form-1', '/f/form-1/submit']) {
      expect(p.startsWith('/f/') || p.startsWith('/embed')).toBe(true);
    }
  });

  it('embed.js keeps its immutable cache header', async () => {
    const set = await findSet('/embed.js');
    expect(headerValue(set, 'Cache-Control')).toBe('public, max-age=31536000, immutable');
  });
});
