import { type KeyObject, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_EXPORTED_EVENT,
  AuditExportFormatError,
  exportAuditTrail,
  parseAuditExport,
  verifyAuditExport,
} from './audit-export';
import { AUDIT_GENESIS_HASH, type AuditRecord, computeAuditHash } from './audit-trail';
import { type AuditSeal, auditSealKeyId, signAuditSeal } from './audit-seal';
import { EXIT, runAuditVerifyExport } from './cli/audit-verify-export';
import { type Tx, tenantScope } from './tenant-scope';

const T = '018f4be0-0000-7000-8000-000000000001';
const EXPORTER = '018f4be0-0000-7000-8000-0000000000aa';
const pair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicKey, id: auditSealKeyId(publicKey) };
};
const key = pair();
const other = pair();
const keys = (...k: { publicKey: KeyObject; id: string }[]) => new Map(k.map((x) => [x.id, x.publicKey]));
const b64 = (k: KeyObject) => (k.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');

/** A trail of `n` business records then the export's own record, the first `sealed` of them sealed. */
function trail(n: number, sealedThrough: number[]) {
  const records: AuditRecord[] = [];
  const add = (eventType: string, payload: Record<string, unknown>) => {
    const seq = BigInt(records.length + 1);
    const r = {
      tenantId: T,
      seq,
      id: `018f4be0-0000-7000-8000-${String(seq).padStart(12, '0')}`,
      eventType,
      payload,
      recordedAt: new Date(Date.UTC(2026, 11, 26, 9, 0, Number(seq), 123)),
      prevHash: records.at(-1)?.hash ?? AUDIT_GENESIS_HASH,
    };
    records.push({ ...r, hash: computeAuditHash(r) });
  };
  for (let i = 1; i <= n; i++)
    add('repayment.recorded', { amount: String(100000 * i), nested: { ref: `R-${i}`, n: i } });
  const seals: AuditSeal[] = sealedThrough.map((s) =>
    signAuditSeal(
      {
        tenantId: T,
        seq: BigInt(s),
        hash: records[s - 1]!.hash,
        sealedAt: new Date(Date.UTC(2026, 11, 26, 10, s)),
      },
      key.privateKey,
    ),
  );
  add(AUDIT_EXPORTED_EVENT, { byUserId: EXPORTER, format: 'ark-prudent/audit-export', version: 1 });
  return { records, seals };
}

/** A transaction double answering the two reads the export makes, as Postgres rows. */
function fakeTx(records: AuditRecord[], seals: AuditSeal[]): Tx {
  return {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('FROM audit_seals'))
        return Promise.resolve(
          seals.map((s) => ({
            tenant_id: s.tenantId,
            seq: s.seq,
            hash: s.hash,
            sealed_at: s.sealedAt,
            key_id: s.keyId,
            signature: s.signature,
          })),
        );
      const [, after, through, limit] = values as [string, bigint, bigint, number];
      return Promise.resolve(
        records
          .filter((r) => r.seq > after && r.seq <= through)
          .slice(0, limit)
          .map((r) => ({
            tenant_id: r.tenantId,
            seq: r.seq,
            id: r.id,
            event_type: r.eventType,
            payload: JSON.parse(JSON.stringify(r.payload)) as Record<string, unknown>,
            prev_hash: r.prevHash,
            hash: r.hash,
            recorded_at: r.recordedAt,
          })),
      );
    },
  } as unknown as Tx;
}

/** The export as the handler runs it, over the double: each scoped run gets the same fake transaction. */
function buildFrom(
  records: AuditRecord[],
  seals: AuditSeal[],
  opts: {
    own: AuditRecord;
    exportedBy: { userId: string };
    publicKeys: Map<string, KeyObject>;
    pageSize?: number;
  },
) {
  const tx = fakeTx(records, seals);
  const { own, exportedBy, ...rest } = opts;
  return exportAuditTrail((fn) => fn(tx, tenantScope(T)), {
    ...rest,
    appendOwn: () => Promise.resolve({ own, exportedBy }),
  });
}

async function exportOf(n = 6, sealedThrough = [2, 4]) {
  const { records, seals } = trail(n, sealedThrough);
  const file = await buildFrom(records, seals, {
    own: records.at(-1)!,
    exportedBy: { userId: EXPORTER },
    publicKeys: keys(key),
    pageSize: 2, // several pages, so paging is exercised
  });
  return { file, records, seals };
}

const verify = (text: string, trusted = keys(key)) => verifyAuditExport(parseAuditExport(text), trusted);
const lines = (text: string) => text.slice(0, -1).split('\n');
const join = (ls: string[]) => `${ls.join('\n')}\n`;
/** Rewrite the JSON on line `n` (1-based). */
const editLine = (text: string, n: number, edit: (o: Record<string, unknown>) => void) => {
  const ls = lines(text);
  const o = JSON.parse(ls[n - 1]!) as Record<string, unknown>;
  edit(o);
  ls[n - 1] = JSON.stringify(o);
  return join(ls);
};
/** Line of record `seq`: the header is line 1. */
const recordLine = (seq: number) => seq + 1;

describe('the audit export, verified offline', () => {
  it('a valid export verifies, sealed through the last seal, with the export as its last record', async () => {
    const { file, records } = await exportOf();
    expect(file.fileName).toBe(`audit-export-${T}-2026-12-26.jsonl`);
    expect(file.records).toBe(7);
    expect(file.seals).toBe(2);
    const v = verify(file.body);
    expect(v).toMatchObject({
      ok: true,
      tenantId: T,
      exportedBy: EXPORTER,
      length: 7,
      sealsChecked: true,
      seals: 2,
      sealedThrough: 4n,
      unsealed: 3,
    });
    expect(lines(file.body)).toHaveLength(1 + records.length + 2 + 1);
  });

  it('the header names the hash and seal formats, and lists the configured keys for information', async () => {
    const { file } = await exportOf();
    const header = JSON.parse(lines(file.body)[0]!) as Record<string, unknown>;
    expect(header).toMatchObject({
      type: 'header',
      format: 'ark-prudent/audit-export',
      version: 1,
      hashing: { algorithm: 'sha256', recordVersion: 1, genesisHash: AUDIT_GENESIS_HASH },
      sealing: { algorithm: 'ed25519', messageVersion: 1, domain: 'ark-prudent/audit-seal/v1\n' },
      keys: [{ keyId: key.id, publicKey: b64(key.publicKey) }],
    });
  });

  describe('tampering with any field of any record breaks it at that seq', () => {
    const fields: [string, (o: Record<string, unknown>) => void][] = [
      ['id', (o) => (o.id = '018f4be0-0000-7000-8000-0000000000ff')],
      ['eventType', (o) => (o.eventType = 'repayment.reversed')],
      ['payload value', (o) => ((o.payload as Record<string, unknown>).amount = '1')],
      [
        'nested payload value',
        (o) => (((o.payload as Record<string, unknown>).nested as { n: number }).n = 99),
      ],
      ['payload key added', (o) => ((o.payload as Record<string, unknown>).extra = true)],
      ['recordedAt', (o) => (o.recordedAt = '2026-12-26T09:00:59.123Z')],
      ['prevHash', (o) => (o.prevHash = `sha256:${'1'.repeat(64)}`)],
      ['hash', (o) => (o.hash = `sha256:${'2'.repeat(64)}`)],
    ];
    for (const seq of [1, 3, 5, 6]) {
      for (const [name, edit] of fields) {
        it(`${name} of seq ${seq}`, async () => {
          const { file } = await exportOf();
          const v = verify(editLine(file.body, recordLine(seq), edit));
          expect(v).toMatchObject({ ok: false, seq: BigInt(seq), line: recordLine(seq) });
        });
      }
    }

    it('the export record itself (seq 7): recordedAt, or its exporter', async () => {
      const { file } = await exportOf();
      expect(
        verify(editLine(file.body, recordLine(7), (o) => (o.recordedAt = '2027-01-01T00:00:00.000Z'))),
      ).toMatchObject({ ok: false, seq: 7n });
      expect(
        verify(
          editLine(file.body, recordLine(7), (o) => ((o.payload as Record<string, unknown>).byUserId = T)),
        ),
      ).toMatchObject({ ok: false, seq: 7n });
    });

    it('a record rewritten with every later hash recomputed is caught by the seal over it', async () => {
      const { records, seals } = trail(6, [2, 4]);
      // The table owner's rewrite (ADR-039): consistent chain, forged content at seq 3.
      const forged: AuditRecord[] = [];
      for (const r of records) {
        const base = { ...r, prevHash: forged.at(-1)?.hash ?? AUDIT_GENESIS_HASH };
        if (r.seq === 3n) base.payload = { ...r.payload, amount: '99999999900' };
        forged.push({ ...base, hash: computeAuditHash(base) });
      }
      const file = await buildFrom(forged, seals, {
        own: forged.at(-1)!,
        exportedBy: { userId: EXPORTER },
        publicKeys: keys(key),
      });
      expect(verify(file.body)).toMatchObject({
        ok: false,
        seq: 4n,
        reason: 'the record differs from what was sealed',
      });
    });

    it('a __proto__ key smuggled into a sealed record is hashed, so the record breaks (F1)', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      // JSON.parse keeps "__proto__" as an own key; a schema that drops it would hide it from the hash.
      ls[recordLine(2) - 1] = ls[recordLine(2) - 1]!.replace(
        '"payload":{',
        '"payload":{"__proto__":{"amount":"999"},',
      );
      expect(ls[recordLine(2) - 1]).toContain('"__proto__"');
      expect(verify(join(ls))).toMatchObject({ ok: false, seq: 2n, line: recordLine(2) });
    });

    it('a __proto__ key the trail really holds verifies offline as it does online', async () => {
      // The online path reads jsonb through JSON.parse, which keeps "__proto__" as an own key, and
      // canonicalJson hashes own keys: the offline verifier must hash exactly the same object.
      const payload = JSON.parse('{"__proto__":{"amount":"1"},"amount":"2"}') as Record<string, unknown>;
      expect(Object.keys(payload)).toContain('__proto__');
      const { records, seals } = trail(3, [2]);
      const r = { ...records[0]!, payload };
      const rebuilt: AuditRecord[] = [];
      for (const x of [r, ...records.slice(1)]) {
        const base = { ...x, prevHash: rebuilt.at(-1)?.hash ?? AUDIT_GENESIS_HASH };
        rebuilt.push({ ...base, hash: computeAuditHash(base) });
      }
      const resealed = seals.map((s) =>
        signAuditSeal(
          { tenantId: T, seq: s.seq, hash: rebuilt[Number(s.seq) - 1]!.hash, sealedAt: s.sealedAt },
          key.privateKey,
        ),
      );
      const file = await buildFrom(rebuilt, resealed, {
        own: rebuilt.at(-1)!,
        exportedBy: { userId: EXPORTER },
        publicKeys: keys(key),
      });
      expect(file.body).toContain('"__proto__"');
      expect(verify(file.body)).toMatchObject({ ok: true });
    });

    it('a payload number JSON cannot carry exactly is a broken record, not a crash', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      ls[recordLine(2) - 1] = ls[recordLine(2) - 1]!.replace('"n":2', '"n":12345678901234567890');
      expect(verify(join(ls))).toMatchObject({ ok: false, seq: 2n, line: recordLine(2) });
    });

    it('a record line that is no longer JSON is reported as the record it should have been', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      ls[recordLine(4) - 1] = ls[recordLine(4) - 1]!.slice(0, -1);
      expect(verify(join(ls))).toMatchObject({ ok: false, seq: 4n, line: recordLine(4) });
    });

    it('the header naming another exporter than the trail records is refused', async () => {
      const { file } = await exportOf();
      const v = verify(editLine(file.body, 1, (o) => (o.exportedBy = { userId: T })));
      expect(v).toMatchObject({ ok: false, seq: 7n, line: recordLine(7) });
      if (v.ok) throw new Error('unreachable');
      expect(v.reason).toContain('by the exporter the header names');
    });

    it('the header naming another export time than its own record is refused (F3)', async () => {
      const { file } = await exportOf();
      const v = verify(editLine(file.body, 1, (o) => (o.exportedAt = '2027-06-01T00:00:00.000Z')));
      expect(v).toMatchObject({ ok: false, seq: 7n, line: 1 });
      if (v.ok) throw new Error('unreachable');
      expect(v.reason).toContain("the header's exportedAt (2027-06-01T00:00:00.000Z)");
    });

    it('a time written any other way than toISOString is refused, so the file is byte-canonical', async () => {
      const { file } = await exportOf();
      const same = editLine(
        file.body,
        recordLine(2),
        (o) => (o.recordedAt = (o.recordedAt as string).replace('Z', '+00:00')),
      );
      expect(verify(same)).toMatchObject({ ok: false, seq: 2n, line: recordLine(2) });
      const sealLine = lines(file.body).length - 1;
      const impossible = editLine(file.body, sealLine, (o) => (o.sealedAt = '2026-13-01T00:00:00.000Z'));
      expect(verify(impossible)).toMatchObject({ ok: false, line: sealLine });
    });

    it('the header naming another tenant breaks the first record', async () => {
      const { file } = await exportOf();
      const v = verify(editLine(file.body, 1, (o) => (o.tenantId = '018f4be0-0000-7000-8000-000000000002')));
      expect(v).toMatchObject({ ok: false, seq: 1n });
    });
  });

  describe('reordering or removing records breaks the chain', () => {
    it('two records swapped', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      [ls[recordLine(3) - 1], ls[recordLine(4) - 1]] = [ls[recordLine(4) - 1]!, ls[recordLine(3) - 1]!];
      expect(verify(join(ls))).toMatchObject({
        ok: false,
        seq: 4n,
        line: recordLine(3),
        reason: 'gap: expected seq 3',
      });
    });

    it('a record removed from the middle', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      ls.splice(recordLine(3) - 1, 1);
      expect(verify(join(ls))).toMatchObject({ ok: false, seq: 4n, reason: 'gap: expected seq 3' });
    });

    it('the last record removed, though the chain that is left is intact', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      ls.splice(recordLine(7) - 1, 1);
      expect(verify(join(ls))).toMatchObject({ ok: false, seq: 7n });
    });

    it('a sealed record and everything after it removed', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      ls.splice(recordLine(4) - 1, 4);
      expect(verify(join(ls))).toMatchObject({ ok: false, seq: 4n, reason: 'a sealed record is missing' });
    });

    it('a seal removed is counted against the end line', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      ls.splice(ls.length - 2, 1);
      const v = verify(join(ls));
      expect(v).toMatchObject({ ok: false, seq: null });
      expect(v.ok ? '' : v.reason).toMatch(/the end line counts 2 seals, the file holds 1/);
    });
  });

  describe('seals and keys', () => {
    it('a forged seal signature is refused', async () => {
      const { file } = await exportOf();
      const ls = lines(file.body);
      const n = ls.length - 1; // the last seal line
      const v = verify(
        editLine(file.body, n, (o) => {
          const sig = Buffer.from(o.signature as string, 'base64url');
          sig[0] = sig[0]! ^ 1;
          o.signature = sig.toString('base64url');
        }),
      );
      expect(v).toMatchObject({ ok: false, seq: 4n, line: n, reason: 'the seal signature does not verify' });
    });

    it('a seal moved to point at another record is refused', async () => {
      const { file } = await exportOf();
      const n = lines(file.body).length - 1;
      expect(verify(editLine(file.body, n, (o) => (o.seq = '5')))).toMatchObject({
        ok: false,
        reason: 'the seal signature does not verify',
      });
    });

    it('a seal signed with the wrong key is refused, even though the file lists that key', async () => {
      const { records } = trail(6, []);
      const forgedSeal = signAuditSeal(
        { tenantId: T, seq: 3n, hash: records[2]!.hash, sealedAt: new Date() },
        other.privateKey,
      );
      const file = await buildFrom(records, [forgedSeal], {
        own: records.at(-1)!,
        exportedBy: { userId: EXPORTER },
        publicKeys: keys(key, other), // the forger lists their own key in the file
      });
      const v = verify(file.body, keys(key));
      expect(v).toMatchObject({ ok: false, seq: 3n });
      if (v.ok) throw new Error('unreachable');
      expect(v.reason).toContain(`sealed by ${other.id}, a key you did not pass as trusted`);
      expect(v.reason).toContain('The file lists it');
    });

    it('verified with the wrong key altogether, every seal is untrusted', async () => {
      const { file } = await exportOf();
      expect(verify(file.body, keys(other))).toMatchObject({ ok: false, seq: 2n });
    });

    it('a key present only inside the file is not trusted: with no key passed, seals are not checked', async () => {
      const { file } = await exportOf();
      const v = verify(file.body, new Map());
      expect(v).toMatchObject({ ok: true, sealsChecked: false, sealedThrough: null });
      if (!v.ok) throw new Error('unreachable');
      expect(v.warnings).toContain(`the file lists key ${key.id}, which you did not pass; it is not trusted`);
    });

    it('a listed key whose id does not match its public key is reported', async () => {
      const { file } = await exportOf();
      const v = verify(
        editLine(file.body, 1, (o) => {
          (o.keys as { publicKey: string }[])[0]!.publicKey = b64(other.publicKey);
        }),
      );
      expect(v.warnings.join('\n')).toContain(`whose fingerprint is ${other.id}`);
    });
  });

  describe('a file that cannot be judged', () => {
    it('truncated mid-line, at a line boundary, or to nothing', async () => {
      const { file } = await exportOf();
      expect(() => parseAuditExport(file.body.slice(0, file.body.length - 40))).toThrow(
        AuditExportFormatError,
      );
      const ls = lines(file.body);
      expect(() => parseAuditExport(join(ls.slice(0, 5)))).toThrow(/cut short/);
      expect(() => parseAuditExport(join(ls.slice(0, 1)))).toThrow(/cut short/);
      expect(() => parseAuditExport('')).toThrow(/empty/);
    });

    it('not an export, or a version this verifier does not read', async () => {
      const { file } = await exportOf();
      expect(() => parseAuditExport('{"hello":1}\n')).toThrow(/not an ark-prudent\/audit-export/);
      expect(() => parseAuditExport(editLine(file.body, 1, (o) => (o.version = 2)))).toThrow(/version 2/);
    });
  });
});

describe('the audit:verify-export command', () => {
  const run = async (args: string[], text?: string) => {
    const file = text === undefined ? (await exportOf()).file : { body: text };
    const out: string[] = [];
    const err: string[] = [];
    const code = runAuditVerifyExport(['export.jsonl', ...args], {
      out: (s) => out.push(s),
      err: (s) => err.push(s),
      readFile: () => file.body,
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  const PK = () => ['--public-key', b64(key.publicKey)];
  /** Drop seal lines by their seq, and keep the end line's count in step, as a careful forger would. */
  const dropSeals = (text: string, seqs: string[]) => {
    const kept = lines(text).filter((l) => {
      const o = JSON.parse(l) as { type: string; seq?: string };
      return !(o.type === 'seal' && seqs.includes(o.seq!));
    });
    const end = JSON.parse(kept.at(-1)!) as { seals: number };
    end.seals -= seqs.length;
    kept[kept.length - 1] = JSON.stringify(end);
    return join(kept);
  };

  it('exits 0 for an export sealed up to its own record', async () => {
    const { file } = await exportOf(6, [3, 6]);
    const r = await run(PK(), file.body);
    expect(r.code).toBe(EXIT.verified);
    expect(r.out).toContain('Chain intact through seq 7');
    expect(r.out).toMatch(/Sealed through seq 6 at 2026-12-26T10:06:00.000Z/);
    expect(r.out).toContain('compare that last seal');
    expect(r.out).toMatch(/VERIFIED$/);
  });

  it('exits 2, not fully verified, with records after the last seal, unless the auditor accepts them', async () => {
    const r = await run(PK()); // sealed through 4 of 6, then the export itself
    expect(r.code).toBe(EXIT.unchecked);
    expect(r.out).toContain('NOT FULLY VERIFIED: sealed through seq 4; 2 record(s) after it (seq 5 to 6');
    expect(r.out).not.toMatch(/^VERIFIED$/m);
    expect((await run([...PK(), '--max-unsealed', '1'])).code).toBe(EXIT.unchecked);
    const accepted = await run([...PK(), '--max-unsealed=2']);
    expect(accepted.code).toBe(EXIT.verified);
    expect(accepted.out).toContain('2 record(s) after the last seal accepted unsealed');
    expect((await run([...PK(), '--max-unsealed', 'many'])).code).toBe(EXIT.unchecked);
  });

  it('every seal removed (and the end line fixed up) is never VERIFIED (F2)', async () => {
    const { file } = await exportOf(6, [3, 6]);
    const r = await run([...PK(), '--max-unsealed', '100'], dropSeals(file.body, ['3', '6']));
    expect(r.code).toBe(EXIT.unchecked);
    expect(r.out).toContain('NOT FULLY VERIFIED: no seals');
  });

  it('the later seals removed is reported as not fully verified, never VERIFIED (F2)', async () => {
    const { file } = await exportOf(6, [3, 6]);
    const r = await run(PK(), dropSeals(file.body, ['6']));
    expect(r.code).toBe(EXIT.unchecked);
    expect(r.out).toContain('NOT FULLY VERIFIED: sealed through seq 3; 3 record(s) after it');
  });

  it('exits 1 naming the first broken seq', async () => {
    const { file } = await exportOf();
    const r = await run(
      ['--public-key', b64(key.publicKey)],
      editLine(file.body, recordLine(3), (o) => ((o.payload as Record<string, unknown>).amount = '1')),
    );
    expect(r.code).toBe(EXIT.broken);
    expect(r.out).toBe(`BROKEN at seq 3, line ${recordLine(3)}: hash does not match content`);
  });

  it('exits 2, unverified, when no key is passed: the file’s own keys are not trusted', async () => {
    const r = await run([]);
    expect(r.code).toBe(EXIT.unchecked);
    expect(r.out).toContain('Chain intact through seq 7');
    expect(r.out).toContain('NOT VERIFIED: no --public-key given');
    expect(r.err).toContain('which you did not pass; it is not trusted');
  });

  it('exits 1 when the key passed is not the one that signed', async () => {
    const r = await run([`--public-key=${b64(other.publicKey)}`]);
    expect(r.code).toBe(EXIT.broken);
    expect(r.out).toContain('a key you did not pass as trusted');
  });

  it('exits 2 for a truncated file, an unreadable one, a bad key or bad usage', async () => {
    const { file } = await exportOf();
    const truncated = await run(['--public-key', b64(key.publicKey)], file.body.slice(0, 200));
    expect(truncated.code).toBe(EXIT.unchecked);
    expect(truncated.err).toContain('NOT CHECKED');
    expect((await run(['--public-key', 'not-a-key'])).code).toBe(EXIT.unchecked);
    expect((await run(['--public-key'])).code).toBe(EXIT.unchecked);
    expect((await run(['--bogus'])).code).toBe(EXIT.unchecked);
    const unreadable = runAuditVerifyExport(['missing.jsonl'], {
      out: () => undefined,
      err: () => undefined,
      readFile: () => {
        throw new Error('ENOENT');
      },
    });
    expect(unreadable).toBe(EXIT.unchecked);
  });
});
