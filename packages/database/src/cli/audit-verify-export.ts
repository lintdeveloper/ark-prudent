import type { KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AuditExportFormatError,
  type AuditExportVerdict,
  parseAuditExport,
  verifyAuditExport,
} from '../audit-export';
import { developmentAuditSealKey, parseAuditSealPublicKeys } from '../audit-seal';

/**
 * `pnpm audit:verify-export <file> --public-key <base64 SPKI> [--public-key <…>]` (ADR-042).
 *
 * Checks an audit export OFFLINE: no database, no network, no configuration. It recomputes every
 * record hash and the chain linkage, checks every seal's signature with the keys YOU pass, and that
 * each sealed record still has the hash that was sealed. Keys listed inside the file are never
 * trusted: anyone able to rewrite the records could list a key of their own and sign with it. Get
 * Prudent's public key some other way (from Prudent directly, or from an earlier export you have
 * already checked) and pass it.
 *
 * Exit codes: 0 the export verifies, every record up to the export's own sealed (or at most
 * --max-unsealed after the last seal); 1 it does not (the first broken entry is named); 2 it could
 * not be checked or not fully: usage, unreadable, cut short, not this format, no trusted key, no
 * seals, or more unsealed records than allowed. Removing seals from the end of a file is only
 * detectable as "not fully verified": compare the last seal with one Prudent gave you earlier.
 */
export const EXIT = { verified: 0, broken: 1, unchecked: 2 } as const;

type Io = { out: (s: string) => void; err: (s: string) => void; readFile: (path: string) => string };

const USAGE =
  'usage: audit:verify-export <export.jsonl> --public-key <base64 SPKI> [--public-key <…>] [--max-unsealed <n>]\n' +
  '  Keys are trusted only when passed here; the keys listed in the file are not trusted.\n' +
  '  --max-unsealed: how many records after the last seal (not counting the export itself) you accept\n' +
  '  as VERIFIED; default 0. Nothing but the file vouches for them.';

export function runAuditVerifyExport(argv: readonly string[], io: Io): number {
  const files: string[] = [];
  const keyArgs: string[] = [];
  let maxUnsealed = 0;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--public-key' || a === '--public-keys') {
      const v = argv[++i];
      if (!v) return usage(io, `${a} needs a value`);
      keyArgs.push(v);
    } else if (a.startsWith('--public-key=')) keyArgs.push(a.slice('--public-key='.length));
    else if (a === '--max-unsealed' || a.startsWith('--max-unsealed=')) {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i];
      if (!v || !/^[0-9]{1,9}$/.test(v)) return usage(io, '--max-unsealed needs a whole number');
      maxUnsealed = Number(v);
    } else if (a === '-h' || a === '--help') {
      io.out(USAGE);
      return EXIT.unchecked;
    } else if (a.startsWith('-')) return usage(io, `unknown option ${a}`);
    else files.push(a);
  }
  if (files.length !== 1) return usage(io, 'name exactly one export file');

  let trusted: Map<string, KeyObject>;
  try {
    trusted = parseAuditSealPublicKeys(keyArgs.join(','));
  } catch (err) {
    return usage(io, `--public-key is not a base64 Ed25519 SPKI public key (${(err as Error).message})`);
  }

  let text: string;
  try {
    text = io.readFile(files[0]!);
  } catch (err) {
    io.err(`cannot read ${files[0]}: ${(err as Error).message}`);
    return EXIT.unchecked;
  }

  let verdict: AuditExportVerdict;
  try {
    verdict = verifyAuditExport(parseAuditExport(text), trusted);
  } catch (err) {
    if (!(err instanceof AuditExportFormatError)) throw err;
    io.err(`NOT CHECKED: ${err.message}`);
    io.err('Nothing in this file has been verified. Ask for the export again.');
    return EXIT.unchecked;
  }

  const devKeyId = developmentAuditSealKey().keyId;
  const warnings = [...verdict.warnings];
  if (trusted.has(devKeyId))
    warnings.push(
      `you passed the published DEVELOPMENT key (${devKeyId}); anyone can sign with it, so its seals prove nothing outside development and tests`,
    );
  for (const w of warnings) io.err(`warning: ${w}`);

  if (!verdict.ok) {
    const where = [
      verdict.seq === null ? null : `seq ${verdict.seq}`,
      verdict.line === null ? null : `line ${verdict.line}`,
    ]
      .filter(Boolean)
      .join(', ');
    io.out(`BROKEN at ${where || 'the end of the file'}: ${verdict.reason}`);
    return EXIT.broken;
  }

  io.out(`Tenant ${verdict.tenantId}, exported ${verdict.exportedAt} by user ${verdict.exportedBy}.`);
  io.out(`Chain intact through seq ${verdict.length}: every record re-hashed and linked to the one before.`);
  if (!verdict.sealsChecked) {
    io.out(
      `NOT VERIFIED: no --public-key given, so the ${verdict.seals} seal(s) were not checked. The chain alone ` +
        'cannot show the records are the ones written (ADR-039): pass the public key you obtained from Prudent.',
    );
    return EXIT.unchecked;
  }
  // Records after the last seal, not counting the export's own (never sealed when the file is made).
  const vouchedThrough = Number(verdict.sealedThrough ?? 0n);
  const unvouched = Math.max(0, verdict.length - 1 - vouchedThrough);
  if (verdict.sealedThrough !== null)
    io.out(
      `Sealed through seq ${verdict.sealedThrough} at ${verdict.sealedAt?.toISOString()}; ${verdict.seals} seal(s) verified with the key(s) you passed.`,
    );
  io.out(
    'Seals vouch only for records up to the last seal. Seals removed from the end of the file cannot be told ' +
      'from seals never made: compare that last seal (seq, hash, time) with a copy Prudent published or sent you earlier.',
  );
  if (verdict.length > 1 && verdict.seals === 0) {
    io.out(
      `NOT FULLY VERIFIED: no seals. Nothing but this file vouches for its ${verdict.length - 1} record(s); ` +
        'whoever can write the database could have rewritten them.',
    );
    return EXIT.unchecked;
  }
  if (unvouched > maxUnsealed) {
    io.out(
      `NOT FULLY VERIFIED: sealed through seq ${vouchedThrough}; ${unvouched} record(s) after it ` +
        `(seq ${vouchedThrough + 1} to ${verdict.length - 1}, the export's own record aside) are vouched for by nothing but this file. ` +
        `Ask for the export again once the worker has sealed them, or accept them with --max-unsealed ${unvouched}.`,
    );
    return EXIT.unchecked;
  }
  if (unvouched > 0)
    io.out(`${unvouched} record(s) after the last seal accepted unsealed (--max-unsealed ${maxUnsealed}).`);
  io.out('VERIFIED');
  return EXIT.verified;
}

function usage(io: Io, problem: string): number {
  io.err(`audit:verify-export: ${problem}`);
  io.err(USAGE);
  return EXIT.unchecked;
}

// Run as a program, not when imported (the unit tests import runAuditVerifyExport).
if (typeof require !== 'undefined' && require.main === module) {
  process.exitCode = runAuditVerifyExport(process.argv.slice(2), {
    out: (s) => console.log(s),
    err: (s) => console.error(s),
    // Run through `pnpm audit:verify-export`, the working directory is the repository root; a
    // relative path means relative to where the auditor typed it, which pnpm passes as INIT_CWD.
    readFile: (p) => readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), p), 'utf8'),
  });
}
