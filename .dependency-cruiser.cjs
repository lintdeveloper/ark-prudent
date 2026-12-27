/**
 * Architectural boundaries, enforced in CI (`pnpm boundaries`). A boundary that is only written
 * in a document is not a boundary.
 * @type {import('dependency-cruiser').IConfiguration}
 */
const BACKEND =
  '^(apps/(prudent-platform|prudent-worker)|packages/(contracts|validation|auth|database|telemetry))/';
const DOMAIN = '^apps/prudent-platform/src/(domain|modules/[^/]+/domain)/';
const FRONTEND_ONLY = '^packages/(ui|api-client|portal-kit)/|node_modules/(react|react-dom|next)/';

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
      name: 'no-orphans',
      severity: 'error',
      comment:
        'Nothing imports it and it imports nothing: dead code, or an entry point nobody wired up. Delete it, or use it.',
      from: {
        orphan: true,
        pathNot: [
          '\\.(spec|test|e2e\\.spec)\\.tsx?$',
          '\\.d\\.ts$',
          '(^|/)\\.[^/]+\\.(c|m)?js$',
          '\\.config\\.(c|m)?(js|ts)$',
          '(^|/)(main|index)\\.ts$',
          '^apps/[^/]+/app/',
          '^apps/[^/]+/(proxy|instrumentation)\\.ts$',
        ],
      },
      to: {},
    },
    {
      name: 'offline-verifier-needs-no-database',
      severity: 'error',
      comment:
        'The audit export verifier (ADR-042) runs on an auditor machine with no database and no network. It and the modules it runs on may import, at run time, only each other, the contracts package and Node built-ins: never the database client, Prisma or pg. Type-only imports (the Tx type) are erased and allowed.',
      from: {
        path: '^packages/database/src/(cli/audit-verify-export|audit-export|audit-trail|audit-seal)\\.ts$',
      },
      to: {
        dependencyTypesNot: ['type-only', 'core'],
        // The contracts package by path once built, or by its bare name where CI cruises before the
        // build and the import is left unresolved.
        pathNot:
          '^packages/database/src/(audit-export|audit-trail|audit-seal)\\.ts$|^packages/contracts/|^@ark-prudent/contracts$',
      },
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
          '^apps/prudent-platform/src/(config|modules/[^/]+/[^/]+$|modules/[^/]+/(infrastructure|application|presentation)/)',
          '^apps/prudent-platform/src/(application|presentation)/',
          '^apps/prudent-platform/src/infrastructure/',
        ],
        pathNot: '^apps/prudent-platform/src/infrastructure/api-exception\\.ts$',
      },
    },
    {
      name: 'controllers-call-use-cases',
      severity: 'error',
      comment:
        'The HTTP layer (ADR-029) parses input, calls ONE use-case handler and shapes the response. It never reaches storage itself: no repository, no read model, no Prisma. Anything it needs from the database is a query handler.',
      from: { path: '^apps/prudent-platform/src/modules/[^/]+/presentation/' },
      to: {
        path: [
          '^apps/prudent-platform/src/modules/[^/]+/(infrastructure/persistence|domain/repositories)/',
          '^packages/database/',
          'node_modules/@prisma/',
        ],
      },
    },
    {
      name: 'use-cases-not-http',
      severity: 'error',
      comment:
        'A use case (ADR-029) is called by a controller, by another use case or by a test, and knows nothing of HTTP: it never imports a controller, guard or decorator, and never Express.',
      from: { path: '^apps/prudent-platform/src/(application|modules/[^/]+/application)/' },
      to: {
        path: [
          '^apps/prudent-platform/src/modules/[^/]+/presentation/',
          'node_modules/(express|@types/express)/',
        ],
      },
    },
    {
      name: 'module-root-holds-only-the-module',
      severity: 'error',
      comment:
        'A module root holds only its Nest module file (ADR-029). Operations are use-case handlers under application/use-cases; controllers live in presentation/http; storage in infrastructure. A service, controller or read model at the root is the old shape coming back.',
      from: { path: '^apps/prudent-platform/src/' },
      to: {
        path: '^apps/prudent-platform/src/modules/[^/]+/[^/]+\\.ts$',
        pathNot: '\\.module\\.ts$',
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
