/**
 * Architectural boundaries, enforced in CI (`pnpm boundaries`). A boundary that is only written
 * in a document is not a boundary.
 * @type {import('dependency-cruiser').IConfiguration}
 */
const BACKEND = '^(apps/(prudent-platform|prudent-worker)|packages/(contracts|validation|auth|database))/';
const DOMAIN = '^apps/prudent-platform/src/(domain|modules/[^/]+/domain)/';
const FRONTEND_ONLY = '^packages/(ui|api-client)/|node_modules/(react|react-dom|next)/';

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Cycles make boundaries meaningless.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'backend-not-frontend',
      severity: 'error',
      comment: 'The backend and its packages must never depend on frontend packages or React/Next.',
      from: { path: BACKEND },
      to: { path: FRONTEND_ONLY },
    },
    {
      name: 'no-app-to-app',
      severity: 'error',
      comment:
        'Applications are deployed independently; one app never imports another (the worker must not reach into API internals). Share through packages/.',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'packages-not-apps',
      severity: 'error',
      comment: 'Shared packages sit below the applications.',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'contracts-are-leaf',
      severity: 'error',
      comment:
        'Wire contracts depend on no other workspace package, so any consumer (including future SDKs) can take them.',
      from: { path: '^packages/contracts/' },
      to: { path: '^packages/', pathNot: '^packages/contracts/' },
    },
    {
      name: 'domain-is-pure',
      severity: 'error',
      comment:
        'Value objects, entities and aggregates (ADR-025) hold the business rules and nothing else: no framework, no ORM, no services, no infrastructure. The catalogue error (ApiException) is the one infrastructure import allowed. Storage belongs in infrastructure/, behind a repository interface.',
      from: { path: DOMAIN },
      to: {
        path: [
          'node_modules/(@nestjs|@prisma|better-auth|pg|nodemailer)/',
          '^apps/prudent-platform/src/(config|modules/[^/]+/[^/]+$|modules/[^/]+/infrastructure/)',
          '^apps/prudent-platform/src/infrastructure/',
        ],
        pathNot: '^apps/prudent-platform/src/infrastructure/api-exception\\.ts$',
      },
    },
    {
      name: 'domain-types-only-from-database',
      severity: 'error',
      comment:
        'A repository interface may name the transaction handle (Tx) it runs in, as a TYPE. Domain code never calls the database.',
      from: { path: DOMAIN },
      to: { path: '^packages/database/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'e2e-is-black-box',
      severity: 'error',
      comment:
        'End-to-end tests drive built artefacts over HTTP and the database; they never import application source.',
      from: { path: '^tests/e2e/' },
      to: { path: '^apps/' },
    },
  ],
  options: {
    // Workspace packages resolve to their built dist/: keep those edges (do not EXCLUDE dist, or
    // every cross-package dependency silently disappears) but do not crawl inside them.
    doNotFollow: { path: ['node_modules', '/dist/'] },
    exclude: {
      path: '(/\\.next/|/src/generated/|/coverage/|eslint\\.config\\.mjs$|next\\.config\\.ts$|vitest\\.config\\.ts$|prisma\\.config\\.ts$)',
    },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.depcruise.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
};
