import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import * as contracts from '@ark-prudent/contracts';
import { buildDocument, type Result } from './document.js';
import { parseReference } from './reference.js';
import { extractRoutes } from './routes.js';

export const DEMO_API = 'https://api.arkprudent.duckdns.org';
export const OUTPUT = 'docs/api/openapi.json';

/** Builds the reference from the repository at `root`. */
export function generate(root: string): Result & { routeCount: number; json: string } {
  const src = path.join(root, 'apps/prudent-platform/src');
  const files = walk(src)
    .filter((f) => f.endsWith('.controller.ts') && !f.endsWith('.spec.ts'))
    .map((f) => ({ path: path.relative(root, f), text: readFileSync(f, 'utf8') }));
  if (files.length === 0) throw new Error(`no controllers under ${src}: wrong root?`);
  const routes = extractRoutes(files);
  const reference = parseReference(readFileSync(path.join(root, 'docs/api/api-overview.md'), 'utf8'));
  const { version } = JSON.parse(
    readFileSync(path.join(root, 'apps/prudent-platform/package.json'), 'utf8'),
  ) as {
    version: string;
  };
  const result = buildDocument({
    routes,
    reference,
    contracts: contracts,
    errorCatalogue: contracts.ERROR_CATALOGUE,
    version,
    server: DEMO_API,
  });
  return { ...result, routeCount: routes.length, json: `${JSON.stringify(result.document, null, 2)}\n` };
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
