import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { auditSealKeyId } from '../audit-seal';

/**
 * `pnpm --filter @ark-prudent/database audit:keygen <private-key-file>` (ADR-039).
 *
 * Makes an Ed25519 key pair for sealing the audit trail. The private key goes to the named file
 * (mode 0600, never overwritten) and nowhere else: put it in the worker's secret store as
 * AUDIT_SEAL_PRIVATE_KEY, then delete the file. The public key is printed: it is not a secret, and
 * belongs in the API's AUDIT_SEAL_PUBLIC_KEYS (keep the previous one there after a rotation, so
 * older seals still verify).
 */
function main(argv: string[]): void {
  const file = argv[0];
  if (!file || file.startsWith('-')) {
    console.error('usage: audit:keygen <private-key-file>   (written 0600; never printed)');
    process.exit(2);
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const der = (k: { export(o: object): Buffer | string }, type: 'pkcs8' | 'spki') =>
    (k.export({ type, format: 'der' }) as Buffer).toString('base64');
  try {
    writeFileSync(file, `${der(privateKey, 'pkcs8')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (err) {
    console.error(`audit:keygen: could not create ${file}: ${(err as Error).message}`);
    process.exit(1);
  }
  console.log(`key id:     ${auditSealKeyId(publicKey)}`);
  console.log(`public key: ${der(publicKey, 'spki')}`);
  console.log(
    `private key written to ${file} (mode 0600). Store it as AUDIT_SEAL_PRIVATE_KEY, then delete the file.`,
  );
}

main(process.argv.slice(2));
