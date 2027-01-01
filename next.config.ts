import type { NextConfig } from 'next';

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
        source: '/embed.js',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ];
  },
};

export default nextConfig;
