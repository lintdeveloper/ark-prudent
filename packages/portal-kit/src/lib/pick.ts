/** The entry for a code from a page's query, or undefined: a crafted code finds nothing. */
export function pick<T>(table: Record<string, T>, code: unknown): T | undefined {
  return typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined;
}
