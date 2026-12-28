/**
 * Reads the resource table of docs/api/api-overview.md: per route, its purpose and the documented
 * responses. The document is written for people; this keeps the published reference saying the same.
 */

export interface DocumentedResponse {
  statuses: number[];
  /** Contract type names in backticks, e.g. `Transaction` or `Transaction[]`. */
  types: { name: string; list: boolean }[];
  /** Error codes in backticks, e.g. `reference_taken`. */
  codes: string[];
  /** Anything else said about the response, e.g. "paged" or "(another organization)". */
  note?: string;
}

export interface ReferenceRow {
  method: string;
  /** OpenAPI form: `/v1/transactions/{id}`. */
  path: string;
  roles: string;
  purpose: string;
  responses: DocumentedResponse[];
  /** Query parameters named in the documented path, e.g. `?status=&transactionId=`. */
  query: string[];
}

const ROUTE = /^`(GET|POST|PATCH|PUT|DELETE) ([^`]+)`/;

export function parseReference(markdown: string): ReferenceRow[] {
  const section = markdown.split(/^## /m).find((s) => s.startsWith('Resources'));
  if (!section) throw new Error('docs/api/api-overview.md: no "## Resources" section');
  const rows: ReferenceRow[] = [];
  for (const line of section.split('\n')) {
    if (!line.startsWith('| `')) continue;
    const cells = splitRow(line);
    if (cells.length !== 4)
      throw new Error(`api-overview.md: expected 4 cells, got ${cells.length}: ${line.slice(0, 80)}`);
    const [route, roles, purpose, responses] = cells as [string, string, string, string];
    const head = ROUTE.exec(route);
    if (!head) continue;
    const method = head[1]!;
    const [first, ...siblings] = [...route.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    for (const raw of [first!.slice(method.length + 1), ...siblings.map((s) => sibling(first!, s))]) {
      const [p, q = ''] = raw.split('?');
      rows.push({
        method: method.toLowerCase(),
        path: p!.replace(/:([A-Za-z0-9_]+)/g, '{$1}'),
        roles,
        purpose,
        responses: parseResponses(responses),
        query: q
          .split('&')
          .map((x) => x.replace(/=.*$/, ''))
          .filter(Boolean),
      });
    }
  }
  return rows;
}

/** `POST /v1/memberships/:id/suspend`, `/reactivate` → `/v1/memberships/:id/reactivate`; `GET /docs`, `GET /docs/openapi.json` → itself. */
function sibling(first: string, s: string): string {
  if (ROUTE.test(`\`${s}\``)) return s.slice(s.indexOf(' ') + 1);
  const base = first.slice(first.indexOf(' ') + 1).replace(/\/[^/]+$/, '');
  return base + s;
}

/** Table cells, ignoring pipes inside backticks. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let code = false;
  for (const ch of line.trim().slice(1, -1)) {
    if (ch === '`') code = !code;
    if (ch === '|' && !code) {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

export function parseResponses(cell: string): DocumentedResponse[] {
  return cell
    .split('·')
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const lead = /^(\d{3}(?:\s*(?:or|,|\/)\s*\d{3})*)/.exec(part);
      if (!lead) return [];
      const statuses = [...lead[1]!.matchAll(/\d{3}/g)].map((m) => Number(m[0]));
      const spans = [...part.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
      const types = spans
        .filter((s) => /^[A-Z][A-Za-z0-9]*(\[\])?$/.test(s))
        .map((s) => ({ name: s.replace('[]', ''), list: s.endsWith('[]') }));
      const codes = spans.filter((s) => /^[a-z][a-z0-9_]*$/.test(s));
      const note = part
        .slice(lead[0].length)
        .replace(/`[^`]+`/g, '')
        .replace(/[\s,]+/g, ' ')
        .trim();
      return [{ statuses, types, codes, ...(note ? { note } : {}) }];
    });
}
