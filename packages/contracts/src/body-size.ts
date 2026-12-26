import { z } from 'zod';

/**
 * The largest JSON body, in bytes, that a request schema accepts (ARK-39, ADR-038). It is what each
 * route's body limit is checked against, so a limit cannot refuse a valid body however the client
 * encodes it.
 *
 * Every character of a string or key is counted at 6 bytes: JSON lets any character travel as a
 * `\uXXXX` escape, which some serializers use for all non-ASCII text by default (Python's
 * `json.dumps`), and a character outside the BMP is two such escapes and two units of a schema's
 * `max`. Each value is also allowed some whitespace, for pretty-printed bodies. Keys a schema does
 * not declare are not counted: they are not needed to send any valid request.
 *
 * A field with no bound (a string with no maximum, an array with no maximum, a record) throws,
 * naming the field: it needs a bound before any limit can be argued from the contract.
 */
export function maxJsonBodyBytes(schema: z.ZodType): number {
  const root = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json;
  return size(root, '$', root);
}

type Json = { [k: string]: unknown };

/** Strings whose length the JSON Schema states only as a format. */
const FIXED_FORMATS: Record<string, number> = { date: 10, uuid: 36, email: 254 };

const BYTES_PER_CHAR = 6;
const NUMBER_BYTES = 24;
/** Indentation and a newline around each value of a pretty-printed body. */
const WHITESPACE_PER_VALUE = 16;

function size(node: Json, path: string, root: Json): number {
  return WHITESPACE_PER_VALUE + bare(node, path, root);
}

const quoted = (chars: number) => chars * BYTES_PER_CHAR + 2;

function bare(node: Json, path: string, root: Json): number {
  if (typeof node.$ref === 'string') {
    const name = node.$ref.replace(/^#\/\$defs\//, '');
    const defs = (root.$defs ?? {}) as Record<string, Json>;
    if (!defs[name]) throw new Error(`${path}: unresolved ${node.$ref}`);
    return bare(defs[name], path, root);
  }
  const alternatives = (node.anyOf ?? node.oneOf) as Json[] | undefined;
  if (alternatives) return Math.max(...alternatives.map((a) => bare(a, path, root)));
  if (Array.isArray(node.enum)) return Math.max(...node.enum.map((v) => literal(v)));
  if ('const' in node) return literal(node.const);
  if (Array.isArray(node.type))
    return Math.max(...node.type.map((type: unknown) => bare({ ...node, type }, path, root)));
  switch (node.type) {
    case 'string': {
      if (typeof node.maxLength === 'number') return quoted(node.maxLength);
      if (typeof node.pattern === 'string') return quoted(patternChars(node.pattern, path));
      const fixed = typeof node.format === 'string' ? FIXED_FORMATS[node.format] : undefined;
      if (fixed !== undefined) return quoted(fixed);
      throw new Error(`${path}: a string with no maximum length`);
    }
    case 'number':
    case 'integer':
      return NUMBER_BYTES;
    case 'boolean':
      return 5;
    case 'null':
      return 4;
    case 'array': {
      if (typeof node.maxItems !== 'number') throw new Error(`${path}: an array with no maximum size`);
      const items = node.items as Json | undefined;
      if (!items) throw new Error(`${path}: an array of anything`);
      return 2 + node.maxItems * (size(items, `${path}[]`, root) + 1);
    }
    case 'object': {
      const extra = node.additionalProperties;
      if (extra !== undefined && extra !== false) throw new Error(`${path}: an object with open-ended keys`);
      const props = (node.properties ?? {}) as Record<string, Json>;
      return Object.entries(props).reduce(
        (n, [key, value]) => n + quoted(key.length) + 2 + size(value, `${path}.${key}`, root),
        2,
      );
    }
    default:
      throw new Error(`${path}: a value of no stated shape (${JSON.stringify(node).slice(0, 80)})`);
  }
}

/** A string, number, boolean or null as JSON, every string character counted escaped. */
function literal(v: unknown): number {
  return typeof v === 'string' ? quoted(v.length) : JSON.stringify(v).length;
}

/**
 * The most characters (UTF-16 units, as a non-`u` regex and a schema `max` count them) a string
 * matching an anchored pattern can have. It understands what the contracts use (literals, escapes,
 * classes, groups, alternation inside a group, `?` and `{m,n}`) and throws on anything that leaves
 * the length open (`*`, `+`, `{m,}`, an alternation outside any group, which in JavaScript
 * anchors each side only once) or that it does not understand: a guess would be an indefensible limit.
 */
export function patternChars(pattern: string, path = '$'): number {
  if (!pattern.startsWith('^') || !pattern.endsWith('$') || pattern.endsWith('\\$'))
    throw new Error(`${path}: the pattern ${pattern} is not anchored at both ends`);
  let i = 1;
  const end = pattern.length - 1;
  const fail = (why: string): never => {
    throw new Error(`${path}: the pattern ${pattern} ${why}`);
  };
  const alternation = (): number => {
    let best = sequence();
    while (pattern[i] === '|') {
      i++;
      best = Math.max(best, sequence());
    }
    return best;
  };
  const sequence = (): number => {
    let total = 0;
    while (i < end && pattern[i] !== '|' && pattern[i] !== ')') total += quantified(atom());
    return total;
  };
  const atom = (): number => {
    const c = pattern[i]!;
    if (c === '(') {
      i++;
      if (pattern.startsWith('?:', i)) i += 2;
      const inner = alternation();
      if (pattern[i] !== ')') fail('has an unclosed group');
      i++;
      return inner;
    }
    if (c === '[') {
      // One character, whatever the class holds; skip escapes so an escaped ] does not close it.
      i++;
      if (pattern[i] === '^') i++;
      if (pattern[i] === ']') i++;
      while (i < end && pattern[i] !== ']') i += pattern[i] === '\\' ? 2 : 1;
      if (pattern[i] !== ']') fail('has an unclosed class');
      i++;
      return 1;
    }
    if (c === '\\') {
      const e = pattern[i + 1] ?? '';
      i += 2;
      return /^[dDwWsS]$/.test(e) || /[^A-Za-z0-9]/.test(e) ? 1 : fail(`uses \\${e}`);
    }
    if ('*+?{}'.includes(c)) fail(`has a stray ${c}`);
    i++;
    return 1;
  };
  const quantified = (one: number): number => {
    const c = pattern[i];
    if (c === '*' || c === '+') fail(`repeats without a maximum (${c})`);
    if (c === '?') {
      i++;
      return one;
    }
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i));
      if (!m) fail('has a malformed {m,n}');
      if (m![2] !== undefined && m![3] === '') fail('repeats without a maximum ({m,})');
      i += m![0].length;
      return one * Number(m![3] ?? m![1]);
    }
    return one;
  };
  const first = sequence();
  if (pattern[i] === '|')
    fail('has an alternation outside any group, so neither side is anchored at both ends');
  if (i !== end) fail('could not be read');
  return first;
}
