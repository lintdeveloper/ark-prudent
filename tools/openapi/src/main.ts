#!/usr/bin/env node
// Writes docs/api/openapi.json, or with --check fails when it is stale or when the controllers, the
// contracts and docs/api/api-overview.md disagree. Prints what it checked, so a run that read
// nothing cannot pass.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { OUTPUT, generate } from './generate.js';

const root = path.resolve(__dirname, '../../..');
const check = process.argv.includes('--check');
const { json, problems, routeCount, document } = generate(root);
const paths = Object.keys(document.paths as object).length;
const schemas = Object.keys((document.components as { schemas: object }).schemas).length;
console.log(`openapi: ${routeCount} routes on ${paths} paths, ${schemas} schemas`);
for (const p of problems) console.error(`  ✗ ${p}`);

const file = path.join(root, OUTPUT);
if (check) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (current !== json) {
    console.error(`  ✗ ${OUTPUT} is stale: run \`pnpm openapi\` and commit it`);
    process.exitCode = 1;
  }
} else {
  writeFileSync(file, json);
  console.log(`openapi: wrote ${OUTPUT}`);
}
if (problems.length) process.exitCode = 1;
