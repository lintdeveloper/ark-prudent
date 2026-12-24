# Monorepo workflows

## Commands

| Command                                                                       | What it runs                                                                                  |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm dev`                                                                    | `turbo run dev`: all five apps (persistent, uncached; packages built first)                   |
| `pnpm dev:api` · `dev:worker` · `dev:admin` · `dev:investor` · `dev:investee` | One app only (`turbo run dev --filter=<app>`), with the packages it depends on built first    |
| `pnpm build`                                                                  | `turbo run build`: Prisma generation, then packages, then apps (cached)                       |
| `pnpm lint`                                                                   | `turbo run lint`: type-aware ESLint (`no-floating-promises` and `no-explicit-any` are errors) |
| `pnpm typecheck`                                                              | `turbo run typecheck`: `tsc --noEmit` **including spec files**                                |
| `pnpm test`                                                                   | `turbo run test`: unit tests (Vitest)                                                         |
| `pnpm test:integration`                                                       | `turbo run test:integration`: uncached, real database                                         |
| `pnpm test:e2e`                                                               | `turbo run test:e2e`: uncached, built apps as processes                                       |
| `pnpm boundaries`                                                             | dependency-cruiser architectural rules                                                        |
| `pnpm format` / `format:check`                                                | Prettier                                                                                      |
| `pnpm db:generate`                                                            | Prisma client generation (cached on schema inputs)                                            |
| `pnpm db:migrate`                                                             | `prisma migrate deploy` as the owner. **Never cached and never part of a pipeline**           |
| `pnpm --filter @ark-prudent/database db:drift`                                | Exits non-zero if `schema.prisma` and the migrated database differ                            |
| `pnpm --filter <app> <script>`                                                | One app's own script (`dev`, `build`, `start`, `lint`, `typecheck`, `test`)                   |
| `pnpm turbo run build --filter=<app>`                                         | One app plus exactly the packages it depends on                                               |

## How the task graph is wired (`turbo.json`)

| Task                           | Depends on                     | Cached     | Outputs or env                                                    |
| ------------------------------ | ------------------------------ | ---------- | ----------------------------------------------------------------- |
| `db:generate`                  | —                              | yes        | `src/generated/**` (inputs: schema, config)                       |
| `build`                        | `^build`, `db:generate`        | yes        | `dist/**`, `.next/**` (not `.next/cache`). Hashes `NEXT_PUBLIC_*` |
| `typecheck`, `lint`, `test`    | `^build`, `db:generate`        | yes (logs) | —                                                                 |
| `test:integration`, `test:e2e` | `^build`                       | **no**     | database URLs passed through, not hashed                          |
| `db:migrate:deploy`            | —                              | **no**     | `MIGRATION_DATABASE_URL` passed through                           |
| `dev`, `start`                 | `^build` (+ `build` for start) | **no**     | persistent                                                        |

**Why packages build to `dist`.** The backend runs compiled JavaScript, and Node cannot import a sibling package's TypeScript source. Consumers therefore depend on `^build`. Each package has:

- `tsconfig.json`, which includes specs and is used by editors, linting and typechecking;
- `tsconfig.build.json`, which excludes specs and is used for emit.

**Why the `typescript-config` presets do not reach outside their package.** Some tools (Prisma's config loader among them) resolve `extends: "../../x"` from the `node_modules` **symlink** location, not the real path. The base settings therefore live in `packages/typescript-config/base.json`, and the root `tsconfig.base.json` extends that file.

## Adding things

**A shared package**

1. Create it only when there is a second consumer, or when it stops one app importing another.
2. Add `package.json` with `exports` pointing at `dist`.
3. Add `tsconfig.json` (extends a preset), `tsconfig.build.json` and `eslint.config.mjs`.
4. Depend on it with `workspace:*`.
5. If it sits at a new layer, add a rule to `.dependency-cruiser.cjs`.

**A backend module**

1. Add a folder under `apps/prudent-platform/src/modules/`.
2. Pure rules go in plain TypeScript files, which the `pure-domain-modules` rule keeps framework-free if you add the module to it.
3. Add a Nest module only once there are providers or controllers.
4. Routes are authenticated and **default-deny**. Declare `@RequireRoles(...)`, `@AnyAuthenticated()` or `@Public()` explicitly.

**A migration**

1. Edit `schema.prisma`.
2. Run `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` to get the DDL, then append any hand-written invariants (RLS, CHECKs, grants).
3. Save it as `prisma/migrations/<timestamp>_<name>/migration.sql`.
4. Run `pnpm db:migrate`, then `db:drift`.
5. **Never edit a migration that has been applied anywhere shared.**

**An event consumer (worker)**

1. Implement `EventConsumer` (`name`, `eventType`, `handle(event, tx)`).
2. Register it in `FOUNDATION_CONSUMERS`.
3. Its effect runs in the same transaction as its inbox receipt, so it must write through `tx`.

## Proving a guard

A test that has never been seen to fail proves nothing. For any new invariant:

1. Break it deliberately: drop the constraint, remove the clause.
2. Confirm the break actually applied (query the catalogue, or assert the text replacement matched).
3. Watch the specific test fail.
4. Restore, and watch it pass.

[external-architecture-review.md](../architecture/external-architecture-review.md) lists the injections already performed.
