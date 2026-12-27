import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import type { KeyObject } from 'node:crypto';
import {
  type AuditSeal,
  type DatabaseClient,
  auditHeadsToSeal,
  parseAuditSealPrivateKey,
  recordAuditSeal,
  signAuditSeal,
} from '@ark-prudent/database';
import { appMetrics, withSpan } from '@ark-prudent/telemetry';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config';
import { DATABASE } from '../database';

/** Heads sealed per call; a run continues until a call comes back short or the cap. */
export const SEAL_BATCH = 100;
export const SEAL_MAX_BATCHES_PER_RUN = 20;

/**
 * One sealing run: sign every head that is ahead of its tenant's last seal, and store the seals.
 * Each stored seal is reported through `onSealed` AS IT IS STORED, so a run that fails later still
 * leaves an outside record of the seals it made. A head that cannot be sealed is reported through
 * `onError` and skipped, so one bad tenant does not stop sealing for the rest; a batch in which
 * nothing could be stored ends the run, since the next call would return the same heads.
 * Returns how many seals were stored. Pure of Nest, so it is tested with plain functions.
 */
export async function sealAuditHeads(deps: {
  heads: (limit: number) => Promise<{ tenantId: string; seq: bigint; hash: string }[]>;
  store: (seal: AuditSeal) => Promise<boolean>;
  key: KeyObject;
  onSealed?: (seal: AuditSeal) => void;
  onError?: (head: { tenantId: string; seq: bigint }, error: unknown) => void;
  now?: () => Date;
  batch?: number;
  maxBatches?: number;
}): Promise<number> {
  const batch = deps.batch ?? SEAL_BATCH;
  let total = 0;
  for (let i = 0; i < (deps.maxBatches ?? SEAL_MAX_BATCHES_PER_RUN); i++) {
    const heads = await deps.heads(batch);
    let stored = 0;
    for (const head of heads) {
      try {
        const seal = signAuditSeal({ ...head, sealedAt: (deps.now ?? (() => new Date()))() }, deps.key);
        if (await deps.store(seal)) {
          stored++;
          deps.onSealed?.(seal);
        }
      } catch (error) {
        deps.onError?.({ tenantId: head.tenantId, seq: head.seq }, error);
      }
    }
    total += stored;
    if (heads.length < batch || stored === 0) break;
  }
  return total;
}

/**
 * Seals the audit trail on an interval (ARK-40, ADR-039). Each stored seal is also LOGGED, with its
 * signature: the log is a second copy outside the database, so deleting seals there (which takes
 * the table owner and disabling a trigger) cannot also delete the evidence they existed.
 */
@Injectable()
export class AuditSealer implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly key?: KeyObject;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(DATABASE) private readonly db: DatabaseClient,
    private readonly log: PinoLogger,
  ) {
    this.log.setContext('AuditSealer');
    if (config.AUDIT_SEAL_PRIVATE_KEY) this.key = parseAuditSealPrivateKey(config.AUDIT_SEAL_PRIVATE_KEY);
  }

  onApplicationBootstrap(): void {
    if (!this.key || this.config.AUDIT_SEAL_INTERVAL_MS === 0) {
      this.log.warn('audit sealing is off: no AUDIT_SEAL_PRIVATE_KEY, or AUDIT_SEAL_INTERVAL_MS=0');
      return;
    }
    this.tick();
    this.timer = setInterval(() => this.tick(), this.config.AUDIT_SEAL_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Never overlaps itself; a failed run is logged and retried at the next interval. */
  private tick(): void {
    if (this.running || !this.key) return;
    const key = this.key;
    this.running = withSpan(
      'audit.seal.run',
      {},
      async (span) => {
        const sealed = await sealAuditHeads({
          heads: (limit) => auditHeadsToSeal(this.db, limit),
          store: (seal) => recordAuditSeal(this.db, seal),
          key,
          onSealed: (s) => this.sealed(s),
          onError: (head, error) =>
            this.log.error(
              {
                tenantId: head.tenantId,
                seq: head.seq.toString(),
                err: error instanceof Error ? error.message : String(error),
              },
              'audit head could not be sealed',
            ),
        });
        span.setAttribute('ark.seals', sealed);
      },
      { root: true },
    )
      .catch((error: unknown) =>
        this.log.error(
          { err: error instanceof Error ? error.message : String(error) },
          'audit sealing failed',
        ),
      )
      .finally(() => {
        this.running = undefined;
      });
  }

  /** Counted and logged as each seal is stored (see sealAuditHeads). */
  private sealed(s: AuditSeal): void {
    appMetrics.auditSealWritten();
    this.log.info(
      {
        tenantId: s.tenantId,
        seq: s.seq.toString(),
        hash: s.hash,
        sealedAt: s.sealedAt.toISOString(),
        keyId: s.keyId,
        signature: s.signature,
      },
      'audit trail sealed',
    );
  }
}
