import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { type Auth, BETTER_AUTH } from './better-auth';
import { type CallerInfo, callerHeaders } from '../application/session-issuer.service';

/** At most this many reset requests are processed at once; the rest wait their turn. */
export const RESET_WORKERS = 2;
/** At most this many wait. Past it a request is dropped and logged, never queued without bound. */
export const RESET_QUEUE_LIMIT = 500;
const SHUTDOWN_WAIT_MS = 5_000;

/**
 * Runs password-reset requests AFTER the caller has been answered (S1/session-21, Workstream D).
 *
 * Better Auth's own handling differs by whether the email has an account: a known one generates and
 * stores a token, an unknown one does a dummy lookup. Awaited, that difference is in the response
 * time. Here every request, known or unknown, eligible or not, follows one path whose only awaited
 * work is the caller's rate-limit counters (identical for every email), so the response carries no
 * trace of what the lookup found. The lookup, the eligibility check, the token and the email all
 * happen in this queue.
 *
 * Bounded on purpose: RESET_WORKERS concurrent jobs and RESET_QUEUE_LIMIT waiting, so a flood of
 * requests (already capped per IP before it gets here) can neither exhaust the auth pool nor grow
 * memory. Requests dropped at the bound are logged; the person can ask again.
 */
@Injectable()
export class PasswordResetDispatcher implements OnApplicationShutdown {
  private readonly logger = new Logger(PasswordResetDispatcher.name);
  private readonly queue: (() => Promise<void>)[] = [];
  private active = 0;
  private idleWaiters: (() => void)[] = [];

  constructor(@Inject(BETTER_AUTH) private readonly auth: Auth) {}

  /** Queue a reset for `email`. Returns false when the queue is full and the request was dropped. */
  submit(email: string, caller: CallerInfo): boolean {
    if (this.queue.length >= RESET_QUEUE_LIMIT) {
      this.logger.warn({ queued: this.queue.length }, 'password reset dropped: queue full');
      return false;
    }
    this.queue.push(() => this.process(email, caller));
    this.pump();
    return true;
  }

  /** Resolves when nothing is queued or running (tests and shutdown). */
  idle(): Promise<void> {
    if (this.active === 0 && this.queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  async onApplicationShutdown(): Promise<void> {
    const bound = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), SHUTDOWN_WAIT_MS).unref());
    if ((await Promise.race([this.idle().then(() => 'idle' as const), bound])) === 'timeout')
      this.logger.warn({ queued: this.queue.length }, 'password resets still pending at shutdown; abandoned');
  }

  private async process(email: string, caller: CallerInfo): Promise<void> {
    await this.auth.api.requestPasswordReset({ body: { email }, headers: callerHeaders(caller) });
  }

  private pump(): void {
    while (this.active < RESET_WORKERS && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.active += 1;
      job()
        .catch((error: unknown) =>
          this.logger.error(
            { err: error instanceof Error ? error.message : String(error) },
            'password reset failed',
          ),
        )
        .finally(() => {
          this.active -= 1;
          this.pump();
          if (this.active === 0 && this.queue.length === 0) {
            const waiters = this.idleWaiters;
            this.idleWaiters = [];
            for (const w of waiters) w();
          }
        });
    }
  }
}
