#!/usr/bin/env node
// Builds the static API reference published on GitHub Pages: Swagger UI (from the locked
// swagger-ui-dist package, so the lockfile's integrity hash covers it and the page loads nothing
// from a third party) over a freshly generated docs/api/openapi.json. Output: .api-reference/ at the repository root (ignored by git).
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generate } from './generate.js';

const REPO = 'https://github.com/lintdeveloper/ark-prudent';

const INDEX = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'" />
    <title>Prudent Monitoring API reference</title>
    <link rel="icon" type="image/png" href="favicon-32x32.png" />
    <link rel="stylesheet" href="swagger-ui.css" />
    <style>
      body { margin: 0; font-family: system-ui, sans-serif; }
      .bar { display: flex; gap: 1.5rem; align-items: baseline; padding: 0.9rem 1.5rem; background: #0f3d33; color: #fff; }
      .bar strong { font-size: 1.05rem; }
      .bar a { color: #cfe9df; text-decoration: none; font-size: 0.9rem; }
      .bar a:hover { text-decoration: underline; }
      .swagger-ui .topbar { display: none; }
    </style>
  </head>
  <body>
    <div class="bar">
      <strong>Prudent Monitoring API</strong>
      <a href="${REPO}">Source</a>
      <a href="${REPO}/blob/develop/docs/api/api-overview.md">API overview</a>
      <a href="openapi.json">openapi.json</a>
    </div>
    <div id="ui"></div>
    <script src="swagger-ui-bundle.js"></script>
    <script src="init.js"></script>
  </body>
</html>
`;

// "Try it out" is off: the demo API answers only its own portals, not browser calls from this site.
const INIT = `window.ui = SwaggerUIBundle({
  url: 'openapi.json',
  dom_id: '#ui',
  deepLinking: true,
  docExpansion: 'list',
  defaultModelsExpandDepth: 0,
  displayOperationId: false,
  supportedSubmitMethods: [],
  validatorUrl: null,
});
`;

function main(): void {
  const root = path.resolve(__dirname, '../../..');
  const out = path.join(root, '.api-reference');
  const { json, problems } = generate(root);
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Error('the reference has problems; run `pnpm openapi:check`');
  }

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const ui = path.dirname(require.resolve('swagger-ui-dist/package.json'));
  for (const f of ['swagger-ui.css', 'swagger-ui-bundle.js', 'favicon-32x32.png'])
    copyFileSync(path.join(ui, f), path.join(out, f));
  writeFileSync(path.join(out, 'openapi.json'), json);
  writeFileSync(path.join(out, 'index.html'), INDEX);
  writeFileSync(path.join(out, 'init.js'), INIT);
  writeFileSync(path.join(out, '.nojekyll'), '');
  console.log(`site: wrote ${path.relative(root, out)}/ (index.html, openapi.json, Swagger UI)`);
}

main();
