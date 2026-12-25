import { Prisma } from '@ark-prudent/database';
import { ApiException } from './api-exception';
import { Page } from './response-envelope';

/**
 * Keyset ("seek") paging in SQL, for the lists that grow with the book (ADR-035). A page is
 * `WHERE (k1, k2, …) > (cursor) ORDER BY k1, k2, … LIMIT perPage + 1`: the extra row says whether
 * there is a next page, and the database reads only what is returned, however deep the page.
 *
 * The cursor is the LAST row's sort key exactly as PostgreSQL prints it, base64url-encoded JSON.
 * Exactly matters: a timestamp read into a JavaScript Date loses its microseconds, and a cursor built
 * from that would skip or repeat rows that share a millisecond. The key is selected as text in the
 * same query (`pageKey`), so nothing is re-derived from the wire shape.
 *
 * Every key ends in the row's id, so the order is total and a cursor names exactly one position.
 * All columns sort the same way: a row comparison cannot mix ASC and DESC.
 */
export type KeyKind = 'text' | 'uuid' | 'timestamptz' | 'bigint' | 'int' | 'date';
export type KeyColumn = { sql: Prisma.Sql; kind: KeyKind };
export type PageRequest = { perPage: number; cursor?: string };

const CAST: Record<KeyKind, Prisma.Sql> = {
  text: Prisma.sql`text`,
  uuid: Prisma.sql`uuid`,
  timestamptz: Prisma.sql`timestamptz`,
  bigint: Prisma.sql`bigint`,
  int: Prisma.sql`int`,
  date: Prisma.sql`date`,
};
/**
 * A real calendar date and time of day. `Date.parse` is not enough: it rolls 30 February over to
 * 2 March, which PostgreSQL then refuses with an error, so a forged cursor would become a 500.
 */
function realDateTime(y: number, mo: number, d: number, h = 0, mi = 0, sec = 0): boolean {
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, sec));
  return (
    y >= 1 &&
    t.getUTCFullYear() === y &&
    t.getUTCMonth() === mo - 1 &&
    t.getUTCDate() === d &&
    t.getUTCHours() === h &&
    t.getUTCMinutes() === mi &&
    t.getUTCSeconds() === sec
  );
}
const TIMESTAMPTZ =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?([+-](\d{2})(:\d{2})?|Z)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A value that will cast without error, so a forged cursor is a 400 and never a database error. */
const VALID: Record<KeyKind, (v: string) => boolean> = {
  text: (v) => v.length <= 500,
  uuid: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  timestamptz: (v) => {
    const m = TIMESTAMPTZ.exec(v);
    return (
      !!m &&
      realDateTime(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!) &&
      (m[9] === undefined || +m[9] <= 15)
    );
  },
  bigint: (v) => /^-?\d{1,18}$/.test(v),
  int: (v) => /^-?\d{1,9}$/.test(v),
  date: (v) => {
    const m = DATE.exec(v);
    return !!m && realDateTime(+m[1]!, +m[2]!, +m[3]!);
  },
};

const invalidCursor = () =>
  new ApiException('validation_failed', {
    fields: [{ field: 'cursor', code: 'invalid_value', message: 'This cursor is not valid for this list.' }],
  });

export class Keyset {
  constructor(
    private readonly columns: KeyColumn[],
    private readonly direction: 'asc' | 'desc',
  ) {}

  /** `ORDER BY` body, e.g. `a.raised_at DESC, a.id DESC`. */
  orderBy(): Prisma.Sql {
    const dir = this.direction === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    return Prisma.join(
      this.columns.map((c) => Prisma.sql`${c.sql} ${dir}`),
      ', ',
    );
  }

  /** The select-list expression for the row's cursor key: `ARRAY[k1::text, …] AS "pageKey"`. */
  select(): Prisma.Sql {
    return Prisma.sql`ARRAY[${Prisma.join(
      this.columns.map((c) => Prisma.sql`(${c.sql})::text`),
      ', ',
    )}] AS "pageKey"`;
  }

  /** The `WHERE` term that starts after the cursor; `TRUE` on the first page. */
  after(page: PageRequest): Prisma.Sql {
    if (page.cursor === undefined) return Prisma.sql`TRUE`;
    const values = this.decode(page.cursor);
    const op = this.direction === 'asc' ? Prisma.sql`>` : Prisma.sql`<`;
    const left = Prisma.join(
      this.columns.map((c) => c.sql),
      ', ',
    );
    const right = Prisma.join(
      this.columns.map((c, i) => Prisma.sql`${values[i]}::${CAST[c.kind]}`),
      ', ',
    );
    return Prisma.sql`(${left}) ${op} (${right})`;
  }

  /** `LIMIT perPage + 1`. */
  limit(page: PageRequest): Prisma.Sql {
    return Prisma.sql`LIMIT ${page.perPage + 1}`;
  }

  /** The rows a page keeps, and the cursor of the last one when another row exists. */
  cut<R extends { pageKey: string[] }>(
    rows: R[],
    page: PageRequest,
  ): { kept: R[]; nextCursor: string | null } {
    const kept = rows.slice(0, page.perPage);
    const more = rows.length > page.perPage;
    return { kept, nextCursor: more && kept.length > 0 ? encode(kept[kept.length - 1]!.pageKey) : null };
  }

  /** The page: `perPage` rows mapped, with the cursor to the next. */
  page<R extends { pageKey: string[] }, T>(rows: R[], page: PageRequest, map: (rows: R[]) => T[]): Page<T> {
    const { kept, nextCursor } = this.cut(rows, page);
    return new Page(map(kept), { perPage: page.perPage, nextCursor });
  }

  private decode(cursor: string): string[] {
    let values: unknown;
    try {
      values = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
      throw invalidCursor();
    }
    if (
      !Array.isArray(values) ||
      values.length !== this.columns.length ||
      !values.every((v, i) => typeof v === 'string' && VALID[this.columns[i]!.kind](v))
    )
      throw invalidCursor();
    return values as string[];
  }
}

export function encode(key: string[]): string {
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}
