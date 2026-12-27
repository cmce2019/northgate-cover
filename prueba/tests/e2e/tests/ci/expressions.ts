/*
 * The expressions of a workflow that our tests can judge, read without running them as code. Everything else is an error, also where GitHub
 * would answer in another way than JavaScript: a wrong value could hide a wrong workflow.
 */
type Contexts = Record<string, unknown>;

/** A text, a name with its properties, a sign, or one character that nobody knows. */
const PARTS = /\s*('(?:[^']|'')*'|[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*|\d\w*|&&|\|\||==|!=|\.\*|[^\s])/y;
const NAME = /^[A-Za-z_]/;

const FUNCTIONS: Record<string, (...values: string[]) => unknown> = {
  format: (pattern, ...values) => pattern.replaceAll(/\{(\d+)\}/g, (_, index) => String(values[index])),
  startsWith: (value, start) => value.startsWith(start),
};

function partsOf(expression: string): string[] {
  return Array.from(expression.matchAll(new RegExp(PARTS, 'gy')), ([, part]) => part);
}

/** The value of one expression, without its `${{ }}`. `contexts` has every name that it may start with, for example `github`. */
export function valueOf(expression: string, contexts: Contexts): unknown {
  const parts = partsOf(expression);
  const unknown = (what: string): Error => new Error(`the tests cannot judge ${what} in the expression: ${expression}`);
  const next = (): string => parts.shift() ?? 'its end';
  const take = (part: string): void => {
    const found = next();
    if (found !== part) {
      throw unknown(found);
    }
  };

  const named = (name: string): unknown => {
    const [context, ...properties] = name.split('.');
    if (!Object.hasOwn(contexts, context)) {
      throw unknown(name);
    }
    return properties.reduce<unknown>((value, property) =>
      (typeof value === 'object' && value !== null && Object.hasOwn(value, property) ? (value as Contexts)[property] : ''), contexts[context]) ?? '';
  };

  const call = (name: string): unknown => {
    if (!Object.hasOwn(FUNCTIONS, name)) {
      throw unknown(name);
    }
    take('(');
    const values = [either()];
    while (parts[0] === ',') {
      take(',');
      values.push(either());
    }
    take(')');
    return FUNCTIONS[name](...values.map(String));
  };

  const single = (): unknown => {
    const part = next();
    if (part === '!') {
      return !single();
    }
    if (part === '(') {
      const value = either();
      take(')');
      return value;
    }
    if (part === 'true' || part === 'false') {
      return part === 'true';
    }
    if (part.length > 1 && part.startsWith(`'`)) {
      return part.slice(1, -1).replaceAll(`''`, `'`);
    }
    if (!NAME.test(part) || part === 'its end') {
      throw unknown(part);
    }
    return parts[0] === '(' ? call(part) : named(part);
  };

  const compared = (): unknown => {
    let value = single();
    while (parts[0] === '==' || parts[0] === '!=') {
      const sign = next();
      const other = single();
      const capitals = typeof value === 'string' && typeof other === 'string' && value !== other && value.toLowerCase() === other.toLowerCase();
      if (typeof value !== typeof other || typeof value === 'object' || capitals) {
        throw unknown(`${sign} of ${JSON.stringify(value)} and ${JSON.stringify(other)}`);
      }
      value = (value === other) === (sign === '==');
    }
    return value;
  };

  /** Reads the right side also when the left one decides, so nothing unknown hides there. */
  const joined = (sign: string, side: () => unknown, choose: (value: unknown, other: unknown) => unknown) => (): unknown => {
    let value = side();
    while (parts[0] === sign) {
      take(sign);
      value = choose(value, side());
    }
    return value;
  };
  const both = joined('&&', compared, (value, other) => value && other);
  const either = joined('||', both, (value, other) => value || other);

  const value = either();
  if (parts.length > 0) {
    throw unknown(parts[0]);
  }
  return value;
}
