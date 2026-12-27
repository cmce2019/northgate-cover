/*
 * The expressions of a workflow that our tests can judge, read without running them as code. Everything else is an error, also where GitHub
 * would answer in another way than JavaScript: a wrong value could hide a wrong workflow.
 */
type Contexts = Record<string, unknown>;

/** A text, a name with its properties, a sign, or one character that nobody knows. */
const PARTS = /\s*('(?:[^']|'')*'|[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*|\d\w*|&&|\|\||==|!=|\.\*|[^\s])/y;
const NAME = /^[A-Za-z_]/;

/** GitHub ignores capitals. Where they decide the answer, the tests cannot judge. */
const same = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();

/** `undefined` is a call that the tests cannot judge. */
const FUNCTIONS: Record<string, (...values: string[]) => string | boolean | undefined> = {
  format(pattern, ...values) {
    const INDEX = /\{(\d+)\}/g;
    // What is left may have no brace and no index without a value: GitHub refuses them, or reads two braces as one.
    const right = pattern.split(/\{\d+\}/).every((part) => !/[{}]/.test(part))
      && Array.from(pattern.matchAll(INDEX)).every(([, index]) => Number(index) < values.length);
    return right && values.length > 0 ? pattern.replaceAll(INDEX, (_, index) => values[index]) : undefined;
  },
  startsWith(value, start, ...more) {
    if (start === undefined || more.length > 0) {
      return undefined;
    }
    const found = value.startsWith(start);
    return !found && same(value.slice(0, start.length), start) ? undefined : found;
  },
};

/** How a run ends, which only the test knows. So they have a value only if the contexts of the test have a function with this name. */
const OF_THE_RUN = ['success', 'failure', 'always', 'cancelled'];

/** GitHub always gives each first name of these, so one that the test does not give is not empty there. */
const COMPLETE = ['github', 'runner'];

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

function partsOf(expression: string): string[] {
  return Array.from(expression.matchAll(new RegExp(PARTS, 'gy')), ([, part]) => part);
}

/** The value of one expression, without its `${{ }}`. `contexts` has every name that it may start with, for example `github`. */
export function valueOf(expression: string, contexts: Contexts): string {
  const parts = partsOf(expression);
  const unknown = (what: string): Error => new Error(`the tests cannot judge ${what} in the expression: ${expression}`);
  const next = (): string => parts.shift() ?? 'its end';
  /** The names of the objects and lists that were read, for the message. */
  const names = new Map<object, string>();
  /** What is missing is empty. */
  const textOf = (value: unknown): string => {
    if (isObject(value)) {
      throw unknown(`${names.get(value)} as a text`);
    }
    return String(value ?? '');
  };
  const take = (part: string): void => {
    const found = next();
    if (found !== part) {
      throw unknown(found);
    }
  };

  const named = (name: string): unknown => {
    const [context, ...properties] = name.split('.');
    // A function is only right with brackets.
    if (!Object.hasOwn(contexts, context) || typeof contexts[context] === 'function') {
      throw unknown(name);
    }
    const found = properties.reduce<unknown>((value, property, index) => {
      const keys = isObject(value) ? Object.keys(value) : [];
      if (keys.includes(property) && !Array.isArray(value)) {
        return (value as Contexts)[property];
      }
      if (Array.isArray(value) || keys.some((key) => same(key, property)) || (index === 0 && COMPLETE.includes(context))) {
        throw unknown(name);
      }
      return undefined;
    }, contexts[context]) ?? undefined;
    if (isObject(found)) {
      names.set(found, name);
    }
    return found;
  };

  const callOfTheRun = (name: string, given: () => boolean): boolean => {
    take('(');
    if (parts.length > 0 && parts[0] !== ')') {
      throw unknown(`${name} with a value`);
    }
    take(')');
    return given();
  };

  const call = (name: string): unknown => {
    const given = OF_THE_RUN.includes(name) && Object.hasOwn(contexts, name) ? contexts[name] : undefined;
    if (typeof given === 'function') {
      return callOfTheRun(name, given as () => boolean);
    }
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
    const value = FUNCTIONS[name](...values.map(textOf));
    if (value === undefined) {
      throw unknown(`${name} with these values`);
    }
    return value;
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
      // A missing name is equal to '' and to another missing one. For GitHub it is equal to '0' too, so nothing else can be judged.
      const empty = (value ?? '') === '' && (other ?? '') === '';
      const capitals = typeof value === 'string' && typeof other === 'string' && value !== other && same(value, other);
      if (!empty && (typeof value !== typeof other || isObject(value) || capitals)) {
        throw unknown(sign);
      }
      value = (empty || value === other) === (sign === '==');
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
  return textOf(value);
}
