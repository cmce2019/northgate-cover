/*
 * The answer of the false kubectl to `--output go-template=...`: the part of the language that a question to one object needs. As in the real
 * one, what is missing is `<no value>`, and so is a field of it.
 */
const FUNCTIONS = {
  eq: (first, ...others) => others.some((other) => same(first, other)),
  ne: (first, second) => !same(first, second),
  not: (value) => !isTrue(value),
  len: (value) => (typeof value === 'string' || Array.isArray(value) ? value.length : Object.keys(value).length),
  index: (value, ...keys) => keys.reduce((from, key) => (from === undefined ? fail('index of untyped nil') : from[key]), value),
  base64decode: (value) => (typeof value === 'string' ? Buffer.from(value, 'base64').toString('utf8') : fail('wrong type for value; expected string')),
  print: (...values) => values.map(textOf).join(''),
  println: (...values) => `${values.map(textOf).join(' ')}\n`,
  printf: (format, ...values) => format.replace(/%([svqd%])/g, (_, kind) => (kind === '%' ? '%' : kind === 'q' ? JSON.stringify(textOf(values.shift())) : textOf(values.shift()))),
};
const same = (a, b) => a === b;
const isTrue = (value) => (Array.isArray(value) ? value.length > 0 : value !== null && typeof value === 'object' ? Object.keys(value).length > 0 : Boolean(value));
const textOf = (value) => (value === undefined || value === null ? '<no value>'
  : Array.isArray(value) ? `[${value.map(textOf).join(' ')}]`
    : typeof value === 'object' ? `map[${Object.keys(value).sort().map((key) => `${key}:${textOf(value[key])}`).join(' ')}]` : String(value));
const fail = (text) => { throw new Error(`error: error executing template: ${text}`); };

const wordsOf = (text) => text.match(/"(?:\\.|[^"\\])*"|`[^`]*`|:=|\)(?:\.[\w.]+)?|[(,|=]|[^\s(),|=:"`]+/g) ?? [];

/** The value of an action such as `or (eq .status "Failed") .isBad`. */
function valueOf(words, scope) {
  let last;
  for (const command of split(words, '|')) {
    last = run(command, scope, last);
  }
  return last?.value;
}

function split(words, sign) {
  let [depth, parts] = [0, [[]]];
  for (const word of words) {
    depth += word === '(' ? 1 : word.startsWith(')') ? -1 : 0;
    if (word === sign && depth === 0) parts.push([]);
    else parts.at(-1).push(word);
  }
  return parts;
}

function run(words, scope, piped) {
  const rest = [...words];
  const operand = () => {
    const word = rest.shift();
    if (word === '(') {
      let [depth, end] = [1, 0];
      while (depth > 0) {
        const next = rest[end] ?? fail('unclosed left paren');
        depth += next === '(' ? 1 : next.startsWith(')') ? -1 : 0;
        end += 1;
      }
      const inner = rest.splice(0, end);
      return field(valueOf(inner.slice(0, -1), scope), inner.at(-1).slice(1));
    }
    if (/^["`]/.test(word)) return word.startsWith('"') ? JSON.parse(word) : word.slice(1, -1);
    if (/^-?\d+$/.test(word)) return Number(word);
    if (word === 'true' || word === 'false') return word === 'true';
    if (word === 'nil') return undefined;
    if (word.startsWith('$')) {
      const [, name, path] = /^(\$\w*)(.*)$/.exec(word);
      return field(scope.variables[name], path);
    }
    if (word.startsWith('.')) return field(scope.dot, word);
    return fail(`the false kubectl does not know "${word}"`);
  };
  const [name] = rest;
  if (name in FUNCTIONS || name === 'and' || name === 'or') {
    rest.shift();
    const values = [];
    while (rest.length > 0) values.push(operand());
    if (piped) values.push(piped.value);
    if (name === 'and') return {value: values.every(isTrue) ? values.at(-1) : values.find((value) => !isTrue(value))};
    if (name === 'or') return {value: values.find(isTrue) ?? values.at(-1)};
    return {value: FUNCTIONS[name](...values)};
  }
  return {value: operand()};
}

const field = (value, path) => path.split('.').filter(Boolean).reduce((from, key) => from?.[key], value);

/** The parts of a template: a text, or an action with what is inside it. */
function parse(template) {
  const tokens = template.replace(/\s*{{- /g, '{{').replace(/ -}}\s*/g, '}}').split(/({{(?:"(?:\\.|[^"\\])*"|`[^`]*`|(?!}}).)*}})/gs).filter(Boolean);
  const list = (ends) => {
    const nodes = [];
    while (tokens.length > 0) {
      const token = tokens.shift();
      if (!token.startsWith('{{')) {
        nodes.push({text: token});
        continue;
      }
      const words = wordsOf(token.slice(2, -2));
      const [word] = words;
      if (ends.includes(word)) return {nodes, end: words};
      if (/^\/\*/.test(token.slice(2).trim())) continue;
      if (!['range', 'if', 'with'].includes(word)) {
        nodes.push({words});
        continue;
      }
      nodes.push(block(word, words.slice(1)));
    }
    if (ends.length > 0) fail('unexpected EOF');
    return {nodes};
  };
  const block = (kind, words) => {
    const body = list(['end', 'else']);
    let otherwise = [];
    if (body.end[0] === 'else') otherwise = body.end.length > 1 ? [block(body.end[1], body.end.slice(2))] : list(['end']).nodes;
    return {kind, words, body: body.nodes, otherwise};
  };
  return list([]).nodes;
}

function show(nodes, scope) {
  return nodes.map(({text, kind, words, body, otherwise}) => {
    if (text !== undefined) return text;
    const at = words.findIndex((word) => word === ':=' || word === '=');
    const names = at === -1 ? [] : words.slice(0, at).filter((word) => word !== ',');
    const value = valueOf(words.slice(at + 1), scope);
    if (kind === undefined) {
      if (names.length === 0) return textOf(value);
      scope.variables[names[0]] = value;
      return '';
    }
    const inside = (dot, variables = {}) => show(body, {dot, variables: Object.assign(Object.create(scope.variables), variables)});
    if (!isTrue(value)) return show(otherwise, scope);
    if (kind === 'if') return inside(scope.dot, names.length > 0 ? {[names[0]]: value} : {});
    if (kind === 'with') return inside(value, names.length > 0 ? {[names[0]]: value} : {});
    return Object.entries(value).map(([key, one]) => inside(one, names.length === 2 ? {[names[0]]: Array.isArray(value) ? Number(key) : key, [names[1]]: one}
      : names.length === 1 ? {[names[0]]: one} : {})).join('');
  }).join('');
}

/** The answer of kubectl to a go-template about this object. */
module.exports = {goTemplate: (template, object) => show(parse(template), {dot: object, variables: {$: object}})};
