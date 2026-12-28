import { z } from 'zod';
import type { DocumentedResponse, ReferenceRow } from './reference.js';
import type { Route, SchemaRef } from './routes.js';

type Json = Record<string, unknown>;

export interface Inputs {
  routes: Route[];
  reference: ReferenceRow[];
  /** The exports of @ark-prudent/contracts. */
  contracts: Record<string, unknown>;
  errorCatalogue: Record<string, { status: number; message: string }>;
  version: string;
  server: string;
}

export interface Result {
  document: Json;
  /** Disagreements between the code, the contracts and the overview. Any one fails the check. */
  problems: string[];
}

/**
 * Where the overview's purpose cell does not open with a usable summary (it describes the answer per
 * role, or the multipart fields). A key that matches no route is reported, so this cannot go stale.
 */
const SUMMARIES: Record<string, string> = {
  'get /v1/transactions': 'List the transactions the caller can see',
  'post /v1/invitations/accept': 'Accept an invitation and set a password',
  'post /v1/reports/{id}/evidence': 'Attach evidence to a draft report',
};

/**
 * The sections of the reference, in the order of the monitoring workflow (assessment §6). A tag the
 * controllers use without an entry here, or an entry no controller uses, is reported.
 */
const TAGS: [string, string][] = [
  [
    'auth',
    'Sign in and out, and reset a password. Sign-in returns the session token every other call sends.',
  ],
  [
    'invitations',
    'Prudent invites each person to an organization with a role; the person sets a password from the emailed link.',
  ],
  [
    'organizations',
    'Investees, investors and Prudent itself: profiles, verification against the company register, members and their roles.',
  ],
  [
    'transactions',
    'Step 1 and 8: a financing on behalf of an investee, its investor’s access, term amendments, principal repayments and closure.',
  ],
  [
    'milestones',
    'Step 2: the expected activities, procurement and repayment obligations, and their due dates.',
  ],
  [
    'monitoring reports',
    'Steps 3 and 4: site-visit findings and evidence, drafted by an analyst and published by a different verifier (four-eyes). Only published reports reach investors and investees.',
  ],
  [
    'risk alerts and recommendations',
    'Steps 6 and 7: alerts raised automatically from a material deviation (or by Prudent), and the recommendations both parties see.',
  ],
  ['exposure', 'Step 5 and 8: outstanding principal for an investor’s portfolio and across the whole book.'],
  [
    'market prices',
    'External commodity prices, with source and retrieval time, and the transactions priced at the market.',
  ],
  [
    'activity and audit',
    'Each transaction’s history, and the tamper-evident audit trail: verification and offline export for an auditor.',
  ],
  ['notifications', 'A person’s own alert-email preference.'],
  ['health', 'Liveness and readiness for the orchestrator. Not enveloped.'],
];

/** Served by @nestjs/swagger itself when OPENAPI_ENABLED, so they have no controller. */
const NOT_IN_CONTROLLERS = new Set(['get /docs', 'get /docs/openapi.json']);

export function buildDocument(input: Inputs): Result {
  const problems: string[] = [];
  const components: Record<string, Json> = {};
  const rows = new Map(input.reference.map((r) => [key(r.method, r.path), r]));
  /** Rows the overview writes once for several routes (`/suspend`, `/reactivate`, `/end`). */
  const shared = new Set(
    input.reference
      .filter((r) => input.reference.filter((o) => o.purpose === r.purpose).length > 1)
      .map((r) => key(r.method, r.path)),
  );
  const seen = new Set<string>();
  const operationIds = new Set<string>();
  const paths: Record<string, Record<string, Json>> = {};

  const zodOf = (name: string): z.ZodType | undefined => {
    const s = input.contracts[name];
    return s && typeof s === 'object' && '_zod' in s ? (s as z.ZodType) : undefined;
  };
  const toJson = (schema: z.ZodType, io: 'input' | 'output'): Json => {
    const { $schema: _drop, ...rest } = z.toJSONSchema(schema, {
      io,
      unrepresentable: 'any',
      target: 'draft-2020-12',
    }) as Json;
    return rest;
  };
  /** A contract TYPE named in the overview (`Transaction`) → a component, or undefined if unknown. */
  const typeRef = (name: string, where: string): Json | undefined => {
    const schema = zodOf(`${name}Schema`);
    if (!schema) {
      problems.push(
        `${where}: the overview names \`${name}\`, but @ark-prudent/contracts exports no ${name}Schema`,
      );
      return undefined;
    }
    components[name] ??= toJson(schema, 'output');
    return { $ref: `#/components/schemas/${name}` };
  };
  /** A request schema the controller parses with → a resolved Zod schema. */
  const requestSchema = (ref: SchemaRef, where: string): z.ZodType | undefined => {
    let schema: unknown = zodOf(ref.name);
    if (!schema) {
      problems.push(`${where}: parseInput(${ref.name}) is not an export of @ark-prudent/contracts`);
      return undefined;
    }
    for (const call of ref.calls) schema = (schema as Record<string, () => unknown>)[call]!();
    return schema as z.ZodType;
  };

  for (const route of input.routes) {
    const k = key(route.method, route.path);
    const where = `${route.method.toUpperCase()} ${route.path}`;
    if (seen.has(k)) problems.push(`${where}: declared twice`);
    seen.add(k);
    const row = rows.get(k);
    if (!row) problems.push(`${where} (${route.file}): no row in docs/api/api-overview.md`);

    const parameters: Json[] = route.pathParams.map((name) => ({
      name,
      in: 'path',
      required: true,
      schema: route.uuidParams.includes(name) ? { type: 'string', format: 'uuid' } : { type: 'string' },
    }));
    if (route.query) {
      const schema = requestSchema(route.query, where);
      const json = schema ? toJson(schema, 'input') : {};
      const props = (json.properties ?? {}) as Record<string, Json>;
      const required = new Set((json.required ?? []) as string[]);
      for (const [name, s] of Object.entries(props)) {
        const { description, ...rest } = s;
        parameters.push({
          name,
          in: 'query',
          required: required.has(name),
          schema: rest,
          ...(description ? { description } : {}),
        });
      }
    }
    if (route.idempotent)
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: false,
        description:
          'Retry this write safely: a repeat with the same key returns the first result without a second effect, and answers with `Idempotent-Replayed: true`. 1 to 128 visible ASCII characters.',
        schema: { type: 'string', minLength: 1, maxLength: 128 },
      });

    let requestBody: Json | undefined;
    if (route.body) {
      const schema = requestSchema(route.body, where);
      if (schema) {
        const name = route.body.name.replace(/Schema$/, '');
        if (route.multipart) {
          const fields = toJson(schema, 'input');
          requestBody = {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['file', ...((fields.required ?? []) as string[])],
                  properties: {
                    file: { type: 'string', format: 'binary' },
                    ...((fields.properties ?? {}) as Json),
                  },
                },
              },
            },
          };
        } else {
          components[name] ??= toJson(schema, 'input');
          requestBody = {
            required: true,
            content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } },
          };
        }
      }
    }

    const responses = buildResponses(route, row, where, typeRef, input.errorCatalogue, problems);
    const operationId = `${route.controller}.${route.handler}`.replace(/[^A-Za-z0-9_.]/g, '_');
    if (operationIds.has(operationId)) problems.push(`${where}: operationId ${operationId} repeats`);
    operationIds.add(operationId);

    (paths[route.path] ??= {})[route.method] = {
      tags: [route.tag],
      operationId,
      summary:
        SUMMARIES[k] ??
        (shared.has(k)
          ? actionSummary(route.path)
          : summary(row?.purpose ?? route.doc ?? route.responseMessage ?? where)),
      description: description(route, row),
      ...(parameters.length ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses,
      security: route.access.kind === 'public' ? [] : [{ session: [] }],
      'x-roles': route.access.kind === 'roles' ? route.access.roles : route.access.kind,
    };
  }

  const used = new Set(input.routes.map((r) => r.tag));
  for (const t of used)
    if (!TAGS.some(([n]) => n === t)) problems.push(`tag "${t}" has no description in TAGS`);
  for (const [t] of TAGS) if (!used.has(t)) problems.push(`TAGS: "${t}" is used by no controller`);
  for (const k of Object.keys(SUMMARIES)) if (!seen.has(k)) problems.push(`SUMMARIES: ${k} matches no route`);
  for (const r of input.reference) {
    const k = key(r.method, r.path);
    if (!seen.has(k) && !NOT_IN_CONTROLLERS.has(k))
      problems.push(
        `${r.method.toUpperCase()} ${r.path}: documented in api-overview.md, but no controller declares it`,
      );
  }

  for (const c of Object.values(components)) exemplify(c);
  for (const ops of Object.values(paths))
    for (const op of Object.values(ops))
      for (const p of (op.parameters ?? []) as Json[]) exemplify(p.schema, p.name as string);

  components.ApiError = toJson(input.contracts.ApiErrorSchema as z.ZodType, 'output');
  components.PageMeta = toJson(input.contracts.PageMetaSchema as z.ZodType, 'output');

  const document: Json = {
    openapi: '3.1.0',
    info: {
      title: 'Prudent Monitoring API',
      version: input.version,
      description: INFO,
    },
    servers: [{ url: input.server, description: 'Assessment demo' }],
    tags: TAGS.map(([name, description]) => ({ name, description })),
    paths: sortKeys(paths),
    components: {
      securitySchemes: {
        session: {
          type: 'http',
          scheme: 'bearer',
          description:
            'The `data.token` returned by `POST /v1/auth/sign-in`, sent as `Authorization: Bearer <token>`. Sessions end after 30 minutes idle.',
        },
      },
      schemas: sortKeys(components),
    },
  };
  return { document, problems };
}

function buildResponses(
  route: Route,
  row: ReferenceRow | undefined,
  where: string,
  typeRef: (name: string, where: string) => Json | undefined,
  catalogue: Inputs['errorCatalogue'],
  problems: string[],
): Json {
  const out: Json = {};
  const documented: DocumentedResponse[] = row?.responses ?? [];
  for (const r of documented)
    for (const status of r.statuses) {
      if (status < 400) out[status] = success(route, r, where, typeRef, row?.purpose);
      else {
        for (const c of r.codes)
          if (!catalogue[c])
            problems.push(`${where}: the overview lists error \`${c}\`, which is not in ERROR_CATALOGUE`);
        out[status] = errorResponse(status, r.codes, r.note, catalogue);
      }
    }
  if (!Object.keys(out).some((s) => Number(s) < 400))
    out[route.status] = success(
      route,
      { statuses: [route.status], types: [], codes: [] },
      where,
      typeRef,
      row?.purpose,
    );
  if (route.access.kind !== 'public' && !out[401])
    out[401] = errorResponse(401, ['unauthenticated'], undefined, catalogue);
  if ((route.body || route.query) && !out[400])
    out[400] = errorResponse(400, ['validation_failed'], undefined, catalogue);
  return sortKeys(out);
}

function success(
  route: Route,
  r: DocumentedResponse,
  where: string,
  typeRef: (n: string, w: string) => Json | undefined,
  purpose?: string,
): Json {
  const description = route.responseMessage ?? (r.note || 'OK');
  if (route.raw) {
    const t = r.types[0];
    const ref = t && typeRef(t.name, where);
    if (ref) return { description, content: { 'application/json': { schema: ref } } };
    const media = /`([a-z]+\/[a-z0-9.+-]+)`/.exec(purpose ?? '')?.[1] ?? 'application/octet-stream';
    return {
      description: 'The file, as a download',
      content: { [media]: { schema: { type: 'string', format: 'binary' } } },
    };
  }
  const t = r.types[0];
  const item = t ? typeRef(t.name, where) : undefined;
  const list = t?.list === true;
  const data = item ? (list ? { type: 'array', items: item } : item) : {};
  return {
    description,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['status', 'message', 'data', ...(list ? ['meta'] : [])],
          properties: {
            status: { const: true },
            message: { type: 'string', ...(route.responseMessage ? { example: route.responseMessage } : {}) },
            data,
            ...(list ? { meta: { $ref: '#/components/schemas/PageMeta' } } : {}),
          },
        },
      },
    },
  };
}

function errorResponse(
  status: number,
  codes: string[],
  note: string | undefined,
  catalogue: Inputs['errorCatalogue'],
): Json {
  const lines = codes.map((c) => `\`${c}\`${catalogue[c] ? `: ${catalogue[c].message}` : ''}`);
  const description = [
    lines.length ? lines.join('  \n') : (STATUS_TEXT[status] ?? 'Error'),
    note && `(${note.replace(/^\(|\)$/g, '')})`,
  ]
    .filter(Boolean)
    .join(' ');
  return {
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } },
  };
}

const STATUS_TEXT: Record<number, string> = {
  400: 'The request failed validation',
  401: 'Not signed in, or the session has ended',
  403: 'Signed in, but not allowed to do this',
  404: 'No such record, or one the caller may not see',
  409: 'Conflicts with the record’s current state',
  410: 'No longer available',
  413: 'The body is too large',
  422: 'Well-formed but not acceptable',
  429: 'Too many attempts; try again later',
  503: 'A dependency is unavailable',
};

function description(route: Route, row: ReferenceRow | undefined): string {
  const who =
    route.access.kind === 'public'
      ? 'Public.'
      : route.access.kind === 'roles'
        ? `Roles: ${route.access.roles.map((r) => `\`${r}\``).join(', ')}.`
        : route.access.kind === 'session-only'
          ? 'Any valid session, even a suspended member’s.'
          : 'Any signed-in member.';
  const parts = [
    row?.purpose,
    route.doc && route.doc !== row?.purpose ? route.doc : undefined,
    `**Who may call:** ${who}`,
  ];
  if (route.idempotent) parts.push('**Retry-safe** with an `Idempotency-Key` header.');
  return parts.filter(Boolean).join('\n\n');
}

function summary(text: string): string {
  const first = text
    .replace(/\*\*|`/g, '')
    .split(/(?<=[.;:])\s|\s—\s/)[0]!
    .replace(/[.;:]$/, '');
  if (first.length <= 80) return first;
  // Break at the last clause boundary that keeps the summary readable, else at a word.
  const head = first.slice(0, 80);
  let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf(' ('), head.lastIndexOf(' — '));
  // Never leave a bracket open: cut before it instead.
  const open = head.lastIndexOf(' (');
  if (cut > 0 && open >= 0 && open < cut && !head.slice(open, cut).includes(')')) cut = open;
  return cut > 30 ? head.slice(0, cut) : `${head.replace(/\s+\S*$/, '')}…`;
}

/** `/v1/memberships/{id}/suspend` → "Suspend the membership". */
function actionSummary(path: string): string {
  const segments = path.split('/').filter((s) => s && !s.startsWith('{'));
  const verb = segments.at(-1)!;
  const noun = segments.at(-2)!.replace(/ies$/, 'y').replace(/s$/, '');
  return `${verb[0]!.toUpperCase()}${verb.slice(1)} the ${noun}`;
}

/**
 * Swagger UI invents examples from patterns, which yields dates like 0320-02-29 and money like
 * "5828106972574". Give the shared field shapes a realistic example from the sample book instead.
 */
const MONEY = '^[0-9]{1,19}$';
const VOLUME = '^\\d{1,15}(\\.\\d{1,3})?$';
function exemplify(node: unknown, name?: string): void {
  if (Array.isArray(node)) return node.forEach((n) => exemplify(n));
  if (!node || typeof node !== 'object') return;
  const s = node as Json;
  if (s.type === 'integer' && name?.endsWith('Bps') && !('examples' in s)) s.examples = [1000];
  if (s.type === 'string' && !('examples' in s)) {
    const example = exampleFor(s, name);
    if (example !== undefined) s.examples = [example];
  }
  for (const [k, v] of Object.entries(s))
    if (k === 'properties' && v && typeof v === 'object')
      for (const [prop, child] of Object.entries(v as Json)) exemplify(child, prop);
    else if (k !== 'examples') exemplify(v);
}

function exampleFor(s: Json, name = ''): string | undefined {
  if (s.format === 'uuid') return '0194f6a2-7c3e-7d41-9b2a-5e8f1c2d3a4b';
  if (s.format === 'date') return name.toLowerCase().includes('maturity') ? '2027-06-30' : '2026-12-28';
  if (s.format === 'date-time') return '2026-12-28T09:30:00Z';
  if (s.pattern === MONEY)
    return /sale/i.test(name)
      ? '60000000'
      : /price/i.test(name)
        ? '50000000'
        : /amount/i.test(name)
          ? '500000000'
          : '2500000000';
  if (s.pattern === VOLUME) return name === 'verifiedVolume' ? '42' : '50';
  if (s.pattern === '^[A-Z0-9][A-Z0-9-]{2,39}$') return 'TX-HORIZON-SOY-02';
  if (s.pattern === '^[A-Z]{2}$') return 'NG';
  if (typeof s.pattern === 'string' && s.pattern.includes('@')) return 'analyst@example.com';
  if (typeof s.pattern === 'string' && s.pattern.startsWith('^\\+?[0-9]')) return '+234 803 000 0000';
  if (name === 'commodity') return 'Soybeans';
  if (name === 'agreementReference') return 'AGR-2026-0004';
  return undefined;
}

const key = (method: string, path: string) => `${method} ${path}`;

function sortKeys<T>(o: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
}

const INFO = `The API behind the three Prudent Monitoring portals: Prudent's back office, investors and investees. Generated from the API's own controllers and wire contracts, so it describes what the code does; regenerated and checked in CI.

**Signing in.** \`POST /v1/auth/sign-in\` with email and password returns \`data.token\`. Send it as \`Authorization: Bearer <token>\`. Sessions end after 30 minutes idle.

**Scoping.** No route accepts an organization id. Every request resolves the caller's organization and role from the database; a record the caller may not see answers **404**, not 403, so its existence does not leak.

**Envelope.** Success: \`{ status: true, message, data, meta? }\`. Failure: \`{ status: false, message, code, fields?, requestId }\`. Branch on \`code\`, never on \`message\`.

**Money and dates.** Amounts are strings in kobo (no floating point). Dates are \`YYYY-MM-DD\`; instants are ISO 8601 UTC.

**Lists** are cursor-paged: \`?perPage=&cursor=\`, with \`meta.nextCursor\` (\`null\` on the last page).

**Retries.** Money writes accept an \`Idempotency-Key\` header.

This page is a reference: "Try it out" is off, because the demo API does not accept browser requests from other sites.`;
