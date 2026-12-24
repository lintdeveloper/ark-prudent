#!/usr/bin/env node
// Documentation gate (ADR-022). Fails when:
//   1. an ADR file has no row in docs/adrs/ADR-SEQUENCE.md, a row names a missing file, or the
//      row's status differs from the ADR's own Status line ("update both in the same commit");
//   2. a relative Markdown link in the repository's docs points at a file that does not exist.
// It prints what it checked, so a run that checked nothing cannot pass silently.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const problems = [];

// 1. ADR register
const adrDir = path.join(root, 'docs/adrs');
const adrFiles = readdirSync(adrDir).filter((f) => /^ADR-\d{3}-.+\.md$/.test(f));
const register = readFileSync(path.join(adrDir, 'ADR-SEQUENCE.md'), 'utf8');
const rows = new Map();
for (const m of register.matchAll(/^\|\s*\[ADR-(\d{3})\]\(([^)]+)\)\s*\|[^|]*\|\s*(.+?)\s*\|\s*$/gm)) {
  rows.set(m[1], { file: m[2], status: m[3] });
}
for (const f of adrFiles) {
  const num = f.slice(4, 7);
  const status = /^\*\*Status:\*\*\s*(.+)$/m.exec(readFileSync(path.join(adrDir, f), 'utf8'))?.[1]?.trim();
  const row = rows.get(num);
  if (!status) problems.push(`${f}: no **Status:** line`);
  if (!row) problems.push(`${f}: no row in ADR-SEQUENCE.md`);
  else {
    if (row.file !== f) problems.push(`ADR-${num}: register links ${row.file}, file is ${f}`);
    if (status && row.status !== status)
      problems.push(`ADR-${num}: register status "${row.status}" ≠ file status "${status}"`);
  }
}
for (const [num, row] of rows)
  if (!adrFiles.includes(row.file)) problems.push(`ADR-${num}: register row points at missing ${row.file}`);
if (adrFiles.length === 0) problems.push('no ADR files found (wrong directory?)');

// 2. Relative links
const skipDirs = new Set(['node_modules', '.git', '.next', 'dist', '.turbo', 'coverage']);
const mdFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name)) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.md')) mdFiles.push(p);
  }
})(root);
let links = 0;
for (const file of mdFiles) {
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    links++;
    const resolved = path.resolve(path.dirname(file), decodeURI(target.split('#')[0]));
    if (!existsSync(resolved)) problems.push(`${path.relative(root, file)}: broken link → ${target}`);
  }
}

console.log(
  `check-docs: ${adrFiles.length} ADRs against ${rows.size} register rows; ${links} relative links in ${mdFiles.length} Markdown files`,
);
if (problems.length) {
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log('check-docs: OK');
