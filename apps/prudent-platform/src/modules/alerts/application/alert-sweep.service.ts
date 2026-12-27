import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { withSpan } from '@ark-prudent/telemetry';
import { todayUtc } from '../../../application/clock';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../config/config';
import { MembershipService } from '../../organizations/application/membership.service';
import { EvaluateAlertRulesCommand } from './use-cases/commands/evaluate-alert-rules/evaluate-alert-rules.command';
import { EvaluateAlertRulesHandler } from './use-cases/commands/evaluate-alert-rules/evaluate-alert-rules.handler';

/**
 * Runs the scheduled alert rules for every tenant on an interval (ADR-032). In the API process, not
 * the worker: the worker's database role may not write alerts or the audit trail, and widening it
 * for this was rejected. Runs never overlap; one tenant failing does not stop the others, and the
 * next run retries it. Every API instance runs it; the per-transaction lock and the one-unresolved
 * index make a second instance's run a no-op rather than a duplicate.
 */
/** Tenants evaluated at once. Well under the connection pool, which requests share. */
const SWEEP_LANES = 4;

@Injectable()
export class AlertSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly log = new Logger(AlertSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopping = false;

  constructor(
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly membership: MembershipService,
    private readonly evaluate: EvaluateAlertRulesHandler,
  ) {}

  onApplicationBootstrap(): void {
    const seconds = this.config.ALERT_SWEEP_INTERVAL_SECONDS;
    if (seconds === 0) return;
    this.timer = setInterval(() => void this.sweep(), seconds * 1000);
    this.timer.unref();
  }

  /**
   * BEFORE shutdown, not on it: the database client disconnects in an onApplicationShutdown hook,
   * and a pass still running must finish on a connected client (review fix).
   *
   * A pass stops taking tenants once shutdown begins; the ones in flight finish, the rest wait for
   * the next instance's pass. Waiting for a whole pass made shutdown scale with the tenant count:
   * past the grace period the process was force-exited mid-pass (found in S1/session-18, at 2,035
   * tenants, as an intermittent exit code 1).
   */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** One pass over every tenant. A pass still running when the next is due is not doubled. */
  sweep(): Promise<void> {
    if (this.running) return this.running;
    if (this.stopping) return Promise.resolve();
    this.running = this.pass().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pass(): Promise<void> {
    let tenants: string[];
    try {
      tenants = await this.membership.tenantIds();
    } catch (e) {
      this.log.error(`alert rules: could not list tenants: ${(e as Error).message}`);
      return;
    }
    const today = todayUtc();
    const started = Date.now();
    const totals = { raised: 0, observed: 0, cleared: 0, skipped: 0, failed: 0 };
    // A few tenants at a time: each is its own transaction, and the pool is shared with requests.
    const queue = [...tenants];
    const lane = async () => {
      for (let tenantId = queue.shift(); tenantId && !this.stopping; tenantId = queue.shift()) {
        try {
          // A trace per tenant, not per pass: a pass over thousands of tenants is not one unit of work.
          const r = await withSpan(
            'alerts.sweep.tenant',
            {},
            () => this.evaluate.execute(new EvaluateAlertRulesCommand(tenantId, today)),
            { root: true },
          );
          totals.raised += r.raised;
          totals.observed += r.observed;
          totals.cleared += r.cleared;
          totals.skipped += r.skipped;
          totals.failed += r.failed;
        } catch (e) {
          totals.failed++;
          this.log.error(`alert rules: tenant ${tenantId} failed: ${(e as Error).message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: SWEEP_LANES }, lane));
    this.log.log(
      `alert rules: ${tenants.length} tenants in ${Date.now() - started} ms; raised ${totals.raised}, ` +
        `observed ${totals.observed}, cleared ${totals.cleared}, skipped ${totals.skipped}, failed ${totals.failed}`,
    );
  }
}
