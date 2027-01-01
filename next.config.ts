import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // ADR-003: /embed.js is a static, prebuilt asset cached forever.
  async headers() {
    return [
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
