import { describe, expect, it } from 'vitest';
import { AggregateRoot, DomainEvent, Entity, Id, ValueObject } from './index';

class ThingId extends Id {
  static create(): ThingId {
    return new this('01a2a948-cdd3-72f6-b6be-4c081c2b31a0');
  }
  static fromString(id: string): ThingId {
    return new this(id);
  }
  static fromPersistence(id: string): ThingId {
    return new this(id, { fromStorage: true });
  }
}
class OtherId extends Id {
  static fromString(id: string): OtherId {
    return new this(id);
  }
}
class Amount extends ValueObject<{ value: bigint; at: Date }> {}
class Happened extends DomainEvent<ThingId> {
  getEventName() {
    return 'thing.happened';
  }
}
class Thing extends AggregateRoot<ThingId> {
  act() {
    this.addDomainEvent(new Happened(this.id, { n: 1 }));
  }
}
class Part extends Entity<ThingId> {}

const UUID = '01a2a948-cdd3-72f6-b6be-4c081c2b31a0';

describe('domain base classes', () => {
  it('compares value objects by value, including bigint and dates, and freezes them', () => {
    const a = new Amount({ value: 9_007_199_254_740_993n, at: new Date('2026-12-27') });
    expect(a.equals(new Amount({ value: 9_007_199_254_740_993n, at: new Date('2026-12-27') }))).toBe(true);
    expect(a.equals(new Amount({ value: 9_007_199_254_740_992n, at: new Date('2026-12-27') }))).toBe(false);
    expect(() => {
      (a as unknown as { props: { value: bigint } }).props.value = 1n;
    }).toThrow();
  });

  it('validates ids from outside, trusts ids from storage, and never equates two id types', () => {
    expect(ThingId.fromString(UUID).value).toBe(UUID);
    expect(() => ThingId.fromString('not-an-id')).toThrow(/not a valid id/);
    expect(() => ThingId.fromString('')).toThrow(/empty/);
    expect(ThingId.fromPersistence('legacy-1').value).toBe('legacy-1');
    expect(ThingId.fromString(UUID).equals(ThingId.fromString(UUID))).toBe(true);
    expect(ThingId.fromString(UUID).equals(OtherId.fromString(UUID))).toBe(false);
  });

  it('identifies entities by id, and lets an aggregate hand over its events exactly once', () => {
    expect(new Part(ThingId.create()).equals(new Part(ThingId.fromString(UUID)))).toBe(true);
    const thing = new Thing(ThingId.create());
    thing.act();
    const events = thing.pullDomainEvents();
    expect(events.map((e) => e.getEventName())).toEqual(['thing.happened']);
    expect(events[0]!.aggregateId.value).toBe(UUID);
    expect(thing.pullDomainEvents()).toEqual([]);
  });

  it('never lets a caller change the event buffer through the domainEvents view', () => {
    const thing = new Thing(ThingId.create());
    thing.act();
    (thing.domainEvents as unknown as unknown[]).length = 0;
    expect(thing.pullDomainEvents()).toHaveLength(1);
  });
});
