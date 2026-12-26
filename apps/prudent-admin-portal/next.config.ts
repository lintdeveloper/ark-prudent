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
    // (EVIDENCE_MAX_BYTES). Two Next caps sit in front: the action's body (1 MB by default) and the
    // body the request proxy (proxy.ts) buffers (10 MB by default, which a 10 MB file plus the
    // multipart framing exceeds). Both are set above the API's limit, so a file up to 25 MB reaches
    // the form's own check and is refused in words ("over 10 MB") rather than by Next's error page.
    serverActions: { bodySizeLimit: '25mb' },
    proxyClientMaxBodySize: '25mb',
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
