import { type KeyObject, createPublicKey } from 'node:crypto';
import {
  AUDIT_EXPORT_FORMAT,
  AUDIT_EXPORT_VERSION,
  type AuditExportEnd,
  AuditExportEndSchema,
  type AuditExportHeader,
  AuditExportHeaderSchema,
  type AuditExportRecord,
  AuditExportRecordSchema,
  type AuditExportSeal,
  AuditExportSealSchema,
} from '@ark-prudent/contracts';
import {
  AUDIT_GENESIS_HASH,
  type AuditRecord,
  computeAuditHash,
  readAuditTrailPage,
  verifyAuditTrail,
} from './audit-trail';
import {
  AUDIT_SEAL_DOMAIN,
  AUDIT_SEAL_VERSION,
  type AuditSeal,
  auditSealKeyId,
  readAuditSeals,
  verifyAuditSeals,
} from './audit-seal';
import type { TenantScope, Tx } from './tenant-scope';

/**
 * The audit export (ADR-042): the tenant's trail and seals as JSON Lines, built here and checked
 * here, so the file the API writes and the file the offline verifier reads cannot disagree about
 * the format. Verification reuses verifyAuditTrail and verifyAuditSeals, the functions behind
 * GET /v1/audit/verify, so the online and the offline check cannot drift apart either.
 *
 * Nothing in this module touches the database at RUN time except exportAuditTrail, which is given a
 * transaction; the offline verifier imports it without a client, a connection string or Prisma.
 */

/** The event type of the export's own audit record: the last record of every export. */
export const AUDIT_EXPORTED_EVENT = 'audit.exported';
const PAGE = 1000;

const HASHING: AuditExportHeader['hashing'] = {
  algorithm: 'sha256',
  recordVersion: 1,
  canonicalization:
    'sha256 over canonical JSON (keys sorted by UTF-16 code unit, no whitespace) of {v:1, tenantId, seq (decimal string), id, eventType, payload, recordedAt (ISO 8601 UTC, milliseconds), prevHash}',
  genesisHash: AUDIT_GENESIS_HASH,
};
const SEALING: AuditExportHeader['sealing'] = {
  algorithm: 'ed25519',
  messageVersion: AUDIT_SEAL_VERSION,
  domain: AUDIT_SEAL_DOMAIN,
};

const line = (value: object) => `${JSON.stringify(value)}\n`;

export const auditExportRecordLine = (r: AuditRecord): string =>
  line({
    type: 'record',
    seq: r.seq.toString(),
    id: r.id,
    eventType: r.eventType,
    payload: r.payload,
    recordedAt: r.recordedAt.toISOString(),
    prevHash: r.prevHash,
    hash: r.hash,
  } satisfies AuditExportRecord);

export const auditExportSealLine = (s: AuditSeal): string =>
  line({
    type: 'seal',
    seq: s.seq.toString(),
    hash: s.hash,
    sealedAt: s.sealedAt.toISOString(),
    keyId: s.keyId,
    signature: s.signature,
  } satisfies AuditExportSeal);

export function auditExportHeaderLine(input: {
  tenantId: string;
  exportedAt: Date;
  exportedBy: { userId: string };
  publicKeys: ReadonlyMap<string, KeyObject>;
}): string {
  return line({
    type: 'header',
    format: AUDIT_EXPORT_FORMAT,
    version: AUDIT_EXPORT_VERSION,
    tenantId: input.tenantId,
    exportedAt: input.exportedAt.toISOString(),
    exportedBy: { userId: input.exportedBy.userId },
    hashing: HASHING,
    sealing: SEALING,
    keys: [...input.publicKeys].map(([keyId, key]) => ({
      keyId,
      publicKey: (key.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64'),
    })),
  } satisfies AuditExportHeader);
}

export const auditExportEndLine = (end: { records: number; seals: number; head: AuditRecord }): string =>
  line({
    type: 'end',
    records: end.records,
    seals: end.seals,
    head: { seq: end.head.seq.toString(), hash: end.head.hash },
  } satisfies AuditExportEnd);

/** `audit-export-<tenant id>-<UTC date>.jsonl`: the id, not the name, which can change and needs escaping. */
export const auditExportFileName = (tenantId: string, at: Date): string =>
  `audit-export-${tenantId}-${at.toISOString().slice(0, 10)}.jsonl`;

export type AuditExportFile = { fileName: string; body: string; records: number; seals: number };

/**
 * Opens a SHORT tenant-scoped transaction (RLS applies, as for any read of the caller's) and runs `fn`
 * in it. The export calls it once for its own record and once per page, never across the whole job.
 */
export type ScopedRun = <T>(fn: (tx: Tx, scope: TenantScope) => Promise<T>) => Promise<T>;

/**
 * Export the caller's tenant (ADR-042).
 *
 * 1. `appendOwn` appends the export's own `audit.exported` record in a transaction of its own, which
 *    COMMITS before anything is read. The tenant's chain-head lock is held for that one append only.
 * 2. Seals, then records `seq <= own.seq`, are read a page at a time, each page in its own short
 *    transaction. The trail is append-only and the range is closed, so the pages cannot disagree;
 *    a record written meanwhile has a higher seq and is simply not in this file. Nothing here holds
 *    the head lock, so the tenant's audited writes carry on during a long export, and no single
 *    transaction grows with the trail (Prisma's interactive-transaction timeout is 10 s).
 *
 * The file is built in memory and sent once complete.
 */
export async function exportAuditTrail(
  run: ScopedRun,
  input: {
    /** Appends the export's own record; returns it and the user it names as the exporter. */
    appendOwn: (tx: Tx, scope: TenantScope) => Promise<{ own: AuditRecord; exportedBy: { userId: string } }>;
    publicKeys: ReadonlyMap<string, KeyObject>;
    pageSize?: number;
    /** Tests only: runs inside each records page's transaction, after the page is read. */
    afterPage?: () => Promise<void>;
  },
): Promise<AuditExportFile> {
  const { own, exportedBy } = await run(input.appendOwn);
  const { tenantId } = await run((_tx, scope) => Promise.resolve(scope));
  const seals = (await run((tx, scope) => readAuditSeals(tx, scope))).filter((s) => s.seq <= own.seq);
  const parts = [
    auditExportHeaderLine({
      tenantId,
      exportedAt: own.recordedAt,
      exportedBy,
      publicKeys: input.publicKeys,
    }),
  ];
  let after = 0n;
  let last: AuditRecord | undefined;
  for (;;) {
    const page = await run(async (tx, scope) => {
      const rows = await readAuditTrailPage(tx, scope, after, input.pageSize ?? PAGE, own.seq);
      await input.afterPage?.();
      return rows;
    });
    for (const r of page) {
      parts.push(auditExportRecordLine(r));
      last = r;
    }
    if (page.length === 0 || last === undefined || last.seq >= own.seq) break;
    after = last.seq;
  }
  if (!last || last.seq !== own.seq || last.hash !== own.hash)
    throw new Error('audit export: the trail read does not end at the export record');
  for (const s of seals) parts.push(auditExportSealLine(s));
  parts.push(auditExportEndLine({ records: Number(own.seq), seals: seals.length, head: own }));
  return {
    fileName: auditExportFileName(tenantId, own.recordedAt),
    body: parts.join(''),
    records: Number(own.seq),
    seals: seals.length,
  };
}

// ---------------------------------------------------------------------------------------------
// Reading and verifying an export, offline.
// ---------------------------------------------------------------------------------------------

/**
 * The file is not an export this verifier can judge: empty, not this format or version, or cut
 * short (no `end` line). Nothing in it has been checked. Distinct from a BROKEN export, whose
 * content was checked and found altered.
 */
export class AuditExportFormatError extends Error {
  constructor(
    message: string,
    readonly line?: number,
  ) {
    super(line === undefined ? message : `line ${line}: ${message}`);
    this.name = 'AuditExportFormatError';
  }
}

export type ParsedAuditExport = {
  header: AuditExportHeader;
  end: AuditExportEnd;
  /** Every line between header and end, unparsed past JSON, with its 1-based line number. */
  body: { line: number; text: string }[];
};

const zodIssue = (e: { issues: { path: PropertyKey[]; message: string }[] }) => {
  const i = e.issues[0];
  return i ? `${i.path.map(String).join('.') || '(line)'}: ${i.message}` : 'invalid';
};

/**
 * Split an export into header, body and end. Throws AuditExportFormatError when the file cannot be
 * judged at all; a malformed line in the BODY is left for verification, which reports it as the
 * record it should have been.
 */
export function parseAuditExport(text: string): ParsedAuditExport {
  if (text.length === 0) throw new AuditExportFormatError('the file is empty');
  if (!text.endsWith('\n'))
    throw new AuditExportFormatError(
      'the file does not end with a newline: it was cut short (truncated in transfer or on disk)',
    );
  const lines = text.slice(0, -1).split('\n');
  const json = (text: string, n: number) => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AuditExportFormatError('not valid JSON', n);
    }
  };
  const first = json(lines[0]!, 1) as { format?: unknown; version?: unknown };
  if (first?.format !== AUDIT_EXPORT_FORMAT)
    throw new AuditExportFormatError(`not an ${AUDIT_EXPORT_FORMAT} file`, 1);
  if (first.version !== AUDIT_EXPORT_VERSION)
    throw new AuditExportFormatError(
      `format version ${String(first.version)}; this verifier reads version ${AUDIT_EXPORT_VERSION}`,
      1,
    );
  const header = AuditExportHeaderSchema.safeParse(first);
  if (!header.success) throw new AuditExportFormatError(`not a valid header: ${zodIssue(header.error)}`, 1);
  if (lines.length < 2)
    throw new AuditExportFormatError('the file has a header and nothing else: it was cut short');
  const lastText = lines[lines.length - 1]!;
  let lastValue: unknown;
  try {
    lastValue = JSON.parse(lastText);
  } catch {
    lastValue = undefined;
  }
  const end = AuditExportEndSchema.safeParse(lastValue);
  if (!end.success)
    throw new AuditExportFormatError(
      'the last line is not the end line: the file was cut short (truncated in transfer or on disk)',
      lines.length,
    );
  return {
    header: header.data,
    end: end.data,
    body: lines.slice(1, -1).map((t, i) => ({ line: i + 2, text: t })),
  };
}

export type AuditExportVerdict =
  | {
      ok: true;
      tenantId: string;
      exportedAt: string;
      exportedBy: string;
      /** Records in the chain, all recomputed and linked. */
      length: number;
      /** False when no trusted key was given: then nothing below about seals was checked. */
      sealsChecked: boolean;
      seals: number;
      sealedThrough: bigint | null;
      sealedAt: Date | null;
      /** Records after the last verified seal: only as trustworthy as whoever made the file. */
      unsealed: number;
      warnings: string[];
    }
  | { ok: false; seq: bigint | null; line: number | null; reason: string; warnings: string[] };

/**
 * Verify a parsed export against the keys the AUDITOR trusts. Keys listed in the file are never
 * trusted on their own (see ADR-042, trust model): they are compared and reported only.
 *
 * Order of checks: each body line is well formed, records come before seals; then the chain
 * (verifyAuditTrail); then every seal (verifyAuditSeals), if any key is trusted; then the end line's
 * counts and head, which is what catches a record removed from the end; then that the last record
 * is the export's own, made by the person the header names.
 */
export function verifyAuditExport(
  parsed: ParsedAuditExport,
  trustedKeys: ReadonlyMap<string, KeyObject>,
): AuditExportVerdict {
  const { header, end } = parsed;
  const warnings = keyWarnings(header, trustedKeys);
  const broken = (seq: bigint | null, lineNo: number | null, reason: string): AuditExportVerdict => ({
    ok: false,
    seq,
    line: lineNo,
    reason,
    warnings,
  });

  const records: AuditRecord[] = [];
  const recordLine = new Map<number, number>();
  const seals: AuditSeal[] = [];
  const sealLine = new Map<bigint, number>();
  for (const { line: n, text } of parsed.body) {
    const expected = BigInt(records.length + 1);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return seals.length
        ? broken(null, n, 'not valid JSON (a seal line)')
        : broken(expected, n, 'not valid JSON where this record should be');
    }
    const type = (value as { type?: unknown } | null)?.type;
    if (type === 'record') {
      if (seals.length) return broken(null, n, 'a record after the seals');
      const r = AuditExportRecordSchema.safeParse(value);
      if (!r.success) return broken(expected, n, `not a well-formed record (${zodIssue(r.error)})`);
      recordLine.set(records.length, n);
      records.push({
        tenantId: header.tenantId,
        seq: BigInt(r.data.seq),
        id: r.data.id,
        eventType: r.data.eventType,
        // The payload AS PARSED, never as the schema returns it: zod's record drops a "__proto__"
        // key that JSON.parse keeps as an own key and that the online hash (canonicalJson over the
        // JSON.parse'd jsonb) covers. Hashing the schema's copy hid such a key from the hash.
        payload: (value as { payload: Record<string, unknown> }).payload,
        recordedAt: new Date(r.data.recordedAt),
        prevHash: r.data.prevHash,
        hash: r.data.hash,
      });
    } else if (type === 'seal') {
      const s = AuditExportSealSchema.safeParse(value);
      if (!s.success) return broken(null, n, `not a well-formed seal (${zodIssue(s.error)})`);
      const seq = BigInt(s.data.seq);
      sealLine.set(seq, n);
      seals.push({
        tenantId: header.tenantId,
        seq,
        hash: s.data.hash,
        sealedAt: new Date(s.data.sealedAt),
        keyId: s.data.keyId,
        signature: s.data.signature,
      });
    } else {
      return seals.length
        ? broken(null, n, `an unexpected line (type ${JSON.stringify(type)})`)
        : broken(
            expected,
            n,
            `an unexpected line where this record should be (type ${JSON.stringify(type)})`,
          );
    }
  }

  // The chain, by the function GET /v1/audit/verify uses. canonicalJson refuses values it cannot
  // represent exactly (an unsafe integer typed into a payload); that is a broken record, not a crash.
  let chain: ReturnType<typeof verifyAuditTrail>;
  try {
    chain = verifyAuditTrail(records);
  } catch (err) {
    const i = records.findIndex((r) => {
      try {
        computeAuditHash(r);
        return false;
      } catch {
        return true;
      }
    });
    return broken(
      records[i]?.seq ?? null,
      recordLine.get(i) ?? null,
      `cannot be hashed: ${(err as Error).message}`,
    );
  }
  if (!chain.ok) {
    // A gap stops the walk at the first record out of place; a link or hash failure at seq N is
    // the N-th record, since every record before it was in place.
    const i = chain.reason.startsWith('gap')
      ? records.findIndex((r, k) => r.seq !== BigInt(k + 1))
      : Number(chain.seq) - 1;
    return broken(chain.seq, recordLine.get(i) ?? null, chain.reason);
  }

  let sealing = { seals: seals.length, sealedThrough: null as bigint | null, sealedAt: null as Date | null };
  const sealsChecked = trustedKeys.size > 0;
  if (sealsChecked) {
    const checked = verifyAuditSeals(records, seals, trustedKeys);
    if (!checked.ok) {
      const unknownKey = /^sealed by a key that is not configured \((.+)\)$/.exec(checked.reason)?.[1];
      const reason = unknownKey
        ? `sealed by ${unknownKey}, a key you did not pass as trusted` +
          (header.keys.some((k) => k.keyId === unknownKey)
            ? '. The file lists it, but a key is trusted only when you pass it (--public-key)'
            : '')
        : checked.reason;
      return broken(checked.seq, sealLine.get(checked.seq) ?? null, reason);
    }
    sealing = { seals: checked.seals, sealedThrough: checked.sealedThrough, sealedAt: checked.sealedAt };
  }

  // The end line: a record removed from the END leaves a chain that is intact, only shorter.
  const lastLine = parsed.body.length + 2;
  if (end.records !== records.length)
    return broken(
      BigInt(Math.min(end.records, records.length) + 1),
      lastLine,
      `the end line counts ${end.records} records, the file holds ${records.length}: records were removed or added`,
    );
  if (end.seals !== seals.length)
    return broken(null, lastLine, `the end line counts ${end.seals} seals, the file holds ${seals.length}`);
  const last = records.at(-1);
  if (!last || last.seq.toString() !== end.head.seq || last.hash !== end.head.hash)
    return broken(BigInt(end.head.seq), lastLine, 'the last record is not the chain head the end line names');
  if (last.eventType !== AUDIT_EXPORTED_EVENT || last.payload.byUserId !== header.exportedBy.userId)
    return broken(
      last.seq,
      recordLine.get(records.length - 1) ?? null,
      `the last record is not this export's own ${AUDIT_EXPORTED_EVENT} entry by the exporter the header names`,
    );
  if (header.exportedAt !== last.recordedAt.toISOString())
    return broken(
      last.seq,
      1,
      `the header's exportedAt (${header.exportedAt}) is not the time the export's own record was written (${last.recordedAt.toISOString()})`,
    );

  return {
    ok: true,
    tenantId: header.tenantId,
    exportedAt: header.exportedAt,
    exportedBy: header.exportedBy.userId,
    length: chain.length,
    sealsChecked,
    seals: sealing.seals,
    sealedThrough: sealing.sealedThrough,
    sealedAt: sealing.sealedAt,
    unsealed: chain.length - Number(sealing.sealedThrough ?? 0n),
    warnings,
  };
}

/** What the file says about keys, compared with what the auditor passed. Never a reason to trust. */
function keyWarnings(header: AuditExportHeader, trusted: ReadonlyMap<string, KeyObject>): string[] {
  const out: string[] = [];
  for (const k of header.keys) {
    let id: string | null;
    try {
      id = auditSealKeyId(
        createPublicKey({ key: Buffer.from(k.publicKey, 'base64'), format: 'der', type: 'spki' }),
      );
    } catch {
      id = null;
    }
    if (id !== k.keyId)
      out.push(`the file lists key ${k.keyId} with a public key whose fingerprint is ${id ?? 'unreadable'}`);
    else if (!trusted.has(k.keyId))
      out.push(`the file lists key ${k.keyId}, which you did not pass; it is not trusted`);
  }
  return out;
}
