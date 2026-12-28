import path from 'node:path';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { buildDocument, type Inputs } from './document.js';
import { generate } from './generate.js';
import { parseReference, parseResponses } from './reference.js';
import { extractRoutes } from './routes.js';

const CONTROLLER = `
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
@ApiTags('widgets')
@Controller('v1/widgets')
export class WidgetsController {
  @Get()
  @RequireRoles('prudent_admin', 'investor')
  @ResponseMessage('Widgets retrieved')
  list(@Query() query: unknown) {
    return this.h.execute(parseInput(PageQuerySchema.strict(), query));
  }

  /** Make one. */
  @Post()
  @Idempotent()
  @RequireRoles('prudent_admin')
  @ResponseMessage('Widget created')
  create(@Body() body: unknown) {
    return this.h.execute(parseInput(CreateWidgetRequestSchema, body));
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Public()
  archive(@Param('id', uuid) id: string, @Param('other') other: string) {}
}
`;

const OVERVIEW = `# API
## Resources

| Method and path | Roles | Purpose | Responses |
| --- | --- | --- | --- |
| \`GET /v1/widgets?status=\` | all | Widgets the caller can see, paged | 200 \`Widget[]\` |
| \`POST /v1/widgets\` | admin | Make a widget | 201 \`Widget\` · 400 · 409 \`reference_taken\` |
| \`POST /v1/widgets/:id/archive\`, \`/restore\` | admin | Archive or restore, with a reason | 200 \`Widget\` · 404 |

## Next
| \`GET /ignored\` | x | y | z |
`;

const contracts = {
  PageQuerySchema: z.object({ perPage: z.coerce.number().int().default(50), cursor: z.string().optional() }),
  CreateWidgetRequestSchema: z.object({
    reference: z.string(),
    capitalDeployed: z.string().regex(/^[0-9]{1,19}$/),
  }),
  WidgetSchema: z.object({ id: z.uuid(), reference: z.string() }),
  ApiErrorSchema: z.object({ status: z.literal(false), code: z.string() }),
  PageMetaSchema: z.object({ nextCursor: z.string().nullable() }),
};

function inputs(overrides: Partial<Inputs> = {}): Inputs {
  return {
    routes: extractRoutes([{ path: 'widgets.controller.ts', text: CONTROLLER }]),
    reference: parseReference(OVERVIEW),
    contracts,
    errorCatalogue: { reference_taken: { status: 409, message: 'That reference is already used.' } },
    version: '0.1.0',
    server: 'https://api.example.test',
    ...overrides,
  };
}

describe('extractRoutes', () => {
  const routes = extractRoutes([{ path: 'widgets.controller.ts', text: CONTROLLER }]);

  it('reads method, path, status, access and the schemas each route parses with', () => {
    expect(routes.map((r) => [r.method, r.path, r.status])).toEqual([
      ['get', '/v1/widgets', 200],
      ['post', '/v1/widgets', 201],
      ['post', '/v1/widgets/{id}/archive', 200],
    ]);
    const [list, create, archive] = routes;
    expect(list!.query).toEqual({ name: 'PageQuerySchema', calls: ['strict'] });
    expect(list!.access).toEqual({ kind: 'roles', roles: ['prudent_admin', 'investor'] });
    expect(create!.body).toEqual({ name: 'CreateWidgetRequestSchema', calls: [] });
    expect(create!.idempotent).toBe(true);
    expect(create!.doc).toBe('Make one.');
    expect(archive!.access).toEqual({ kind: 'public' });
    expect(archive!.pathParams).toEqual(['id']);
    expect(archive!.uuidParams).toEqual(['id']);
  });
});

describe('parseReference', () => {
  it('expands a row written once for sibling routes, and reads only the Resources section', () => {
    const rows = parseReference(OVERVIEW);
    expect(rows.map((r) => `${r.method} ${r.path}`)).toEqual([
      'get /v1/widgets',
      'post /v1/widgets',
      'post /v1/widgets/{id}/archive',
      'post /v1/widgets/{id}/restore',
    ]);
    expect(rows[0]!.query).toEqual(['status']);
  });

  it('separates statuses, contract types, error codes and notes', () => {
    expect(
      parseResponses('200 `Transaction[]`, paged · 400 · 409 `a_b`, `c_d` · 403 (another organization)'),
    ).toEqual([
      { statuses: [200], types: [{ name: 'Transaction', list: true }], codes: [], note: 'paged' },
      { statuses: [400], types: [], codes: [] },
      { statuses: [409], types: [], codes: ['a_b', 'c_d'] },
      { statuses: [403], types: [], codes: [], note: '(another organization)' },
    ]);
  });
});

describe('buildDocument', () => {
  it('describes a write with its body, retry header, envelope and documented errors', () => {
    const { document } = buildDocument(
      inputs({ reference: parseReference(OVERVIEW.replace(', `/restore`', '')) }),
    );
    const op = (document.paths as Record<string, Record<string, Record<string, unknown>>>)['/v1/widgets']!
      .post!;
    expect(op.requestBody).toEqual({
      required: true,
      content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateWidgetRequest' } } },
    });
    expect((op.parameters as { name: string }[]).map((p) => p.name)).toEqual(['Idempotency-Key']);
    const responses = op.responses as Record<
      string,
      { description: string; content: Record<string, { schema: Record<string, unknown> }> }
    >;
    expect(responses['201']!.content['application/json']!.schema.properties).toMatchObject({
      data: { $ref: '#/components/schemas/Widget' },
    });
    expect(responses['409']!.description).toBe('`reference_taken`: That reference is already used.');
    expect(Object.keys(responses)).toEqual(['201', '400', '401', '409']);
    expect(op['x-roles']).toEqual(['prudent_admin']);
  });

  it('pages a list and turns its query schema into parameters', () => {
    const { document } = buildDocument(inputs());
    const op = (document.paths as Record<string, Record<string, Record<string, unknown>>>)['/v1/widgets']!
      .get!;
    expect((op.parameters as { name: string; in: string }[]).map((p) => `${p.in}:${p.name}`)).toEqual([
      'query:perPage',
      'query:cursor',
    ]);
    const schema = (
      op.responses as Record<string, { content: Record<string, { schema: { required: string[] } }> }>
    )['200']!.content['application/json']!.schema;
    expect(schema.required).toContain('meta');
  });

  it('gives money and dates realistic examples instead of pattern noise', () => {
    const { document } = buildDocument(inputs());
    const c = (
      document.components as {
        schemas: Record<string, { properties: Record<string, { examples?: unknown[] }> }>;
      }
    ).schemas;
    expect(c.CreateWidgetRequest!.properties.capitalDeployed!.examples).toEqual(['2500000000']);
  });

  // The check is only worth having if each kind of disagreement fails it.
  it('reports a route the overview does not document', () => {
    const { problems } = buildDocument(
      inputs({ reference: parseReference(OVERVIEW.replace(/^\| `POST \/v1\/widgets` .*$/m, '')) }),
    );
    expect(problems).toContainEqual(
      expect.stringMatching(/^POST \/v1\/widgets .*no row in docs\/api\/api-overview\.md/),
    );
  });

  it('reports a documented route no controller declares', () => {
    const { problems } = buildDocument(inputs());
    expect(problems).toContainEqual(
      expect.stringMatching(/^POST \/v1\/widgets\/\{id\}\/restore: documented .* no controller/),
    );
  });

  it('reports a contract type or request schema that does not exist', () => {
    const { problems } = buildDocument(
      inputs({ contracts: { ...contracts, WidgetSchema: undefined, CreateWidgetRequestSchema: undefined } }),
    );
    expect(problems).toContainEqual(expect.stringMatching(/names `Widget`, but .* exports no WidgetSchema/));
    expect(problems).toContainEqual(
      expect.stringMatching(/parseInput\(CreateWidgetRequestSchema\) is not an export/),
    );
  });

  it('reports an error code the catalogue does not know', () => {
    const { problems } = buildDocument(inputs({ errorCatalogue: {} }));
    expect(problems).toContainEqual(
      expect.stringMatching(/lists error `reference_taken`, which is not in ERROR_CATALOGUE/),
    );
  });
});

describe('the repository', () => {
  it('has a reference with no disagreements between code, contracts and overview', () => {
    const result = generate(path.resolve(__dirname, '../../..'));
    expect(result.problems).toEqual([]);
    expect(result.routeCount).toBeGreaterThanOrEqual(80);
  });
});
