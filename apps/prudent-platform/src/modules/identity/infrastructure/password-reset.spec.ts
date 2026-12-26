import { describe, expect, it, vi } from 'vitest';
import type { PlatformConfig } from '../../../config/config';
import { RequestPasswordResetHandler } from '../application/use-cases/commands/request-password-reset/request-password-reset.handler';
import { RequestPasswordResetCommand } from '../application/use-cases/commands/request-password-reset/request-password-reset.command';
import { AuthAccessPolicy } from './auth-access-policy';
import type { Auth } from './better-auth';
import { PasswordResetDispatcher, RESET_QUEUE_LIMIT, RESET_WORKERS } from './password-reset-dispatcher';
import { RESET_LINK_TTL_SECONDS } from './password-reset-mailer';
import {
  RATE_LIMITS,
  RATE_LIMIT_RETENTION_SECONDS,
  type RateLimiterService,
  emailKey,
} from './rate-limiter.service';

const caller = { ip: '203.0.113.7' };
const config = { AUTH_RATE_LIMIT_PER_IP: 30 } as PlatformConfig;
const LOGIN = '0190f0b4-8a1d-7c3e-9f00-000000000001';

/** A Better Auth whose requestPasswordReset never finishes, or finishes when told to. */
function fakeAuth() {
  const releases: (() => void)[] = [];
  const requestPasswordReset = vi.fn(() => new Promise<void>((resolve) => releases.push(resolve)));
  return { auth: { api: { requestPasswordReset } } as unknown as Auth, requestPasswordReset, releases };
}

describe('rate limit windows (S1/session-21)', () => {
  it('are all shorter than the retention the sweep deletes at, so a live count is never swept', () => {
    for (const [name, rule] of Object.entries(RATE_LIMITS))
      expect(rule.windowSeconds, name).toBeLessThan(RATE_LIMIT_RETENTION_SECONDS);
  });

  it('cap reset links over exactly one link lifetime, so a withheld link means valid ones are held', () => {
    expect(RATE_LIMITS.resetLinksPerAccount.windowSeconds).toBe(RESET_LINK_TTL_SECONDS);
  });
});

describe('RequestPasswordResetHandler', () => {
  it('answers without waiting for the account lookup, token or email (one path for every email)', async () => {
    const { auth, requestPasswordReset } = fakeAuth();
    const limiter = { hit: vi.fn().mockResolvedValue(undefined) } as unknown as RateLimiterService;
    const handler = new RequestPasswordResetHandler(config, limiter, new PasswordResetDispatcher(auth));
    // requestPasswordReset never resolves: if the handler awaited it, this would time out.
    await handler.execute(new RequestPasswordResetCommand('someone@x.test', caller));
    expect(requestPasswordReset).toHaveBeenCalledTimes(1);
  });

  it('limits per IP and per email FROM THIS CALLER, never per email alone', async () => {
    const { auth } = fakeAuth();
    const hit = vi.fn<(key: string, rule: unknown) => Promise<void>>().mockResolvedValue(undefined);
    const handler = new RequestPasswordResetHandler(
      config,
      { hit } as unknown as RateLimiterService,
      new PasswordResetDispatcher(auth),
    );
    await handler.execute(new RequestPasswordResetCommand('Owner@x.test', caller));
    expect(hit.mock.calls.map(([key]) => key)).toEqual([
      `reset:ip:${caller.ip}`,
      `reset:email-caller:${emailKey('owner@x.test')}:${caller.ip}`,
    ]);
    expect(hit.mock.calls[1]![1]).toBe(RATE_LIMITS.resetPerEmailPerCaller);
  });

  it('counts an IPv6 caller against its /48 too, so one site cannot hold 65,536 allowances', async () => {
    const { auth } = fakeAuth();
    const hit = vi.fn<(key: string, rule: unknown) => Promise<void>>().mockResolvedValue(undefined);
    const handler = new RequestPasswordResetHandler(
      config,
      { hit } as unknown as RateLimiterService,
      new PasswordResetDispatcher(auth),
    );
    for (const ip of ['2001:db8:a:1::/64', '2001:db8:a:ffff::/64'])
      await handler.execute(new RequestPasswordResetCommand('x@x.test', { ...caller, ip }));
    const siteHits = hit.mock.calls.filter(([key]) => key.startsWith('reset:site:'));
    expect(siteHits.map(([key]) => key)).toEqual([
      'reset:site:2001:db8:a::/48',
      'reset:site:2001:db8:a::/48',
    ]);
    expect(siteHits[0]![1]).toBe(RATE_LIMITS.resetPerSite);
  });

  it('queues nothing when a limit refuses the caller', async () => {
    const { auth, requestPasswordReset } = fakeAuth();
    const limiter = { hit: vi.fn().mockRejectedValue(new Error('429')) } as unknown as RateLimiterService;
    const handler = new RequestPasswordResetHandler(config, limiter, new PasswordResetDispatcher(auth));
    await expect(handler.execute(new RequestPasswordResetCommand('a@x.test', caller))).rejects.toThrow('429');
    expect(requestPasswordReset).not.toHaveBeenCalled();
  });
});

describe('PasswordResetDispatcher', () => {
  it(`runs at most ${RESET_WORKERS} at once and drops past ${RESET_QUEUE_LIMIT} waiting`, async () => {
    let running = 0;
    let highWater = 0;
    const releases: (() => void)[] = [];
    const requestPasswordReset = vi.fn(() => {
      running += 1;
      highWater = Math.max(highWater, running);
      return new Promise<void>((resolve) =>
        releases.push(() => {
          running -= 1;
          resolve();
        }),
      );
    });
    const dispatcher = new PasswordResetDispatcher({ api: { requestPasswordReset } } as unknown as Auth);
    const accepted = Array.from({ length: RESET_WORKERS + RESET_QUEUE_LIMIT + 5 }, (_, i) =>
      dispatcher.submit(`p${i}@x.test`, caller),
    );
    expect(accepted.filter(Boolean)).toHaveLength(RESET_WORKERS + RESET_QUEUE_LIMIT);
    expect(accepted.slice(-5)).toEqual([false, false, false, false, false]);
    while (releases.length > 0) {
      releases.shift()!();
      await new Promise((r) => setImmediate(r));
    }
    await dispatcher.idle();
    expect(requestPasswordReset).toHaveBeenCalledTimes(RESET_WORKERS + RESET_QUEUE_LIMIT);
    expect(highWater).toBe(RESET_WORKERS);
  });

  it('keeps going after a request fails', async () => {
    const requestPasswordReset = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue({});
    const dispatcher = new PasswordResetDispatcher({ api: { requestPasswordReset } } as unknown as Auth);
    dispatcher.submit('a@x.test', caller);
    dispatcher.submit('b@x.test', caller);
    await dispatcher.idle();
    expect(requestPasswordReset).toHaveBeenCalledTimes(2);
  });
});

describe('AuthAccessPolicy', () => {
  const policy = (eligible: boolean, hits = 1) => {
    const query = vi.fn().mockResolvedValue({ rows: [{ ok: eligible }] });
    const record = vi.fn().mockResolvedValue({ hits, retry_after: 60 });
    return {
      query,
      record,
      policy: new AuthAccessPolicy({ query } as never, { record } as unknown as RateLimiterService),
    };
  };

  it('refuses a session or a link to an ineligible login, and counts nothing for it', async () => {
    const p = policy(false);
    expect(await p.policy.mayHoldSession(LOGIN)).toBe(false);
    expect(await p.policy.mayIssueResetLink(LOGIN)).toBe(false);
    expect(p.record).not.toHaveBeenCalled();
  });

  it('never queries with something that is not a login id', async () => {
    const p = policy(true);
    for (const bad of [undefined, null, 42, 'x', `${LOGIN}' OR true --`])
      expect(await p.policy.mayHoldSession(bad)).toBe(false);
    expect(p.query).not.toHaveBeenCalled();
  });

  it('issues links to an eligible login up to the per-account cap, then withholds them', async () => {
    const { limit } = RATE_LIMITS.resetLinksPerAccount;
    expect(await policy(true, limit).policy.mayIssueResetLink(LOGIN)).toBe(true);
    const over = policy(true, limit + 1);
    expect(await over.policy.mayIssueResetLink(LOGIN)).toBe(false);
    expect(over.record).toHaveBeenCalledWith(
      `reset:account:${LOGIN}`,
      RATE_LIMITS.resetLinksPerAccount.windowSeconds,
    );
  });
});
