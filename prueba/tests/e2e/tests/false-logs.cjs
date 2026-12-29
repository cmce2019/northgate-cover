/*
 * The false `docker` and `kubectl` of logs.spec.ts. They answer from FALSE_LOGS_STATE as the real ones do, also what surprises: without a filter
 * there are containers of other copies, a selector gives only 10 lines, and no pod is no error. An option or a command that they do not know ends
 * with 97. Each call is written to FALSE_LOGS_CALLS.
 */
const fs = require('node:fs');
const path = require('node:path');

const [program, ...args] = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(process.env.FALSE_LOGS_STATE, 'utf8'));

/** The files in logs/ while the script works, with their modes. */
function filesNow() {
  const names = fs.existsSync(state.logs) ? fs.readdirSync(state.logs) : [];
  return names.map((name) => ({name, mode: (fs.statSync(path.join(state.logs, name)).mode & 0o777).toString(8)}));
}

function write(stream, text) {
  let rest = Buffer.from(text);
  while (rest.length > 0) {
    try {
      rest = rest.subarray(fs.writeSync(stream, rest));
    } catch (error) {
      if (error.code !== 'EAGAIN') throw error;
    }
  }
}

function end(code, message = '') {
  if (message) write(2, `${message}\n`);
  process.exit(code);
}

const unknown = (what) => end(97, `The false ${program} does not know: ${what}`);

// After Ctrl-C the real ones do not die of the signal: `docker logs` ends with 0, as if the log were complete, and `kubectl logs` with 1. Tried
// on 2026-12-28 with docker 29.10.2 and kubectl 1.38.0. Before the call is written down, because a test then sends the signal.
if (args.includes('logs')) process.on('SIGINT', () => process.exit(program === 'docker' ? 0 : 1));

/** For ever, for the script. It ends when the script is gone, when the test has deleted its folder, and after a minute at the latest. */
function wait() {
  const [parent, start] = [process.ppid, Date.now()];
  setInterval(() => {
    if (process.ppid !== parent || !fs.existsSync(process.env.FALSE_LOGS_STATE) || Date.now() - start > 60_000) process.exit(96);
  }, 100);
}

/** `values` are the options with a value. `short` gives the long name of a letter. */
function parse(words, {values, flags, short}) {
  const options = {};
  const rest = [];
  for (let place = 0; place < words.length; place++) {
    const word = words[place];
    if (!word.startsWith('-')) {
      rest.push(word);
      continue;
    }
    const [, long, value] = /^--([^=]+)(?:=([\s\S]*))?$/.exec(word) ?? [];
    for (const name of long ? [long] : [...word.slice(1)].map((letter) => short[letter])) {
      if (!values.includes(name) && !flags.includes(name)) unknown(word);
      (options[name] ??= []).push(values.includes(name) ? value ?? words[++place] : value !== 'false');
    }
  }
  return {options, rest};
}

const last = (options, name) => options[name]?.at(-1);

/** What is on the console, each piece on its stream. Then the end of the program, or none when it hangs. */
function show({pieces, code = 0, error = '', hangs = false}, tail = 'all') {
  if (tail === 'all' || tail === '-1') {
    pieces.forEach(([stream, text]) => write(stream, text));
  } else {
    write(1, pieces.map(([, text]) => text).join('').split(/(?<=\n)/).slice(-Number(tail)).join(''));
  }
  if (hangs) wait();
  else end(code, error);
}

function fill(template, values, labels) {
  return template.replace(/\{\{\s*(.*?)\s*\}\}/g, (_, expression) => {
    const label = /^\.Label "([^"]+)"$/.exec(expression) ?? /^index \.Config\.Labels "([^"]+)"$/.exec(expression);
    return label ? labels[label[1]] ?? '' : values[expression] ?? unknown(`--format ${expression}`);
  }).replaceAll(String.raw`\t`, '\t').replaceAll(String.raw`\n`, '\n');
}

function listContainers(words) {
  const {containers, list = {}} = state.docker;
  const {options, rest} = parse(words, {
    values: ['filter', 'format'], flags: ['all', 'quiet', 'no-trunc'], short: {a: 'all', q: 'quiet', f: 'filter'},
  });
  if (rest.length) unknown(rest.join(' '));
  write(2, 'WARNING: a message of docker, not of a container\n');
  const fits = ({labels, status}) => (options.filter ?? []).every((filter) => {
    const [, kind, name, value] = /^(label|status)=([^=]+)(?:=([\s\S]*))?$/.exec(filter) ?? unknown(`--filter ${filter}`);
    return kind === 'status' ? status === name : name in labels && (value === undefined || labels[name] === value);
  });
  const shown = containers.filter((one) => (last(options, 'all') || one.status === 'running') && fits(one));
  const format = last(options, 'format') ?? (last(options, 'quiet') ? '{{.ID}}' : unknown('ps without --quiet and --format'));
  for (const {id, name, status, labels} of shown.slice(0, list.only)) {
    write(1, `${fill(format, {'.ID': last(options, 'no-trunc') ? id : id.slice(0, 12), '.Names': name, '.State': status}, labels)}\n`);
  }
  end(list.code ?? 0, list.error);
}

function docker() {
  const {containers, down} = state.docker;
  const [first, ...words] = args[0] === 'container' ? args.slice(1) : args;
  if (down) end(1, down);
  const find = (name) => containers.find(({id, name: own}) => id.startsWith(name) || own === name)
    ?? end(1, `Error response from daemon: No such container: ${name}`);
  if (first === 'ps' || (first === 'ls' && args[0] === 'container')) {
    listContainers(words);
  } else if (first === 'logs') {
    const {options, rest} = parse(words, {values: ['tail'], flags: [], short: {n: 'tail'}});
    if (rest.length !== 1) end(1, '"docker logs" requires exactly 1 argument.');
    show(find(rest[0]), last(options, 'tail'));
  } else if (first === 'inspect') {
    const {options, rest} = parse(words, {values: ['format'], flags: [], short: {f: 'format'}});
    const format = last(options, 'format') ?? unknown('inspect without --format');
    for (const {id, name, status, labels} of rest.map(find)) {
      write(1, `${fill(format, {'.Id': id, '.Name': `/${name}`, '.State.Status': status, '.State.Running': String(status === 'running')}, labels)}\n`);
    }
  } else if (first === 'info' || first === 'version') {
    write(1, 'false\n');
  } else {
    unknown(args.join(' '));
  }
}

/** The values at a path such as `.status.containerStatuses[?(@.name=="api")].containerID`. As in kubectl, a field that is not there is no error. */
function valuesAt(root, expression) {
  const steps = [...expression.matchAll(/\.(\w+)|\[(\*|\d+)\]|\[\?\(\s*@\.(\w+)\s*==\s*["'](.*?)["']\s*\)\]/g)];
  if (steps.map(([text]) => text).join('') !== expression) unknown(`jsonpath ${expression}`);
  return steps.reduce((values, [, field, index, key, wanted]) => values.flatMap((value) => {
    if (field) return value[field] === undefined ? [] : [value[field]];
    if (index === '*') return value;
    if (key) return value.filter((one) => one[key] === wanted);
    return value[Number(index)] ?? end(1, `error: error executing jsonpath: array index out of bounds: index ${index}, length ${value.length}`);
  }), [root]);
}

const asText = (value) => typeof value === 'object' ? JSON.stringify(value) : String(value);

/** A template of kubectl with ranges, paths and texts in quotes. */
function jsonpath(template, root) {
  const parts = template.match(/\{(?:"(?:\\.|[^"])*"|'[^']*'|[^{}])*\}|[^{}]+/g) ?? [];
  let place = 0;
  const block = (value) => {
    let text = '';
    while (place < parts.length) {
      const part = parts[place++];
      const inside = part.startsWith('{') ? part.slice(1, -1).trim() : undefined;
      if (inside === 'end') return text;
      if (inside === undefined) {
        text += part;
      } else if (inside.startsWith('range ')) {
        const start = place;
        const all = valuesAt(value, inside.slice('range '.length).trim());
        // Without a value its text is read too, to find its end.
        const texts = (all.length ? all : [{}]).map((one) => {
          place = start;
          return block(one);
        });
        text += all.length ? texts.join('') : '';
      } else if (/^["']/.test(inside)) {
        text += inside.slice(1, -1).replaceAll(String.raw`\t`, '\t').replaceAll(String.raw`\n`, '\n');
      } else {
        text += valuesAt(value, inside.replace(/^[$@]/, '')).map(asText).join(' ');
      }
    }
    return text;
  };
  return block(root);
}

/** A pod as Kubernetes describes it. One whose container has not started has no containerID, and one that nobody has placed yet no containers. */
const described = ({name, labels, status = 'running'}) => ({
  metadata: {name, labels, namespace: 'northgate'},
  spec: {containers: [{name: 'api'}]},
  status: {
    phase: ['creating', 'unplaced'].includes(status) ? 'Pending' : 'Running',
    ...(status === 'unplaced' ? {} : {containerStatuses: [{
      name: 'api', ready: status === 'running', started: status === 'running', restartCount: status === 'restarting' ? 4 : 0,
      state: status === 'running' ? {running: {}} : {waiting: {reason: status === 'creating' ? 'ContainerCreating' : 'CrashLoopBackOff'}},
      ...(status === 'creating' ? {} : {containerID: `containerd://${Buffer.from(name).toString('hex')}`}),
    }]}),
  },
});

function listPods(options, selected, namespace) {
  if (state.kubectl.hangs) {
    if ([undefined, '0'].includes(last(options, 'request-timeout'))) {
      wait();
      return;
    }
    end(1, 'Unable to connect to the server: context deadline exceeded');
  }
  const output = last(options, 'output') ?? '';
  const [, kind, template = ''] = /^(name|jsonpath|custom-columns)(?:=([\s\S]*))?$/.exec(output) ?? unknown(`--output ${output}`);
  if (selected.length === 0 && kind !== 'jsonpath') end(0, `No resources found in ${namespace} namespace.`);
  const items = selected.map(described);
  if (kind === 'name') {
    write(1, items.map(({metadata}) => `pod/${metadata.name}\n`).join(''));
  } else if (kind === 'jsonpath') {
    write(1, jsonpath(template, {items}));
  } else {
    const columns = template.split(',').map((column) => /^([^:]+):(.+)$/.exec(column) ?? unknown(output));
    const rows = items.map((item) => columns.map(([, , at]) => valuesAt(item, at).map(asText).join(',') || '<none>'));
    const header = last(options, 'no-headers') ? [] : [columns.map(([, name]) => name)];
    write(1, [...header, ...rows].map((row) => `${row.join('   ')}\n`).join(''));
  }
}

function showPod({name, status = 'running', ...console}, tail) {
  if (['creating', 'unplaced'].includes(status)) {
    end(1, `Error from server (BadRequest): container "api" in pod "${name}" is waiting to start: ContainerCreating`);
  }
  show(console, tail);
}

function kubectl() {
  const {pods, down} = state.kubectl;
  const {options, rest: [command, ...rest]} = parse(args, {
    values: ['kubeconfig', 'context', 'namespace', 'request-timeout', 'output', 'selector', 'container', 'tail'],
    flags: ['no-headers'], short: {n: 'namespace', o: 'output', l: 'selector', c: 'container'},
  });
  const access = last(options, 'kubeconfig') ?? process.env.KUBECONFIG ?? path.join(process.env.HOME, '.kube/config');
  if (!fs.existsSync(access)) end(1, `error: stat ${access}: no such file or directory`);
  const ours = fs.realpathSync(access) === state.access;
  const context = last(options, 'context') ?? 'kind-northgate-dev';
  if (ours && context !== 'kind-northgate-dev') end(1, `error: context "${context}" does not exist`);
  if (ours && down) end(1, down);
  write(2, 'Warning: a message of kubectl, not of a pod\n');
  // Every other file is the cluster of the person, which also has an API.
  const there = ours ? pods : [{name: 'personal', labels: {'app.kubernetes.io/name': 'api'}, pieces: [[1, 'LINE OF ANOTHER CLUSTER\n']]}];
  const namespace = last(options, 'namespace') ?? 'default';
  const visible = namespace === 'northgate' ? there : [];
  const selector = last(options, 'selector');
  const selected = visible.filter(({labels}) => !selector || selector.split(',').every((part) => {
    const [, name, value] = /^([^=!\s]+)==?([^=\s]+)$/.exec(part) ?? unknown(`--selector ${selector}`);
    return labels[name] === value;
  }));
  if (command === 'get' && ['pod', 'pods', 'po'].includes(rest[0]) && rest.length === 1) {
    listPods(options, selected, namespace);
  } else if (command === 'logs' && rest.length === 1 && !selector) {
    const container = last(options, 'container') ?? 'api';
    if (container !== 'api') end(1, `error: container ${container} is not valid`);
    const name = rest[0].replace(/^pods?\//, '');
    showPod(visible.find((pod) => pod.name === name) ?? end(1, `Error from server (NotFound): pods "${name}" not found`), last(options, 'tail'));
  } else if (command === 'logs' && rest.length === 0 && selector) {
    write(1, selected.flatMap(({pieces}) => pieces.map(([, text]) => text).join('').split(/(?<=\n)/).slice(-Number(last(options, 'tail') ?? 10))).join(''));
  } else {
    unknown(args.join(' '));
  }
}

fs.appendFileSync(process.env.FALSE_LOGS_CALLS, `${JSON.stringify({program, args, files: filesNow()})}\n`);
({docker, kubectl})[program]();
