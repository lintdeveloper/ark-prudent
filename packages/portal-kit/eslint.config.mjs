import base from '@ark-prudent/eslint-config/react-library';

/**
 * The package's import rules — which folder may depend on which. They are lint errors, not advice,
 * because each one is a mistake that compiles, passes the tests and still ships wrong:
 *
 *   lib/      constants and pure helpers; depends on nothing in the package
 *   data/     the data contract (types.ts) and the sample book (demo/), which stands in for the API
 *   auth/     sessions, sign-in handlers, the proxy decision, and permissions (pure)
 *   server/   environment, the API client, and `member.ts`: who is asking, and their data source
 *   actions/  server actions (form-actions.ts) and the pure form readers and messages they use
 *   views/    presentational pieces: data in, markup out; no session, no data source, no actions
 *   client/   'use client' components; plain values only, so lib/ is all they may import
 *   screens/  pages: resolve the member, read their data, compose views
 *   shell/    the signed-in frame and the sign-in pages
 *
 * Server-only modules also carry `import 'server-only'`, so a client import of one fails the Next
 * build as well. These rules catch it earlier, in the editor, and say why. Cycles and dead modules
 * are whole-graph checks no per-file rule can make: `pnpm boundaries` (.dependency-cruiser.cjs at
 * the repo root) holds those, for every package.
 *
 * Flat config applies the LAST block that sets a rule, so each file must fall in one zone; the pure
 * modules come last because they sit inside data/, auth/ and actions/ and need the stricter rule.
 */

const up = '^(\\.\\./)+';
const rule = (regex, message, extra = {}) => ({ regex, message, ...extra });

const SERVER_SIDE = rule(
  `${up}(server/|data/demo/|auth/(handlers|session-seal|proxy)\\.js|actions/form-actions\\.js)`,
  'Server-side code (session, data source, handlers, server actions). Take what you need as props.',
);
const UI = rule(
  `${up}(screens|views|shell|client)/`,
  'UI code. A lower layer never imports what is built on it.',
);

const zone = (files, ...patterns) => ({
  files,
  rules: { '@typescript-eslint/no-restricted-imports': ['error', { patterns }] },
});

export default [
  ...base,
  zone(
    ['src/lib/**'],
    rule('^\\.\\./', 'lib/ is the bottom layer: it imports nothing else from the package.'),
  ),
  zone(
    ['src/client/**'],
    rule(`${up}(?!lib/)`, "A 'use client' module ships to the browser: it may import lib/ only."),
    rule('^server-only$', "A 'use client' module cannot be server-only."),
  ),
  zone(
    ['src/data/**'],
    UI,
    rule(
      `${up}(server|actions)/|${up}auth/(?!permissions\\.js)`,
      'The data source sits below the server and the actions; from auth/ it may use permissions only.',
    ),
  ),
  zone(['src/auth/**', 'src/server/**', 'src/actions/**'], UI),
  zone(
    ['src/views/**'],
    SERVER_SIDE,
    rule(`${up}(screens|shell)/`, 'Views are composed by screens, never the reverse.'),
  ),
  zone(
    ['src/screens/**'],
    rule(
      `${up}data/demo/`,
      'Screens read through the member’s data source (server/member), never the sample book.',
    ),
    rule(`${up}auth/(handlers|session-seal|proxy)\\.js`, 'Screens resolve the member through server/member.'),
    rule(
      `${up}actions/form-actions\\.js`,
      'Screens receive server actions as props; import their type only.',
      {
        allowTypeImports: true,
      },
    ),
    rule(`${up}shell/`, 'The shell wraps screens; screens do not import it.'),
  ),
  zone(['src/shell/**'], rule(`${up}screens/`, 'The shell wraps screens; it does not import them.')),
  // Pure modules: they run anywhere, the browser and the tests included, with no server or UI behind them.
  zone(
    ['src/data/types.ts', 'src/auth/permissions.ts', 'src/actions/forms.ts', 'src/actions/messages.ts'],
    SERVER_SIDE,
    UI,
  ),
];
