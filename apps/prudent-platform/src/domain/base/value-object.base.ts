/**
 * Base for value objects: immutable (deep-frozen) and compared by value, never by reference.
 * Equality is structural and handles `bigint` and `Date`, so money and dates compare correctly.
 */
export abstract class ValueObject<T> {
  protected readonly props: T;

  constructor(props: T) {
    this.props = ValueObject.deepFreeze(props);
  }

  public equals(vo?: ValueObject<T>): boolean {
    if (vo === null || vo === undefined || vo.props === undefined) return false;
    if (vo.constructor !== this.constructor) return false;
    return ValueObject.deepEqual(this.props, vo.props);
  }

  private static deepFreeze<T>(obj: T): T {
    if (obj && typeof obj === 'object') {
      for (const prop of Object.getOwnPropertyNames(obj)) {
        const value = (obj as Record<string, unknown>)[prop];
        if (value && typeof value === 'object' && !(value instanceof Date)) ValueObject.deepFreeze(value);
      }
      Object.freeze(obj);
    }
    return obj;
  }

  private static deepEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) =>
        keysB.includes(key) &&
        ValueObject.deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    );
  }
}
