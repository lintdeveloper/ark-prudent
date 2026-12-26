import { z } from 'zod';

/**
 * The largest JSON body, in bytes, that a request schema accepts (ARK-39). It is what each route's
 * body limit is checked against, so a limit can never refuse a body its contract allows.
 *
 * Every text character is counted at 3 bytes: the most a printable character costs on the wire (a
 * BMP character in UTF-8 is at most 3 bytes; an escaped newline or quote is 2; a character outside
 * the BMP is 4 bytes but counts as 2 towards a schema's `max`). A field with no bound (a string
 * with no maximum, an array with no maximum, a record) makes the body unbounded and throws, naming
 * the field: such a field needs a bound before any limit can be argued from the contract.
 */
export function maxJsonBodyBytes(schema: z.ZodType): number {
  const root = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json;
  return size(root, '$', root);
}

type Json = { [k: string]: unknown };

/** Strings whose length the JSON Schema states only as a format. */
const FIXED_FORMATS: Record<string, number> = { date: 10, uuid: 36, email: 254 };

const BYTES_PER_CHAR = 3;
const NUMBER_BYTES = 24;

function size(node: Json, path: string, root: Json): number {
  if (typeof node.$ref === 'string') {
    const name = node.$ref.replace(/^#\/\$defs\//, '');
    const defs = (root.$defs ?? {}) as Record<string, Json>;
    if (!defs[name]) throw new Error(`${path}: unresolved ${node.$ref}`);
    return size(defs[name], path, root);
  }
  const alternatives = (node.anyOf ?? node.oneOf) as Json[] | undefined;
  if (alternatives) return Math.max(...alternatives.map((a) => size(a, path, root)));
  if (Array.isArray(node.enum))
    return Math.max(...node.enum.map((v) => JSON.stringify(v).length * BYTES_PER_CHAR));
  if ('const' in node) return JSON.stringify(node.const).length * BYTES_PER_CHAR;
  if (Array.isArray(node.type))
    return Math.max(...node.type.map((type: unknown) => size({ ...node, type }, path, root)));
  switch (node.type) {
    case 'string': {
      if (typeof node.maxLength === 'number') return node.maxLength * BYTES_PER_CHAR + 2;
      if (typeof node.pattern === 'string') return patternBytes(node.pattern, path) + 2;
      const fixed = typeof node.format === 'string' ? FIXED_FORMATS[node.format] : undefined;
      if (fixed !== undefined) return fixed + 2;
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
        (n, [key, value]) => n + JSON.stringify(key).length + 2 + size(value, `${path}.${key}`, root),
        2,
      );
    }
    default:
      throw new Error(`${path}: a value of no stated shape (${JSON.stringify(node).slice(0, 80)})`);
  }
}

/**
 * The most bytes a string matching an anchored pattern can have. It understands what the contracts
 * use (literals, escapes, classes, groups, alternation, `?` and `{m,n}`) and throws on anything that
 * leaves the length open (`*`, `+`, `{m,}`) or that it does not understand: a guess here would be
 * a limit nobody can defend.
 */
export function patternBytes(pattern: string, path = '$'): number {
  if (!pattern.startsWith('^') || !pattern.endsWith('$') || pattern.endsWith('\\$'))
    throw new Error(`${path}: the pattern ${pattern} is not anchored at both ends`);
  let i = 1;
  const end = pattern.length - 1;
  const fail = (why: string): never => {
    throw new Error(`${path}: the pattern ${pattern} ${why}`);
  };
  // alternation := sequence ('|' sequence)*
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
      const close = pattern.indexOf(']', i + 2);
      if (close < 0) fail('has an unclosed class');
      const negated = pattern[i + 1] === '^';
      i = close + 1;
      return negated ? BYTES_PER_CHAR : 1;
    }
    if (c === '\\') {
      const e = pattern[i + 1];
      i += 2;
      return e === 'd' || e === 'w' || e === 's' || /[^A-Za-z0-9]/.test(e ?? '') ? 1 : fail(`uses \\${e}`);
    }
    if (c === '.') {
      i++;
      return BYTES_PER_CHAR;
    }
    if ('*+?{}'.includes(c)) fail(`has a stray ${c}`);
    i++;
    return Buffer.byteLength(c);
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
  const max = alternation();
  if (i !== end) fail('could not be read');
  return max;
}
