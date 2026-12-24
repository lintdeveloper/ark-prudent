import { describe, expect, it, vi } from 'vitest';
import type { ClaimedOutboxEvent, Tx } from '@ark-prudent/database';
import type { EventConsumer } from './event-handlers';
import { type OutboxStore, runRelayCycle } from './outbox-relay';

const event = (id: string, eventType = 'approval.requested', attempts = 1): ClaimedOutboxEvent => ({
  id,
  tenantId: '0193f1a2-0000-7000-8000-000000000001',
  eventType,
  attempts,
  envelope: {
    id,
    type: eventType,
    schemaVersion: 1,
    tenantId: '0193f1a2-0000-7000-8000-000000000001',
    occurredAt: '2026-12-24T10:00:00.000Z',
    correlationId: 'c',
    payload: {},
  },
});

function store(
  events: ClaimedOutboxEvent[],
  failedOutcome: 'retry_scheduled' | 'dead_lettered' = 'retry_scheduled',
) {
  const receipts = new Set<string>();
  const s = {
    claim: vi.fn(async () => events),
    published: vi.fn(async () => true),
    failed: vi.fn(async () => failedOutcome),
    consumeOnce: vi.fn(async (consumer: string, id: string, fn: (tx: Tx) => Promise<void>) => {
      if (receipts.has(`${consumer}:${id}`)) return false;
      await fn({} as Tx);
      receipts.add(`${consumer}:${id}`);
      return true;
    }),
  } satisfies OutboxStore;
  return { s, receipts };
}
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('runRelayCycle', () => {
  it('delivers to every matching consumer and marks the event published', async () => {
    const handled: string[] = [];
    const consumers: EventConsumer[] = [
      {
        name: 'notify',
        eventType: 'approval.requested',
        handle: async (e) => void handled.push(`notify:${e.id}`),
      },
      { name: 'other', eventType: 'something.else', handle: async () => void handled.push('wrong') },
    ];
    const { s } = store([event('e1')]);
    await expect(runRelayCycle(s, consumers, log)).resolves.toMatchObject({ claimed: 1, published: 1 });
    expect(handled).toEqual(['notify:e1']);
  });

  it('schedules a retry when a consumer fails, and does not mark it published', async () => {
    const { s } = store([event('e1')]);
    const consumers: EventConsumer[] = [
      {
        name: 'c',
        eventType: 'approval.requested',
        handle: async () => {
          throw new Error('smtp down');
        },
      },
    ];
    await expect(runRelayCycle(s, consumers, log)).resolves.toMatchObject({ retried: 1, published: 0 });
    expect(s.failed).toHaveBeenCalledWith('e1', 'smtp down', 1);
    expect(s.published).not.toHaveBeenCalled();
  });

  it('does not re-run a consumer that already succeeded when a sibling fails and the event is redelivered', async () => {
    let aRuns = 0;
    let bFails = true;
    const consumers: EventConsumer[] = [
      { name: 'a', eventType: 'approval.requested', handle: async () => void aRuns++ },
      {
        name: 'b',
        eventType: 'approval.requested',
        handle: async () => {
          if (bFails) throw new Error('later');
        },
      },
    ];
    const { s } = store([event('e1')]);
    await runRelayCycle(s, consumers, log);
    bFails = false;
    await runRelayCycle(s, consumers, log);
    expect(aRuns).toBe(1);
  });

  it('reports dead-lettering at the attempt limit', async () => {
    const { s } = store([event('e1', 'approval.requested', 8)], 'dead_lettered');
    const consumers: EventConsumer[] = [
      {
        name: 'c',
        eventType: 'approval.requested',
        handle: async () => {
          throw new Error('x');
        },
      },
    ];
    await expect(runRelayCycle(s, consumers, log)).resolves.toMatchObject({ deadLettered: 1 });
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'e1' }),
      'outbox.event.dead_lettered',
    );
  });

  it('publishes an event nobody consumes, and says so', async () => {
    const { s } = store([event('e1', 'nobody.listens')]);
    await expect(runRelayCycle(s, [], log)).resolves.toMatchObject({ published: 1 });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'nobody.listens' }),
      'outbox.event.unrouted',
    );
  });
});
