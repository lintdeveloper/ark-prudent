import { afterEach, describe, expect, it, vi } from 'vitest';
import { EnvValidationError } from '@ark-prudent/validation';
import { type ExitDeps, FLUSH_TIMEOUT_MS, bootFailureText, exitGracefully } from './lifecycle';

afterEach(() => vi.useRealTimers());

const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function harness() {
  const handlers = new Map<string, () => void>();
  const exits: number[] = [];
  const errors: unknown[][] = [];
  const deps: ExitDeps = {
    on: (signal, handler) => void handlers.set(signal, handler),
    exit: (code) => void exits.push(code),
    error: (...args) => void errors.push(args),
    // A real exit ends the process; here the force-exit timer must not fire after one.
    timer: (fn, ms) => void setTimeout(() => exits.length === 0 && fn(), ms),
  };
  return { deps, exits, errors, signal: (s: 'SIGTERM' | 'SIGINT') => handlers.get(s)!() };
}

describe('exitGracefully', () => {
  it('gives the flush its own budget: a slow drain then a slow flush still exits 0', async () => {
    vi.useFakeTimers();
    const h = harness();
    // The drain uses 24 of its 25 s, then the flush (collector unreachable) nearly all of its 3 s.
    exitGracefully(
      { close: () => later(24_000) },
      { enabled: true, shutdown: () => later(FLUSH_TIMEOUT_MS - 100) },
      25_000,
      h.deps,
    );
    h.signal('SIGTERM');
    await vi.advanceTimersByTimeAsync(25_000 + FLUSH_TIMEOUT_MS + 1_000);
    expect(h.exits).toEqual([0]);
  });

  it('still forces exit 1 when the whole budget is exceeded, once, however many signals arrive', async () => {
    vi.useFakeTimers();
    const h = harness();
    exitGracefully(
      { close: () => later(60_000) },
      { enabled: false, shutdown: async () => {} },
      25_000,
      h.deps,
    );
    h.signal('SIGTERM');
    h.signal('SIGINT');
    await vi.advanceTimersByTimeAsync(25_000 + FLUSH_TIMEOUT_MS - 1);
    expect(h.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.exits).toEqual([1]);
    expect(String(h.errors[0])).toContain(`shutdown exceeded ${25_000 + FLUSH_TIMEOUT_MS}ms`);
  });
});

describe('bootFailureText', () => {
  it('prints a configuration error as its message: the keys, never a stack', () => {
    const text = bootFailureText(new EnvValidationError([{ key: 'DATABASE_URL', message: 'is required' }]));
    expect(text).toContain('DATABASE_URL: is required');
    expect(text).not.toMatch(/\n\s+at /);
  });

  it('prints any other failure with its stack, so a startup bug can be found', () => {
    const text = bootFailureText(new TypeError('Cannot read properties of undefined'));
    expect(text).toContain('TypeError: Cannot read properties of undefined');
    expect(text).toMatch(/\n\s+at /);
    expect(bootFailureText('plain')).toBe('plain');
  });
});
