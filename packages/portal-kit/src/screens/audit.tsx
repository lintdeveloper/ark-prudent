import { Button, Card, EmptyState, PageHeading, StatusText, Table, Td, TextField, Th } from '@ark-prudent/ui';
import { can } from '../auth/permissions.js';
import type { AuditSealingView, AuditVerificationView } from '../data/types.js';
import { requireMember } from '../server/member.js';
import { one, type SearchParams } from '../views/format.js';
import { TextLink } from '../views/primitives.js';

/** An entry's time to the second, in UTC as recorded, so two entries in one minute still read apart. */
export const atText = (at: string) => `${at.slice(0, 10)} ${at.slice(11, 19)} UTC`;

/** How many entries the re-walk checked, in a sentence that reads right for one entry too. */
export const chainText = (length: number) =>
  `${length.toLocaleString('en-NG')} ${length === 1 ? 'entry' : 'entries'} re-hashed, each linked to the one before.`;

/**
 * Whether this view re-walks the chain. Verification reads and re-hashes the tenant's WHOLE trail
 * (GET /v1/audit/verify), so it runs on the landing view and when asked for, never on every page or
 * filter: paging through N pages would otherwise re-hash the trail N times.
 */
export const verifies = (q: { type?: string; after?: string; verify?: string }) =>
  q.verify === '1' || (!q.type && !q.after);

const SEQ = /^[0-9]{1,18}$/;
const TYPE = /^[a-z0-9_.-]{1,120}$/i;

function Verification({ v }: { v: AuditVerificationView }) {
  return v.intact ? (
    <div className="flex flex-wrap items-center gap-3">
      <StatusText tone="success">Chain intact</StatusText>
      <span className="text-body-sm-normal text-surface-subtle">{chainText(v.length)}</span>
      {v.sealing.configured ? null : <StatusText tone="warning">Seals unchecked</StatusText>}
      <span className="basis-full text-body-sm-normal text-surface-subtle">{sealingText(v.sealing)}</span>
    </div>
  ) : (
    <div className="flex flex-col gap-1">
      <StatusText tone="negative">Chain broken</StatusText>
      <span className="text-body-sm-normal text-surface-subtle">
        First broken link at entry {v.brokenAt}: {v.reason}
      </span>
    </div>
  );
}

/**
 * How far signed seals vouch for the trail (ADR-039), in a sentence. A seal is the chain head signed
 * with a key the database never holds, so a sealed entry cannot be rewritten unnoticed even by
 * someone able to recompute the chain.
 */
export function sealingText(s: AuditSealingView): string {
  if (!s.configured) return 'Seals are not checked: this API has no seal public key configured.';
  if (s.sealedThrough === null) return 'Not sealed yet. The worker seals new entries every few minutes.';
  const newer =
    s.unsealed === 0
      ? 'every entry is sealed'
      : `${s.unsealed.toLocaleString('en-NG')} newer ${s.unsealed === 1 ? 'entry awaits' : 'entries await'} the next seal`;
  return `Sealed through entry ${s.sealedThrough} at ${atText(s.sealedAt ?? '')}; ${newer}.`;
}

/**
 * The export (ADR-042): the whole trail and its seals as one file an auditor checks on their own
 * machine. A form POST, because the export is itself recorded in the trail.
 */
function AuditExport() {
  return (
    <div className="flex flex-col gap-3 text-body-sm-normal text-surface-subtle">
      <p>
        Every entry and every seal as one JSON Lines file, so an auditor can check the trail without trusting
        this system. Downloading it adds an <code className="text-label-sm-medium">audit.exported</code> entry
        naming you, which is the last entry in the file.
      </p>
      <p>
        To verify it, run{' '}
        <code className="text-label-sm-medium">
          pnpm audit:verify-export &lt;file&gt; --public-key &lt;Prudent&apos;s seal public key&gt;
        </code>{' '}
        from this repository. It needs no database and no network: it re-hashes every entry, checks every
        seal&apos;s signature, and names the first broken entry if there is one. Give the auditor the public
        key separately, never inside the file: the verifier trusts only keys passed to it.
      </p>
      <p>
        Seals vouch only for entries up to the last seal, so download a few minutes after the last change,
        once the worker has sealed it; otherwise the verifier reports the export as not fully verified. Send
        the auditor the last seal separately too: comparing it is how removed seals are caught.
      </p>
      <form method="post" action="/audit/export">
        <Button type="submit" variant="secondary" size="sm">
          Download export
        </Button>
      </form>
    </div>
  );
}

/**
 * The tenant's audit trail, oldest first, a page at a time by sequence number, and a re-walk of its
 * hash chain (ADR-010, ADR-032). Only a Prudent administrator reads it; the API refuses anyone else.
 */
export async function AuditScreen({ searchParams }: { searchParams: SearchParams }) {
  const q = await searchParams;
  const { data, viewer } = await requireMember('admin');
  if (!can(viewer, 'readAudit'))
    return (
      <>
        <PageHeading title="Audit trail" />
        <Card>
          <EmptyState
            title="Your role cannot read the audit trail"
            description="A Prudent administrator reads and verifies it."
          />
        </Card>
      </>
    );
  const askedType = one(q.type)?.trim();
  const type = askedType && TYPE.test(askedType) ? askedType : undefined;
  const askedCursor = one(q.after);
  const cursor = askedCursor && SEQ.test(askedCursor) ? askedCursor : undefined;
  const [page, verification] = await Promise.all([
    data.audit({ ...(type ? { type } : {}), ...(cursor ? { cursor } : {}) }),
    verifies({ type: askedType, after: askedCursor, verify: one(q.verify) }) ? data.verifyAudit() : undefined,
  ]);
  const link = (after: string | undefined) => {
    const p = new URLSearchParams();
    if (type) p.set('type', type);
    if (after) p.set('after', after);
    const qs = p.toString();
    return qs ? `/audit?${qs}` : '/audit';
  };
  return (
    <>
      <PageHeading
        title="Audit trail"
        description="Every recorded change, oldest first. Each entry is hashed with the one before it, so an edit anywhere breaks the chain."
      />
      <div className="flex flex-col gap-6">
        <Card title="Verification">
          {verification ? (
            <Verification v={verification} />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-body-sm-normal text-surface-subtle">
                Verification re-hashes the whole trail, so it runs on the first page or when asked.
              </span>
              <TextLink href="/audit?verify=1">Verify the chain</TextLink>
            </div>
          )}
        </Card>
        <Card title="Export for an auditor">
          <AuditExport />
        </Card>
        <Card
          title="Entries"
          count={page.items.length}
          padded={false}
          actions={
            <form method="get" action="/audit" className="flex items-end gap-2">
              <TextField
                label="Type"
                name="type"
                defaultValue={type ?? ''}
                placeholder="transaction.closed"
              />
              <Button type="submit" variant="secondary" size="sm">
                Filter
              </Button>
            </form>
          }
        >
          {page.items.length === 0 ? (
            <EmptyState title={cursor ? 'No more entries' : 'No entries'} />
          ) : (
            <Table caption="Audit entries">
              <thead>
                <tr>
                  <Th>#</Th>
                  <Th>When</Th>
                  <Th>Type</Th>
                  <Th>Recorded</Th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((e) => (
                  <tr key={e.id}>
                    <Td className="tabular-nums">{e.seq}</Td>
                    <Td className="whitespace-nowrap">{atText(e.at)}</Td>
                    <Td>
                      <code className="text-label-sm-medium">{e.type}</code>
                    </Td>
                    <Td>
                      <details>
                        <summary className="cursor-pointer text-body-sm-normal text-surface-subtle">
                          {e.fields.length} {e.fields.length === 1 ? 'field' : 'fields'}
                        </summary>
                        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-body-sm-normal">
                          {e.fields.map((f) => (
                            <div key={f.key} className="contents">
                              <dt className="text-surface-subtle">{f.key}</dt>
                              <dd className="break-all">{f.value}</dd>
                            </div>
                          ))}
                          <dt className="text-surface-subtle">hash</dt>
                          <dd className="break-all font-mono text-label-xs-normal">{e.hash}</dd>
                        </dl>
                      </details>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <div className="flex justify-between gap-3 px-5 py-3.5">
            {cursor ? <TextLink href={link(undefined)}>Back to the start</TextLink> : <span />}
            {page.nextCursor ? <TextLink href={link(page.nextCursor)}>Next entries</TextLink> : null}
          </div>
        </Card>
      </div>
    </>
  );
}
