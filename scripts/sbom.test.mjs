// node --test — how sbom.mjs finishes and checks each app's CycloneDX document (ARK-42).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishSbom, purlName, sbomCommit, shippedDependencies } from './sbom.mjs';

const workspace = new Map([
  [
    '@ark-prudent/database',
    { name: '@ark-prudent/database', dependencies: { pg: '8.23.1', '@ark-prudent/auth': 'workspace:*' } },
  ],
  [
    '@ark-prudent/auth',
    {
      name: '@ark-prudent/auth',
      dependencies: { '@node-rs/argon2': '2.2.2', '@ark-prudent/database': 'workspace:*' },
    },
  ],
]);
const pkg = {
  name: 'prudent-worker',
  version: '0.1.0',
  dependencies: { pino: '^10.0.0', '@ark-prudent/database': 'workspace:*' },
};
const ROOT = 'pkg:npm/ark-prudent@0.0.0';
const bom = (...purls) => ({
  bomFormat: 'CycloneDX',
  specVersion: '1.7',
  metadata: { component: { name: 'ark-prudent', 'bom-ref': ROOT } },
  components: purls.map((purl) => ({ purl, 'bom-ref': purl })),
  dependencies: [{ ref: ROOT, dependsOn: purls }, ...purls.map((ref) => ({ ref, dependsOn: [] }))],
});
const all = ['pkg:npm/pino@10.1.0', 'pkg:npm/pg@8.23.1', 'pkg:npm/%40node-rs/argon2@2.2.2'];

test('an app ships the dependencies of the workspace packages it reaches, through cycles', () => {
  assert.deepEqual(shippedDependencies(pkg, workspace), ['@node-rs/argon2', 'pg', 'pino']);
  assert.throws(() => shippedDependencies(pkg, new Map()), /no workspace package has that name/);
});

test('describes the app, not the workspace root, moves the root edge with it, and records the commit', () => {
  const { bom: b, issues } = finishSbom(bom(...all), pkg, 'abc123', workspace);
  assert.deepEqual(issues, []);
  assert.equal(b.metadata.component.name, 'prudent-worker');
  assert.equal(b.metadata.component.type, 'application');
  assert.equal(b.metadata.component['bom-ref'], 'pkg:npm/prudent-worker@0.1.0');
  assert.equal(b.dependencies[0].ref, 'pkg:npm/prudent-worker@0.1.0');
  assert.deepEqual(b.metadata.properties, [{ name: 'ark-prudent:git-commit', value: 'abc123' }]);
});

test('fails an SBOM missing a dependency shipped through a workspace package', () => {
  const { issues } = finishSbom(bom('pkg:npm/pino@10.1.0', 'pkg:npm/pg@8.23.1'), pkg, 'abc123', workspace);
  assert.deepEqual(issues, ['prudent-worker: ships @node-rs/argon2 but its SBOM does not list it']);
});

test('fails a dependency graph with an edge to nothing', () => {
  const b = bom(...all);
  b.dependencies.push({ ref: 'pkg:npm/pino@10.1.0', dependsOn: ['pkg:npm/gone@1.0.0'] });
  assert.match(
    finishSbom(b, pkg, 'x', workspace).issues[0],
    /refers to pkg:npm\/gone@1.0.0, which is not a component/,
  );
});

test('fails something that is not a CycloneDX document', () => {
  assert.match(finishSbom({}, pkg, 'x').issues[0], /not a CycloneDX document/);
  assert.match(finishSbom(bom(), { name: 'a' }, 'x').issues[0], /lists no components/);
});

test("records a pull request's head commit, not GitHub's temporary merge commit", () => {
  const head = () => 'local-head';
  assert.equal(sbomCommit({ SBOM_COMMIT: 'pr-head', GITHUB_SHA: 'merge-ref' }, head), 'pr-head');
  assert.equal(sbomCommit({ SBOM_COMMIT: '', GITHUB_SHA: 'push-sha' }, head), 'push-sha');
  assert.equal(sbomCommit({}, head), 'local-head');
});

test('encodes a scoped name the way purls do', () => {
  assert.equal(purlName('@aws-sdk/client-s3'), 'pkg:npm/%40aws-sdk/client-s3');
  assert.equal(purlName('zod'), 'pkg:npm/zod');
});
