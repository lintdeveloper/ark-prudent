import path from 'node:path';
import type { NextConfig } from 'next';

// Each portal builds to its own standalone server (`.next/standalone`), so it can be deployed,
// scaled and rolled back on its own. Sharing this repository does not couple the deployments.
const config: NextConfig = {
  output: 'standalone',
  // Trace workspace packages from the monorepo root into the standalone bundle.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    // Evidence is uploaded through a server action; the API takes files up to 10 MB
    // (EVIDENCE_MAX_BYTES), and Next's default cap on an action's body is 1 MB.
    serverActions: { bodySizeLimit: '11mb' },
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
