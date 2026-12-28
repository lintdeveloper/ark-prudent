import ts from 'typescript';

export type HttpMethod = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Who may call a route, as the controller's own decorators say. */
export type Access =
  | { kind: 'public' }
  | { kind: 'session-only' }
  | { kind: 'any-authenticated' }
  | { kind: 'roles'; roles: string[] };

/** A schema the route validates with `parseInput(...)`: an export of @ark-prudent/contracts, plus no-argument calls such as `.strict()`. */
export interface SchemaRef {
  name: string;
  calls: string[];
}

export interface Route {
  file: string;
  /** The controller class, without "Controller": operation ids are `Transactions.create`. */
  controller: string;
  handler: string;
  tag: string;
  method: HttpMethod;
  /** OpenAPI form: `/v1/transactions/{id}`. */
  path: string;
  pathParams: string[];
  /** Path parameters the controller validates as UUIDs (`ParseUUIDPipe`). */
  uuidParams: string[];
  status: number;
  access: Access;
  responseMessage?: string;
  doc?: string;
  idempotent: boolean;
  raw: boolean;
  multipart: boolean;
  body?: SchemaRef;
  query?: SchemaRef;
}

const METHODS: Record<string, HttpMethod> = {
  Get: 'get',
  Post: 'post',
  Patch: 'patch',
  Put: 'put',
  Delete: 'delete',
};

/** Reads every route from controller source, without starting the application or its database. */
export function extractRoutes(files: { path: string; text: string }[]): Route[] {
  return files.flatMap((f) => fromFile(f.path, f.text));
}

function fromFile(file: string, text: string): Route[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const routes: Route[] = [];
  for (const node of source.statements) {
    if (!ts.isClassDeclaration(node)) continue;
    const classDecorators = decorators(node);
    const controller = classDecorators.find((d) => d.name === 'Controller');
    if (!controller) continue;
    const prefix = stringArg(controller) ?? '';
    const tag = stringArg(classDecorators.find((d) => d.name === 'ApiTags')) ?? prefix;
    const classRaw = classDecorators.some((d) => d.name === 'RawResponse');
    const classAccess = access(classDecorators);
    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member)) continue;
      const ds = decorators(member);
      const verb = ds.find((d) => d.name in METHODS);
      if (!verb) continue;
      const method = METHODS[verb.name]!;
      const raw = join(prefix, stringArg(verb) ?? '');
      const pathParams = [...raw.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]!);
      const params = paramDecorators(member);
      const uuidParams = member.parameters.flatMap((p) => {
        const d = decorators(p).find((x) => x.name === 'Param');
        const [name, pipe] = d?.args ?? [];
        return name && ts.isStringLiteralLike(name) && pipe && /uuid/i.test(pipe.getText(source))
          ? [name.text]
          : [];
      });
      const inputs = parseInputs(member, params);
      const httpCode = ds.find((d) => d.name === 'HttpCode');
      routes.push({
        file,
        controller: (node.name?.text ?? 'Anonymous').replace(/Controller$/, ''),
        handler: member.name.getText(source),
        tag,
        method,
        path: raw.replace(/:([A-Za-z0-9_]+)/g, '{$1}'),
        pathParams,
        uuidParams,
        status: httpCode ? Number(httpCode.args[0]?.getText(source)) : method === 'post' ? 201 : 200,
        access: access(ds) ?? classAccess ?? { kind: 'any-authenticated' },
        responseMessage: stringArg(ds.find((d) => d.name === 'ResponseMessage')),
        doc: jsDoc(member),
        idempotent: ds.some((d) => d.name === 'Idempotent'),
        raw: classRaw || ds.some((d) => d.name === 'RawResponse'),
        multipart: ds.some((d) => d.name === 'MultipartBody'),
        ...inputs,
      });
    }
  }
  return routes;
}

interface Decorator {
  name: string;
  args: readonly ts.Expression[];
}

function decorators(node: ts.HasDecorators): Decorator[] {
  return (ts.getDecorators(node) ?? []).flatMap<Decorator>((d) => {
    const e = d.expression;
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression))
      return [{ name: e.expression.text, args: e.arguments }];
    if (ts.isIdentifier(e)) return [{ name: e.text, args: [] }];
    return [];
  });
}

function stringArg(d: Decorator | undefined): string | undefined {
  const a = d?.args[0];
  return a && ts.isStringLiteralLike(a) ? a.text : undefined;
}

function access(ds: Decorator[]): Access | undefined {
  if (ds.some((d) => d.name === 'Public')) return { kind: 'public' };
  if (ds.some((d) => d.name === 'SessionOnly')) return { kind: 'session-only' };
  if (ds.some((d) => d.name === 'AnyAuthenticated')) return { kind: 'any-authenticated' };
  const r = ds.find((d) => d.name === 'RequireRoles');
  if (!r) return undefined;
  const roles = r.args.flatMap((a) => (ts.isStringLiteralLike(a) ? [a.text] : [`…${a.getText()}`]));
  return { kind: 'roles', roles };
}

function join(prefix: string, path: string): string {
  const p = ['', prefix, path].join('/').replace(/\/+/g, '/');
  return p.length > 1 ? p.replace(/\/$/, '') : p;
}

/** Parameter name → what feeds it (`Body`, `Query`, …). */
function paramDecorators(m: ts.MethodDeclaration): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of m.parameters) {
    const d = decorators(p)[0];
    if (d && ts.isIdentifier(p.name)) out.set(p.name.text, d.name);
  }
  return out;
}

function parseInputs(m: ts.MethodDeclaration, params: Map<string, string>): Pick<Route, 'body' | 'query'> {
  const found: Pick<Route, 'body' | 'query'> = {};
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'parseInput') {
      const [schema, input] = n.arguments;
      const ref = schema && schemaRef(schema);
      const from = input && ts.isIdentifier(input) ? params.get(input.text) : undefined;
      if (ref && from === 'Body') found.body = ref;
      if (ref && from === 'Query') found.query = ref;
    }
    ts.forEachChild(n, visit);
  };
  if (m.body) visit(m.body);
  return found;
}

function schemaRef(e: ts.Expression): SchemaRef | undefined {
  if (ts.isIdentifier(e)) return { name: e.text, calls: [] };
  if (ts.isCallExpression(e) && e.arguments.length === 0 && ts.isPropertyAccessExpression(e.expression)) {
    const inner = schemaRef(e.expression.expression);
    return inner && { name: inner.name, calls: [...inner.calls, e.expression.name.text] };
  }
  return undefined;
}

function jsDoc(m: ts.MethodDeclaration): string | undefined {
  const docs = ts.getJSDocCommentsAndTags(m).filter(ts.isJSDoc);
  const last = docs.at(-1);
  const text = typeof last?.comment === 'string' ? last.comment : last?.comment?.map((c) => c.text).join('');
  return text?.replace(/\s*\n\s*/g, ' ').trim() || undefined;
}
