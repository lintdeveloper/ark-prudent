import { EnvValidationError } from '@ark-prudent/validation';
import type { Telemetry } from './types';

/** The most a stop spends flushing telemetry, on top of the application's own drain. */
export const FLUSH_TIMEOUT_MS = 3_000;

export type ExitDeps = {
  on(signal: 'SIGTERM' | 'SIGINT', handler: () => void): void;
  exit(code: number): void;
  error(...args: unknown[]): void;
  /** A force-exit timer that does not keep the process alive. */
  timer(fn: () => void, ms: number): void;
};

const processDeps: ExitDeps = {
  on: (signal, handler) => void process.on(signal, handler),
  exit: (code) => process.exit(code),
  error: (...args) => console.error(...args),
  timer: (fn, ms) => void setTimeout(fn, ms).unref(),
};

/**
 * Graceful shutdown with an explicit exit code, shared by both backends. Nest's enableShutdownHooks
 * re-raises the signal after the hooks run, so the process ends "killed by SIGTERM" rather than
 * exiting 0; orchestrators and tests then cannot tell a clean drain from a crash. app.close() runs
 * the same hooks; buffered telemetry is flushed after it.
 *
 * The force-exit deadline is `closeGraceMs + FLUSH_TIMEOUT_MS`: the drain keeps its whole budget
 * and the flush (itself bounded by FLUSH_TIMEOUT_MS) has its own, so a slow drain followed by an
 * unreachable collector still exits 0.
 */
export function exitGracefully(
  app: { close(): Promise<void> },
  telemetry: Telemetry,
  closeGraceMs: number,
  deps: ExitDeps = processDeps,
): void {
  const deadlineMs = closeGraceMs + FLUSH_TIMEOUT_MS;
  let closing = false;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    deps.on(signal, () => {
      if (closing) return;
      closing = true;
      deps.timer(() => {
        deps.error(`shutdown exceeded ${deadlineMs}ms; forcing exit`);
        deps.exit(1);
      }, deadlineMs);
      app
        .close()
        .then(() => telemetry.shutdown())
        .then(
          () => deps.exit(0),
          (error: unknown) => {
            deps.error(error);
            deps.exit(1);
          },
        );
    });
  }
}

/**
 * What to print when a backend fails to start. A configuration error prints its message alone: it
 * names the offending keys and never their values. Anything else prints its stack, which is what
 * someone needs to find a failure inside the application's own startup.
 */
export function bootFailureText(error: unknown): string {
  if (error instanceof EnvValidationError) return error.message;
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  return String(error);
}
