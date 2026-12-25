import { describe, expect, it, vi } from 'vitest';
import type { PlatformConfig } from '../../../config/config';
import type { MembershipService } from '../../organizations/application/membership.service';
import { AlertSweepService } from './alert-sweep.service';
import type { EvaluateAlertRulesHandler } from './use-cases/commands/evaluate-alert-rules/evaluate-alert-rules.handler';

const result = { raised: 0, observed: 0, cleared: 0, skipped: 0, failed: 0 };

/** A sweep over `n` tenants whose evaluations each wait until released. */
function sweepOver(n: number) {
  const releases: Array<() => void> = [];
  const evaluated: string[] = [];
  const evaluate = {
    execute: vi.fn(
      (cmd: { tenantId: string }) =>
        new Promise((resolve) => {
          evaluated.push(cmd.tenantId);
          releases.push(() => resolve(result));
        }),
    ),
  } as unknown as EvaluateAlertRulesHandler;
  const membership = {
    tenantIds: vi.fn().mockResolvedValue(Array.from({ length: n }, (_, i) => `t${i}`)),
  } as unknown as MembershipService;
  const service = new AlertSweepService(
    { ALERT_SWEEP_INTERVAL_SECONDS: 0 } as PlatformConfig,
    membership,
    evaluate,
  );
  const releaseAll = () => releases.splice(0).forEach((r) => r());
  return { service, evaluated, releaseAll };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('AlertSweepService shutdown', () => {
  it('finishes the tenants in flight and takes no more once shutdown begins', async () => {
    const { service, evaluated, releaseAll } = sweepOver(20);
    const pass = service.sweep();
    await tick();
    expect(evaluated).toHaveLength(4); // one per lane
    const shutdown = service.beforeApplicationShutdown();
    releaseAll();
    await tick();
    releaseAll();
    await Promise.all([pass, shutdown]);
    expect(evaluated).toHaveLength(4);
  });

  it('does not start a pass after shutdown has begun', async () => {
    const { service, evaluated } = sweepOver(3);
    await service.beforeApplicationShutdown();
    await service.sweep();
    expect(evaluated).toHaveLength(0);
  });

  it('walks every tenant when not interrupted', async () => {
    const { service, evaluated, releaseAll } = sweepOver(10);
    const pass = service.sweep();
    for (let i = 0; i < 5; i++) {
      await tick();
      releaseAll();
    }
    await pass;
    expect(evaluated).toHaveLength(10);
  });
});
