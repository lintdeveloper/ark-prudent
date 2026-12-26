#!/usr/bin/env node
// Software bill of materials per deployable (S1/session-37, ARK-42, ADR-040).
//
//   pnpm sbom:build [outDir]     one CycloneDX 1.7 file per app in apps/, default outDir sbom/
//
// Each SBOM lists the PRODUCTION dependency tree the app ships (pnpm's own `pnpm sbom --prod`
// over the app and the workspace packages it depends on), with the app as the described component
// and the commit it was built from. It is then checked: every third-party dependency the app
// ships, directly or through a workspace package, must be listed, and every edge of the
// dependency graph must resolve, so an incomplete SBOM fails here instead of being archived.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The commit an SBOM describes. On a pull request GITHUB_SHA is GitHub's temporary merge commit,
 * which no branch contains, so the workflow passes the PR's head commit as SBOM_COMMIT.
 */
export function sbomCommit(env, gitHead) {
  return env.SBOM_COMMIT || env.GITHUB_SHA || gitHead();
}

/** The npm purl of a package name: `@scope/name` becomes `%40scope/name`. */
export const purlName = (name) => `pkg:npm/${name.replace(/^@/, '%40')}`;

/**
 * Every third-party PRODUCTION dependency an app ships: its own, and those of every workspace
 * package it reaches through `workspace:` links, recursively. This is what the SBOM must list.
 * @param {{name: string, dependencies?: Record<string, string>}} pkg
 * @param {Map<string, {name: string, dependencies?: Record<string, string>}>} workspace by name
 */
export function shippedDependencies(pkg, workspace) {
  const found = new Set();
  const visited = new Set();
  const visit = (p) => {
    if (visited.has(p.name)) return;
    visited.add(p.name);
    for (const [name, range] of Object.entries(p.dependencies ?? {})) {
      if (!String(range).startsWith('workspace:')) found.add(name);
      else if (workspace.has(name)) visit(workspace.get(name));
      else throw new Error(`${p.name} depends on ${name} (workspace) but no workspace package has that name`);
    }
  };
  visit(pkg);
  return [...found].sort();
}

/**
 * Describe the app instead of the workspace root, stamp the commit, and check completeness: every
 * dependency the app ships must be listed, and every edge of the dependency graph must resolve.
 * @returns {{bom: object, issues: string[]}}
 */
export function finishSbom(bom, pkg, commit, workspace = new Map()) {
  const issues = [];
  if (bom?.bomFormat !== 'CycloneDX' || !Array.isArray(bom.components))
    return { bom, issues: [`${pkg.name}: not a CycloneDX document with components`] };
  if (bom.components.length === 0) issues.push(`${pkg.name}: the SBOM lists no components`);
  const have = new Set(bom.components.map((c) => (c.purl ?? '').replace(/@[^@/]+$/, '')));
  for (const name of shippedDependencies(pkg, workspace))
    if (!have.has(purlName(name))) issues.push(`${pkg.name}: ships ${name} but its SBOM does not list it`);

  // pnpm describes the workspace root; the archived file must describe the app, and the graph's
  // root edge must move with it or it points at a component that no longer exists.
  const oldRef = bom.metadata?.component?.['bom-ref'];
  const ref = `${purlName(pkg.name)}@${pkg.version ?? '0.0.0'}`;
  bom.metadata = {
    ...bom.metadata,
    component: {
      type: 'application',
      name: pkg.name,
      version: pkg.version ?? '0.0.0',
      purl: ref,
      'bom-ref': ref,
    },
    properties: [...(bom.metadata?.properties ?? []), { name: 'ark-prudent:git-commit', value: commit }],
  };
  bom.dependencies = (bom.dependencies ?? []).map((d) => (d.ref === oldRef ? { ...d, ref } : d));
  const refs = new Set([ref, ...bom.components.map((c) => c['bom-ref'])]);
  for (const d of bom.dependencies)
    for (const r of [d.ref, ...(d.dependsOn ?? [])])
      if (!refs.has(r)) {
        issues.push(`${pkg.name}: the dependency graph refers to ${r}, which is not a component`);
        break;
      }
  return { bom, issues };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const out = resolve(root, process.argv[2] ?? 'sbom'); // an absolute path stays absolute
  mkdirSync(out, { recursive: true });
  const commit = sbomCommit(process.env, () =>
    execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  );
  const problems = [];
  const workspace = new Map();
  for (const group of ['apps', 'packages', 'tools'])
    for (const dir of readdirSync(join(root, group)))
      if (existsSync(join(root, group, dir, 'package.json'))) {
        const p = JSON.parse(readFileSync(join(root, group, dir, 'package.json'), 'utf8'));
        workspace.set(p.name, p);
      }
  for (const dir of readdirSync(join(root, 'apps')).sort()) {
    const pkg = JSON.parse(readFileSync(join(root, 'apps', dir, 'package.json'), 'utf8'));
    // `<app>...` selects the app AND the workspace packages it depends on, so their third-party
    // dependencies are in the tree; the app alone stops at every `workspace:` link.
    const raw = execFileSync(
      'pnpm',
      ['--filter', `${pkg.name}...`, 'sbom', '--sbom-format', 'cyclonedx', '--prod'],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    const { bom, issues } = finishSbom(JSON.parse(raw), pkg, commit, workspace);
    problems.push(...issues);
    const file = join(out, `${pkg.name}.cdx.json`);
    writeFileSync(file, `${JSON.stringify(bom, null, 2)}\n`);
    console.log(`sbom: ${pkg.name}: ${bom.components.length} components -> ${file}`);
  }
  if (problems.length) {
    for (const p of problems) console.error(`  FAIL  ${p}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
