import type { NextConfig } from 'next';

// Security-headers audit (2027-01): CSP for the frameable customer-embed
// fallback routes (/f/{id}, /embed/{id}, /embed.js) — same policy as app-wide
// but WITHOUT frame-ancestors, because those pages exist to be embedded in
// customer sites (ADR-003); their framing stays guarded by the X-Frame-Options
// exemptions below. 'unsafe-inline' in script-src is required by Next's
// inline RSC bootstrap scripts (upgrade path: per-request nonces via
// middleware, then drop it).
const EMBED_CSP = {
  key: 'Content-Security-Policy',
  value:
    "default-src 'self'; script-src 'self' 'unsafe-inline'; " +
    "style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
    "font-src 'self' data:; connect-src 'self'; base-uri 'self'; " +
    "form-action 'self'; object-src 'none'",
};

const nextConfig: NextConfig = {
  // ADR-003: /embed.js is a static, prebuilt asset cached forever.
  async headers() {
    return [
      {
        // QA HIGH: baseline security headers on every route. /f/{form-id} and
        // /embed/{form-id} are excluded from X-Frame-Options because they are
        // the customer-facing iframe fallback pages — their handlers set
        // x-frame-options: ALLOWALL, and DENY here would break the embed
        // fallback (ADR-003). Everything else (landing, dashboard, auth, api)
        // is DENY.
        source: '/((?!f/|embed).*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // nosniff + referrer apply to the frameable fallback pages too, and
        // Permissions-Policy is safe on every route (no route uses camera,
        // microphone, or geolocation — denying it on the embed fallback pages
        // cannot break customers embedding those pages).
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        // Security-headers audit (2027-01): app-wide CSP on every route that
        // is not a customer-embed fallback (same exclusion pattern as the
        // X-Frame-Options rule above).
        source: '/((?!f/|embed).*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline'; " +
              "style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
              "font-src 'self' data:; connect-src 'self'; base-uri 'self'; " +
              "form-action 'self'; frame-ancestors 'self'; object-src 'none'",
          },
        ],
      },
      {
        // Frameable fallback pages: same policy without frame-ancestors.
        source: '/f/:path*',
        headers: [EMBED_CSP],
      },
      {
        source: '/embed/:path*',
        headers: [EMBED_CSP],
      },
      {
        source: '/embed.js',
        headers: [
          EMBED_CSP,
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ];
  },
};

export default nextConfig;
