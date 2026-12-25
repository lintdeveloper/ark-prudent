import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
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
   */
  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** One pass over every tenant. A pass still running when the next is due is not doubled. */
  sweep(): Promise<void> {
    if (this.running) return this.running;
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
      for (let tenantId = queue.shift(); tenantId; tenantId = queue.shift()) {
        try {
          const r = await this.evaluate.execute(new EvaluateAlertRulesCommand(tenantId, today));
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
