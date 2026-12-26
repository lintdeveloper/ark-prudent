/**
 * What the ESLint import zones (eslint.config.mjs) cannot see: CYCLES, which no per-file rule can
 * detect, and ORPHANS, a module nothing imports and no entry point exposes. Layering stays in ESLint,
 * one place, where the editor shows it; this file holds only the two whole-graph checks.
 *
 * Run by `pnpm lint`.
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'A cycle makes module order matter: one side sees the other half-initialised.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      severity: 'error',
      comment: 'Nothing imports it and no entry point exposes it: delete it, or export it.',
      from: {
        orphan: true,
        pathNot: ['\\.spec\\.ts$', '\\.d\\.ts$', '^src/(screens/index|shell/(member-shell|auth-pages)|actions/form-actions|auth/(handlers|proxy)|lib/portals|client/index)\\.tsx?$'],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    exclude: { path: '\\.spec\\.ts$' },
  },
};
