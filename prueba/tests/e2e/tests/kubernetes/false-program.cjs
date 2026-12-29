/*
 * docker, kind, kubectl and helm for script.spec.ts, with a `sed` that can wait and then does the work of the real one, and also git for
 * environment.spec.ts. The name of the file that starts it says which one it is. FAKE_STATE is a folder with what "runs": node.json is the
 * container of the node, cluster.json what is in the cluster, and remote.json the branches on the server of Git. Every call is written down,
 * with the file of the ID as it was at that moment.
 *
 * FAKE_AT is an expression for one call that goes wrong: with FAKE_DO=fail it ends with an error, with FAKE_DO=hold it waits until the test
 * ends it or lets it go on. FAKE_WHEN says if that is before or after the call did its work. FAKE_TIMES is how many of these calls fail, or
 * all of them without it, and each one that fails needs FAKE_SECONDS of the clock.
 *
 * modes.json says what is different in this Docker: see `Modes` in false-machine.ts.
 *
 * `git` reads all FAKE_… from git.json, next to the program: a script asks the server of Git with none of the variables of this machine. Then
 * questions.txt gets the variables and the folder of that question.
 *
 * With FAKE_SCRIPT=aks.sh there are two clusters, and false-aks.cjs is their kubectl.
 *
 * others.json has the nodes of other clusters on the same Docker: see `Other` in false-machine.ts. Docker finds each by its own name, ID and label,
 * and a script that uses the wrong one changes it there.
 */
const {spawnSync} = require('node:child_process');
const {appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, writeSync} = require('node:fs');
const {createHash} = require('node:crypto');
const {basename, dirname, join} = require('node:path');
const {look, now} = require('./false-state.cjs');
const {goTemplate} = require('./false-template.cjs');
const {jsonpath, REFRESHED, shownApplication, statusNow} = require('./false-argocd.cjs');
const falseAks = require('./false-aks.cjs');

const program = basename(process.argv[1]);
const settings = program === 'git' ? JSON.parse(readFileSync(join(dirname(process.argv[1]), 'git.json'), 'utf8')) : process.env;
const {FAKE_STATE: folder, FAKE_RUN: run, FAKE_ID: idFile, FAKE_AT: at, FAKE_DO: what, FAKE_WHEN: when, FAKE_TIMES, FAKE_SECONDS, FAKE_NAME: NAME, FAKE_GIT, FAKE_SCRIPT} = settings;
const isAks = FAKE_SCRIPT === 'aks.sh';
const NODE = `${NAME}-control-plane`;
/** A test that is killed cannot let a program go on, so it ends by itself. */
const LONGEST_HOLD = 90_000;

const args = process.argv.slice(2);
const load = (file) => JSON.parse(readFileSync(join(folder, file), 'utf8'));
const save = (file, value) => writeFileSync(join(folder, file), JSON.stringify(value));
const say = (text) => process.stdout.write(`${text}\n`);
const end = (code, text) => {
  if (text) process.stderr.write(`${text}\n`);
  process.exit(code);
};

appendFileSync(join(folder, 'pids.txt'), `${process.pid}\n`);
// Only the question to the server is false. Everything else is about the copy of the checkout, which is a real one.
if (program === 'git' && !args.includes('ls-remote')) {
  const {status} = spawnSync(FAKE_GIT, args, {stdio: 'inherit'});
  process.exit(status ?? 1);
}

// The words without the options and their values.
const WITH_VALUE = {
  docker: ['--format', '-f', '--filter', '--label', '--tag', '-t', '--time', '--timeout', '--type'],
  kind: ['--name', '-n', '--kubeconfig', '--config', '--image', '--wait'],
  kubectl: ['--kubeconfig', '--context', '--namespace', '-n', '--output', '-o', '--selector', '-l', '--filename', '-f', '--timeout', '--container', '-c', '--raw', '--tail',
    '--since', '--request-timeout', '--field-selector', '--type', '--patch', '-p', '--patch-file', '--for'],
  helm: ['--kubeconfig', '--kube-context', '--namespace', '-n', '--values', '-f', '--timeout', '--version'],
  git: ['-C', '-c', '--upload-pack', '--sort'],
}[program] ?? [];
if (isAks && program === 'kubectl') WITH_VALUE.push(...falseAks.WITH_VALUE);
const words = args.filter((arg, i) => !arg.startsWith('-') && !WITH_VALUE.includes(args[i - 1]));
const options = (...names) => args.flatMap((arg, i) => {
  if (names.includes(arg)) return [args[i + 1]];
  const name = names.find((one) => arg.startsWith(`${one}=`));
  return name ? [arg.slice(name.length + 1)] : [];
});
const option = (...names) => options(...names)[0];
const has = (...all) => all.every((word) => args.includes(word));
const isQuiet = args.some((arg) => arg === '--quiet' || /^-[a-z]*q[a-z]*$/.test(arg));

const isFromInput = options('--config', '--filename', '-f', '--patch-file').some((file) => ['-', '/dev/stdin'].includes(file))
  || (isAks && options('--from-file', '--from-env-file', '--kubeconfig').some((file) => /(^|=)(-|\/dev\/stdin)$/.test(file)));
const input = isFromInput && program !== 'docker' ? readFileSync(0, 'utf8') : '';
const isSecret = /kind["']?:\s*["']?Secret\b/.test(input);
const aks = isAks ? falseAks({args, words, option, options, has, input, load, save, say, end, skip: (seconds) => skip(seconds), selects, needCluster, folder, run, name: NAME, program}) : undefined;
const marks = ['kubectl', 'helm'].includes(program) ? aks?.marks() : undefined;
const line = [program, ...args, ...(marks ?? (isSecret ? ['<Secret>'] : []))].join(' ');
appendFileSync(join(folder, 'calls.txt'), `${JSON.stringify({
  run, program, args, host: process.env.DOCKER_HOST, context: process.env.DOCKER_CONTEXT, access: process.env.KUBECONFIG ?? '', id: existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : null, marks,
})}\n`);

if (input !== '' && !isSecret && !isAks && program === 'kubectl') {
  appendFileSync(join(folder, 'inputs.txt'), `${JSON.stringify({run, args, input})}\n`);
}

const isDockerGone = () => existsSync(join(folder, 'docker-gone'));
function needDocker() {
  if (isDockerGone()) end(1, 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?');
}
function needCluster() {
  const access = option('--kubeconfig') ?? process.env.KUBECONFIG;
  const {node, state} = look(folder);
  if (isDockerGone() || state !== 'running' || node.removal || !access || !existsSync(access)) {
    end(1, 'The connection to the server 127.0.0.1:6443 was refused - did you specify the right host or port?');
  }
}

/** The clock of false-clock.sh goes on for everybody while this program waits, so a wait of some seconds is short here. */
const skip = (seconds) => appendFileSync(join(folder, 'skipped.txt'), `${run} ${seconds * 100}\n`);

const refusesSecondRemoval = `Error response from daemon: removal of container ${NODE} is already in progress`;

/** Docker removes the node at once, or goes on with it by itself, whoever asked for it. */
function remove(node) {
  const {removal, nextNode} = load('modes.json');
  save('node.json', removal ? {...node, removal: {...removal, start: now(folder)}} : nextNode ? {...nextNode, appears: {after: 0}} : null);
}

async function untilRemoved() {
  while (look(folder).node?.removal) {
    await new Promise((done) => setTimeout(done, 50));
    skip(0.5);
  }
}

/** The template of an answer of Docker, with the few fields that say something about a node or an image. */
function shown(template, fields) {
  const text = template.replace(/^table /, '').replaceAll('\\n', '\n').replaceAll('\\t', '\t')
    .replace(/{{-?\s*range (?:\$\w+(?:, \$\w+)? := )?\.Mounts\s*-?}}(.*?){{-?\s*end\s*-?}}/gs, (_, body) => fields.Mounts.map((mount) => shown(body, mount)).join(''))
    .replace(/{{-?\s*range \(?index \.HostConfig\.PortBindings "30080\/tcp"\)?\s*-?}}(.*?){{-?\s*end\s*-?}}/gs, (_, body) => shown(body, {HostIp: '127.0.0.1', HostPort: fields.port}))
    .replace(/{{\s*\(?index \(index \.(?:HostConfig\.PortBindings|NetworkSettings\.Ports) "30080\/tcp"\) 0\)?\.HostPort\s*}}/g, () => String(fields.port))
    .replace(/{{\s*(json )?\.([\w.]+)\s*}}/g, (all, json, name) => {
      const value = name.split('.').reduce((from, key) => from?.[key], fields);
      return value === undefined ? all : json ? JSON.stringify(value) : String(value);
    });
  if (text.includes('{{')) end(64, `The false docker does not know a part of the template ${template}`);
  return text;
}

/** The address of the active context, which another terminal can change: each question takes the next one. It needs no Docker. */
function context() {
  const {contexts, ...modes} = load('modes.json');
  if (words[1] !== 'inspect' || !contexts?.length) end(1, 'the false docker has no context');
  if (contexts.length > 1) save('modes.json', {...modes, contexts: contexts.slice(1)});
  const all = {Name: 'colima', Endpoints: {docker: {Host: contexts[0]}}};
  const format = option('--format', '-f');
  say(format === undefined ? JSON.stringify([all]) : shown(format, all));
}

const others = () => (existsSync(join(folder, 'others.json')) ? load('others.json') : []);
const changeOther = (other, change) => save('others.json', others().flatMap((one) => (one.id !== other.id ? [one] : change ? [{...one, ...change}] : [])));

/** What Docker does with the nodes and images of the other clusters. True when the call was for one of them and needs no more. */
function dockerOfOthers(command, target) {
  const filters = options('--filter', '-f').map((filter) => [filter.slice(0, filter.indexOf('=')), filter.slice(filter.indexOf('=') + 1)]);
  const nodeOf = (one) => `${one.name}-control-plane`;
  const stateOf = (one) => (one.isRunning ? 'running' : 'exited');
  if (['ps', 'ls', 'list'].includes(command) && words[0] !== 'image') {
    const isAll = has('--all') || args.some((arg) => /^-[a-z]*a[a-z]*$/.test(arg));
    // As Docker does it: an expression that fits any part of the name, with or without its slash.
    const fits = (one) => filters.every(([key, value]) => key !== 'name' || [nodeOf(one), `/${nodeOf(one)}`].some((name) => new RegExp(value).test(name)))
      && filters.every(([key, value]) => key !== 'status' || value === stateOf(one));
    others().filter((one) => (isAll || one.isRunning) && fits(one)).forEach((one) => {
      const ID = has('--no-trunc') ? one.id : one.id.slice(0, 12);
      say(isQuiet ? ID : shown(option('--format') ?? '{{.ID}} {{.Names}}', {ID, Names: nodeOf(one), State: stateOf(one), Status: STATUS[stateOf(one)]}));
    });
    return false;
  }
  if (command === 'images' || (command === 'image' && ['ls', 'list'].includes(words[1]))) {
    for (const {name, images} of others()) {
      if (filters.every(([key, value]) => key !== 'label' || ['northgate.cluster', `northgate.cluster=${name}`].includes(value)) && !filters.some(([key]) => key === 'dangling')) {
        images.forEach((image) => say(isQuiet ? idOf(image) : image));
      }
    }
    return false;
  }
  if (command === 'rmi' || (command === 'image' && ['rm', 'prune'].includes(words[1]))) {
    others().forEach((one) => changeOther(one, {images: one.images.filter((image) => !args.includes(image) && !args.includes(idOf(image)))}));
    return false;
  }
  const other = ['inspect', 'restart', 'start', 'stop', 'rm'].includes(command) && others().find((one) => target === nodeOf(one) || (target?.length >= 12 && one.id.startsWith(target)));
  if (!other) return false;
  if (command === 'inspect') {
    say(shown(option('--format', '-f') ?? '{{.Id}}', {
      Id: other.id, Name: `/${nodeOf(other)}`, port: other.port, State: {Running: other.isRunning, Status: stateOf(other)}, Mounts: ['/var', other.mark].map((Destination) => ({Destination})),
    }));
  } else {
    changeOther(other, command === 'rm' ? undefined : {isRunning: command !== 'stop'});
  }
  return true;
}

function docker() {
  if (words[0] === 'context') return context();
  needDocker();
  if (dockerOfOthers(...(words[0] === 'container' ? words.slice(1) : words))) return;
  const {node, state} = look(folder);
  const modes = load('modes.json');
  const filters = options('--filter');
  const fields = node && {
    Id: node.id, ID: has('--no-trunc') ? node.id : node.id.slice(0, 12), Name: `/${NODE}`, Names: NODE, port: node.port,
    // Docker gives them in any order.
    Mounts: [node.try, '/var', '/lib/modules', node.mark].filter(Boolean).map((Destination) => ({Destination, Source: '/dev/null', RW: false})),
  };
  const [command, target] = words[0] === 'container' ? words.slice(1) : words;
  const isFound = node && (target === NODE || (target?.length >= 12 && node.id.startsWith(target)));
  if (command === 'inspect' && modes.inspectSeconds) skip(modes.inspectSeconds);
  if (command === 'info') {
    const MemTotal = Number(readFileSync(join(folder, 'memory.txt'), 'utf8'));
    say(shown(option('--format', '-f') ?? 'Total Memory: {{.MemTotal}}', {MemTotal}));
  } else if (command === 'inspect') {
    // A question that fails has an empty line as its answer.
    if (modes.inspectFails || !isFound) say('');
    if (modes.inspectFails) end(1, `Error response from daemon: the false docker cannot describe ${target}`);
    if (!isFound) end(1, words[0] === 'container' ? `Error response from daemon: No such container: ${target}` : `error: no such object: ${target}`);
    const all = {...fields, State: {Running: node.isRunning, Status: state}};
    const format = option('--format', '-f');
    const port = {'30080/tcp': [{HostIp: '127.0.0.1', HostPort: String(node.port)}]};
    say(format === undefined ? JSON.stringify([{...all, HostConfig: {PortBindings: port}, NetworkSettings: {Ports: node.isRunning ? port : {}}}]) : shown(format, all));
  } else if (command === 'port') {
    if (!node?.isRunning) end(1, `Error: No such container: ${NODE}`);
    say(`127.0.0.1:${node.port}`);
  } else if (command === 'ps' || command === 'ls' || command === 'list') {
    // The list says `dead` as soon as Docker removes the files of a node, and `inspect` still says `removing`.
    const shownState = state === 'removing' ? 'dead' : state;
    const isShown = node && (node.isRunning || has('--all') || args.some((arg) => /^-[a-z]*a[a-z]*$/.test(arg)))
      && filters.every((filter) => !filter.startsWith('status=') || filter === `status=${shownState}`);
    if (isShown) say(isQuiet ? fields.ID : shown(option('--format') ?? '{{.ID}} {{.Names}}', {...fields, State: shownState, Status: STATUS[shownState]}));
    if (isShown && modes.isGoneAfterPs) save('node.json', null);
    const saved = load('node.json');
    if (saved?.appears && saved.appears.start === undefined) save('node.json', {...saved, appears: {...saved.appears, start: now(folder)}});
  } else if (['restart', 'start', 'stop', 'rm'].includes(command)) {
    if (!isFound) end(1, `Error response from daemon: No such container: ${target}`);
    if (node.removal) end(1, command === 'rm' ? refusesSecondRemoval : `Error response from daemon: Cannot restart container ${NODE}: container is marked for removal and cannot be started`);
    if (command === 'rm') {
      save('cluster.json', EMPTY_CLUSTER);
      return remove(node);
    }
    // Only a start makes Docker listen at the port again.
    const isPublished = command === 'restart' || (command === 'start' && (!node.isRunning || node.isPublished));
    save('node.json', {...node, isRunning: command !== 'stop', isPublished});
  } else if (command === 'pull') {
    save('modes.json', {...modes, hasNoNodeImage: false});
  } else if (command === 'image' && words[1] === 'inspect') {
    if (modes.hasNoNodeImage && words[2]?.startsWith('kindest/node')) end(1, `Error response from daemon: No such image: ${words[2]}`);
    say('[]');
  } else if (command === 'images' || (command === 'image' && ['ls', 'list'].includes(words[1]))) {
    // Docker shows only the images with the label of the cluster, or all of them without a filter.
    if (!filters.every((filter) => /label=/.test(filter) && filter.includes(NAME))) return;
    for (const image of load('images.json')) {
      const [Repository, Tag] = image.split(':');
      say(isQuiet ? idOf(image) : shown(option('--format') ?? '{{.Repository}}:{{.Tag}}', {Repository, Tag, ID: idOf(image)}));
    }
  } else if (command === 'rmi' || (command === 'image' && ['rm', 'prune'].includes(words[1]))) {
    save('images.json', load('images.json').filter((image) => !args.includes(image) && !args.includes(idOf(image)) && !(has('prune') && filters.length > 0)));
  } else if (command === 'build' || command === 'buildx') {
    if (options('--label').some((label) => label.includes(NAME))) save('images.json', [...new Set([...load('images.json'), ...options('--tag', '-t')])]);
  } else if (command !== 'version') {
    end(64, `The false docker does not know ${line}`);
  }
}
const STATUS = {running: 'Up 5 minutes', exited: 'Exited (137) 5 minutes ago', dead: 'Dead'};
const idOf = (image) => createHash('sha256').update(image).digest('hex').slice(0, 12);

const EMPTY_CLUSTER = {objects: {}, releases: []};

async function dockerEnds() {
  const [command] = words[0] === 'container' ? words.slice(1) : words;
  if (command === 'rm') await untilRemoved();
}

/** A kind that was killed leaves this file. Another one then does its work in Docker, and fails when it writes the access file. */
function needNoLock(access) {
  if (existsSync(`${access}.lock`)) end(1, `ERROR: failed to lock config file: open ${access}.lock: file exists`);
}

function writeAccess(mode) {
  const access = option('--kubeconfig') ?? process.env.KUBECONFIG;
  if (!access) end(1, 'this kind writes no ~/.kube/config');
  needNoLock(access);
  // As the real one, when somebody removed the folder.
  mkdirSync(dirname(access), {recursive: true});
  writeFileSync(access, isAks ? falseAks.accessOfKind(NAME) : 'apiVersion: v1\nkind: Config\n');
  // As any program would leave a file that others can read.
  chmodSync(access, mode);
}

function kind() {
  const {node, isNameFree} = look(folder);
  const [verb, noun] = words;
  if (verb === 'version' || has('--version')) return say('kind v0.33.0 go1.27.0 linux/arm64');
  needDocker();
  if (verb === 'get') {
    if (isAks && noun === 'kubeconfig') {
      if (!node) end(1, `ERROR: could not locate any control plane nodes for cluster named '${NAME}'`);
      const {server, inside} = falseAks.local(NAME);
      process.stdout.write(falseAks.accessOfKind(NAME).replace(server, has('--internal') ? inside : server));
    } else if (node || others().length > 0) [...(node ? [NAME] : []), ...others().map(({name}) => name)].forEach((name) => say(noun === 'nodes' ? `${name}-control-plane` : name));
    else process.stderr.write(`No kind ${noun} found.\n`);
  } else if (verb === 'delete' && others().some(({name}) => name === option('--name', '-n'))) {
    changeOther(others().find(({name}) => name === option('--name', '-n')));
  } else if (verb === 'delete') {
    if (node?.removal) end(1, `ERROR: failed to delete cluster "${NAME}": failed to delete nodes: command "docker rm -f -v ${NODE}" failed with error: exit status 1\n\nCommand Output: ${refusesSecondRemoval}`);
    if (node) remove(node);
    save('cluster.json', EMPTY_CLUSTER);
  } else if (verb === 'create') {
    if (node) end(1, `ERROR: failed to create cluster: node(s) already exist for a cluster with the name "${NAME}"`);
    if (!isNameFree) end(1, `ERROR: failed to create cluster: command "docker run --name ${NODE}" failed with error: exit status 125\n\nCommand Output: docker: Error response from daemon: Conflict. The container name "/${NODE}" is already in use by container.`);
    const file = option('--config');
    // Without a text, kind makes its usual node all the same.
    const configuration = input || (file && !['-', '/dev/stdin'].includes(file) ? readFileSync(file, 'utf8') : '');
    const created = {
      id: createHash('sha256').update(line + Date.now()).digest('hex'), isRunning: true, isPublished: true,
      mark: /containerPath:\s*["']?(\/northgate-checkout-[^\s"']+)/.exec(configuration)?.[1], port: Number(/hostPort:\s*(\d+)/.exec(configuration)?.[1]),
    };
    const {createRemovesItsNode, appearsAfter, isHalfMade} = load('modes.json');
    if (createRemovesItsNode) remove(created);
    else save('node.json', {...created, isHalfMade, appears: appearsAfter === undefined ? undefined : {after: appearsAfter}});
    save('cluster.json', EMPTY_CLUSTER);
  } else if (verb === 'export') {
    if (!node) end(1, `ERROR: could not locate any control plane nodes for cluster named '${NAME}'`);
    writeAccess(0o644);
  } else if (verb !== 'load') {
    end(64, `The false kind does not know ${line}`);
  }
}

/** Its access file is the last thing that kind writes, so one that was stopped leaves none. */
async function kindEnds() {
  await untilRemoved();
  if (words[0] === 'delete' && option('--kubeconfig')) needNoLock(option('--kubeconfig'));
  if (words[0] !== 'create') return;
  // As kind does while it works. A program whose terminal or pipe is gone ends here, and Docker makes the node all the same.
  writeSync(2, ' ✓ Preparing nodes\n');
  const {appears, ...made} = load('node.json') ?? {};
  if (appears) save('node.json', made);
  if (!look(folder).node) end(1, 'ERROR: failed to create cluster: the false kind removed its node');
  writeAccess(0o600);
}

/** Whether the labels are the ones of a selector, such as `owner=helm,status in (a,b)`. */
function selects(selector, labels) {
  return selector.split(/,(?![^(]*\))/).map((one) => one.trim()).every((one) => {
    const set = /^(\S+)\s+(in|notin)\s*\(([^)]*)\)$/.exec(one);
    if (set) return set[3].split(',').map((value) => value.trim()).includes(labels[set[1]]) === (set[2] === 'in');
    const [, key, sign, value] = /^([^=!]+)(==|=|!=)(.*)$/.exec(one) ?? end(64, `The false kubectl does not know the selector ${selector}`);
    return (labels[key] === value) === (sign !== '!=');
  });
}

function kubectl() {
  const [verb, noun = '', ...names] = words;
  if (verb === 'kustomize') return say('image: northgate-api:local');
  if (verb === 'version' && has('--client')) return say('Client Version: v1.37.0');
  needCluster();
  if (load('modes.json').isClusterSilent) {
    // The real one asks five times for the kinds of the API before its question, and without a limit it waits for ever.
    skip(5 * Number(/^(\d+)s$/.exec(option('--request-timeout') ?? '')?.[1] ?? 3600));
    end(1, 'Unable to connect to the server: net/http: request canceled (Client.Timeout exceeded while awaiting headers)');
  }
  const cluster = load('cluster.json');
  const namespace = option('--namespace', '-n') ?? 'default';
  const [output, selector] = [option('--output', '-o') ?? '', option('--selector', '-l')];
  const [type, name = names[0]] = noun.split('/');
  const isType = (...types) => types.some((one) => type === one || type === `${one}s`);
  const key = `${type.replace(/s$/, '')}/${name}`;
  const isRelease = (release) => release.namespace === namespace && (selector ? selects(selector, release.labels) : [name, ...names].includes(release.name));

  const isApplication = /^(application|app)s?(\.argoproj\.io)?$/.test(type);
  const isNodeReady = !look(folder).node.isHalfMade;

  if (isApplication && ['get', 'patch', 'annotate', 'wait'].includes(verb)) return application(verb, name, namespace, output);
  if (/^deploy(ment)?s?(\.apps)?$/.test(verb === 'rollout' ? names[0]?.split('/')[0] : type) && (verb === 'get' || noun === 'restart')) {
    return deployments(verb, namespace, output, verb === 'get' ? [noun, ...names] : names);
  }
  const accepts = /^(gateway|httproute|snippetsfilter|snippetspolic(?:y|ies))s?(?:\.|$)/.exec(type)?.[1];
  if (accepts && verb === 'get' && name) return say(shownAs(output, acceptedOrNot(accepts, name)));
  if (verb === 'wait' && isType('node') && !isNodeReady) {
    skip(Number(/^(\d+)s$/.exec(option('--timeout') ?? '30s')?.[1] ?? 60));
    end(1, `error: timed out waiting for the condition on nodes/${NODE}`);
  } else if (verb === 'get' && isType('node') && !isNodeReady) {
    say('False');
  } else if (args.some((arg) => arg.includes('/readyz') || arg.includes('/livez'))) {
    say('ok');
  } else if (verb === 'get' && isType('secret') && (selector || !name)) {
    cluster.releases.filter(isRelease).forEach((release) => say(output === 'name' ? `secret/${release.name}` : release.name));
  } else if (verb === 'get' && isType('secret') && !['', 'name'].includes(output)) {
    showSecret(cluster.secrets?.[name], name, namespace, output);
  } else if (verb === 'get' && isType('secret', 'configmap')) {
    if (cluster.objects[key]) say(output === 'name' ? key : '');
    else if (!has('--ignore-not-found')) end(1, `Error from server (NotFound): ${type}s "${name}" not found`);
  } else if (verb === 'get' && isType('namespace', 'ns') && name) {
    if ((cluster.namespaces ?? []).includes(name)) say(output.startsWith('jsonpath') ? 'Active' : `namespace/${name}`);
    else if (!has('--ignore-not-found')) end(1, `Error from server (NotFound): namespaces "${name}" not found`);
  } else if (verb === 'get' && isType('job')) {
    say(output.includes('jsonpath') ? 'SuccessCriteriaMet Complete' : JSON.stringify({status: {succeeded: 1, conditions: [{type: 'Complete', status: 'True'}]}}));
  } else if (verb === 'get' && isType('pod', 'po') && !output.includes('jsonpath')) {
    say(output === 'name' ? 'pod/northgate-nginx-1' : 'NAME                READY   STATUS    RESTARTS   AGE\nnorthgate-nginx-1   1/1     Running   0          9s');
  } else if (verb === 'get' && isType('pod', 'po')) {
    say('northgate-nginx-1');
  } else if (verb === 'get') {
    say(/status}$/.test(output) ? 'True' : '');
  } else if (verb === 'logs') {
    if (load('modes.json').isLogEmpty) return;
    process.stdout.write(readFileSync(join(folder, 'gateway-log.txt'), 'utf8'));
  } else if (verb === 'delete' && isType('secret')) {
    save('cluster.json', {...cluster, releases: cluster.releases.filter((release) => !isRelease(release))});
  } else if (['create', 'apply'].includes(verb)) {
    const made = isSecret ? `secret/${/name["']?:\s*["']?([\w-]+)/.exec(input)[1]}` : isType('secret') ? `secret/${names.at(-1)}` : isType('configmap') ? `configmap/${names.at(-1)}` : undefined;
    if (made && verb === 'create' && cluster.objects[made]) end(1, `Error from server (AlreadyExists): ${made} already exists`);
    if (made) save('cluster.json', {...cluster, objects: {...cluster.objects, [made]: createHash('sha256').update(input + args).digest('hex')}});
    if (made && isSecret) save('cluster.json', {...load('cluster.json'), secrets: {...cluster.secrets, [made.split('/')[1]]: passwordsIn(input)}});
    const text = [input, ...options('--filename', '-f').filter((file) => /\.ya?ml$/.test(file)).map((file) => readFileSync(file, 'utf8'))].join('\n---\n');
    const namespaces = [...objectsIn(text, 'Namespace'), ...(isType('namespace', 'ns') && verb === 'create' ? [names.at(-1)] : [])];
    if (namespaces.length > 0) addNamespaces(...namespaces);
    objectsIn(text, 'Application').forEach(createApplication);
  }
}

/** The passwords that the script made, which open nothing. They are only here, so that `agents` can read them back. */
const passwordsIn = (text) => Object.fromEntries([...text.matchAll(/^\s+["']?(\w+_PASSWORD)["']?:\s*["']?([^"'\s,]*)/gm)].map(([, key, value]) => [key, value]));

/** A Secret in the forms in which kubectl shows its values, which are in Base64 as in a real one. */
function showSecret(values, name, namespace, output) {
  if (!values || namespace !== 'northgate') {
    if (has('--ignore-not-found')) return;
    end(1, `Error from server (NotFound): secrets "${name}" not found`);
  }
  const data = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Buffer.from(value).toString('base64')]));
  const secret = {apiVersion: 'v1', kind: 'Secret', metadata: {name, namespace}, type: 'Opaque', data};
  if (output === 'json') say(JSON.stringify(secret));
  else if (output.startsWith('jsonpath=')) process.stdout.write(jsonpath(output.slice('jsonpath='.length), secret));
  else if (output.startsWith('go-template=')) process.stdout.write(goTemplate(output.slice('go-template='.length), secret));
  else end(64, `The false kubectl does not know the output ${output}`);
}

/** The names of the objects of this kind in a text with several of them. Rendered objects and our own files have the name after the kind. */
const objectsIn = (text, kind) => text.split(/^---.*$/m).filter((one) => new RegExp(`^kind:\\s*["']?${kind}["']?\\s*$`, 'm').test(one))
  .map((one) => /^metadata:[\s\S]*?\bname:\s*["']?([\w.-]+)/m.exec(one)?.[1]);

function addNamespaces(...names) {
  const cluster = load('cluster.json');
  save('cluster.json', {...cluster, namespaces: [...new Set([...cluster.namespaces ?? [], ...names])]});
}

/** Argo CD begins with a new one. One that is there stays as it is. */
function createApplication(name) {
  const cluster = load('cluster.json');
  if (cluster.application) return;
  if (!(cluster.namespaces ?? []).includes('argocd')) end(1, 'Error from server (NotFound): namespaces "argocd" not found');
  save('cluster.json', {...cluster, application: {name, since: now(folder), steps: load('argocd.json').afterCreate}});
}

/** The answer of kubectl with this object. */
function shownAs(output, object) {
  if (output === 'json') return JSON.stringify(object);
  if (output.startsWith('jsonpath=')) return jsonpath(output.slice('jsonpath='.length), object);
  if (output.startsWith('go-template=')) return goTemplate(output.slice('go-template='.length), object);
  return end(64, `The false kubectl does not know the output ${output}`);
}

/** What our gateway says of one of its objects. Everything is accepted, except what `refused` of modes.json names. */
function acceptedOrNot(kind, name) {
  const {refused} = load('modes.json');
  const conditions = ['Accepted', 'Programmed', 'ResolvedRefs'].map((type) => (refused?.object === `${kind}/${name}` && refused.condition === type
    ? {type, status: 'False', reason: 'Invalid', message: refused.message} : {type, status: 'True', reason: type, message: `${type} is true`}));
  const place = {httproute: 'parents', snippetspolicy: 'ancestors', snippetsfilter: 'controllers'}[kind];
  return {metadata: {name}, status: place ? {[place]: [{conditions}]} : {conditions}};
}

/**
 * `get` and `rollout restart` of the Deployments of `northgate`, which are in deployments.json. One that needed too long keeps that reason until
 * somebody starts it again. restarts.txt gets each name, with how many operations of Argo CD somebody had started before.
 */
function deployments(verb, namespace, output, words) {
  const all = namespace === 'northgate' ? load('deployments.json') : [];
  // `deployment api web`, `deployment/api deployment/web`, or only the type for all of them.
  const names = words.flatMap((word) => (word.includes('/') ? [word.split('/')[1]] : [])).concat(words[0].includes('/') ? [] : words.slice(1));
  const missing = names.find((name) => !all.some((one) => one.name === name));
  if (missing) end(1, `Error from server (NotFound): deployments.apps "${missing}" not found`);
  if (selectorOf()) end(64, `The false kubectl does not know ${line}`);
  const chosen = all.filter(({name}) => names.length === 0 || names.includes(name));
  if (verb === 'rollout') {
    const operations = readFileSync(join(folder, 'operations.txt'), 'utf8').split('\n').filter(Boolean).length;
    chosen.forEach(({name}) => {
      appendFileSync(join(folder, 'restarts.txt'), `${JSON.stringify({name, operations})}\n`);
      say(`deployment.apps/${name} restarted`);
    });
    save('deployments.json', all.map((one) => (chosen.includes(one) && !one.isHopeless ? {...one, reason: 'ReplicaSetUpdated'} : one)));
    return;
  }
  const items = chosen.map(({name, reason, isAvailable = true}) => ({
    apiVersion: 'apps/v1', kind: 'Deployment', metadata: {name, namespace}, spec: {replicas: 2},
    status: {conditions: [
      {type: 'Available', status: isAvailable ? 'True' : 'False', reason: isAvailable ? 'MinimumReplicasAvailable' : 'MinimumReplicasUnavailable'},
      {type: 'Progressing', status: reason === EXCEEDED ? 'False' : 'True', reason},
    ]},
  }));
  if (output === 'name') return items.forEach(({metadata}) => say(`deployment.apps/${metadata.name}`));
  process.stdout.write(shownAs(output, names.length === 1 ? items[0] : {apiVersion: 'v1', kind: 'List', items}));
}
const EXCEEDED = 'ProgressDeadlineExceeded';
const selectorOf = () => option('--selector', '-l');

async function application(verb, name, namespace, output) {
  const load1 = () => load('cluster.json').application;
  const found = () => {
    const one = load1();
    return one && namespace === 'argocd' && (!name || name === one.name) ? one : undefined;
  };
  if (!found() && !(verb === 'wait' && option('--for') === 'create')) {
    if (verb === 'get' && (has('--ignore-not-found') || !name)) return;
    end(1, `Error from server (NotFound): applications.argoproj.io "${name ?? ''}" not found`);
  }
  // What it says until it has looked is the status from before.
  const refresh = () => {
    const {afterRefresh: steps, refreshSeconds} = load('argocd.json');
    change({refreshedAt: now(folder), refreshSeconds, ...(steps ? {status: statusNow(load1()), operation: undefined, since: now(folder), steps} : {})});
  };
  const change = (fields) => save('cluster.json', {...load('cluster.json'), application: {...load1(), ...fields}});
  const {warning} = load('argocd.json');
  if (warning) writeSync(2, `${warning}\n`);
  if (verb === 'get') {
    skip(load('argocd.json').answerSeconds ?? 0);
    const one = shownApplication(found());
    const shownOne = name ? one : {apiVersion: 'v1', kind: 'List', items: [one]};
    if (output === 'json') say(JSON.stringify(shownOne));
    else if (output === 'name') say(`application.argoproj.io/${one.metadata.name}`);
    else if (output.startsWith('jsonpath=')) process.stdout.write(jsonpath(output.slice('jsonpath='.length), shownOne));
    else if (output.startsWith('go-template=')) process.stdout.write(goTemplate(output.slice('go-template='.length), shownOne));
    else if (output === '' || output === 'wide') say(`NAME SYNC STATUS HEALTH STATUS\n${one.metadata.name} ${one.status?.sync.status ?? ''} ${one.status?.health.status ?? ''}`);
    else end(64, `The false kubectl does not know the output ${output}`);
  } else if (verb === 'annotate') {
    if (args.some((arg) => arg.startsWith(`${REFRESHED}=`))) refresh();
  } else if (verb === 'patch') {
    const file = option('--patch-file');
    const patch = JSON.parse(option('--patch', '-p') ?? (input || readFileSync(file, 'utf8')));
    if (patch.metadata?.annotations?.[REFRESHED]) refresh();
    if (patch.operation) {
      appendFileSync(join(folder, 'operations.txt'), `${JSON.stringify(patch.operation)}\n`);
      // Argo CD sees it some moments later, and until then says how the last one ended.
      // It ends the operation at once when a Deployment is still Degraded, and waits for no better answer.
      const before = statusNow(load1());
      const isDegraded = load('deployments.json').some(({reason}) => reason === EXCEEDED);
      const steps = isDegraded ? [{after: 500, status: {...before, phase: 'Running'}}, {after: 2500, status: before}] : load('argocd.json').afterOperation;
      change({operation: patch.operation, status: before, since: now(folder), steps});
    }
  } else {
    const [, path, wanted] = /^jsonpath=["']?{(.+)}["']?(?:=(.*))?$/.exec(option('--for')) ?? [];
    if (path === undefined && option('--for') !== 'create') end(64, `The false kubectl does not know ${line}`);
    const [, amount = '30', unit = 's'] = /^(\d+)(s|m)$/.exec(option('--timeout') ?? '') ?? [];
    const limit = now(folder) + Number(amount) * (unit === 'm' ? 60_000 : 1000);
    const isThere = () => {
      const value = found() && (path === undefined ? 'there' : jsonpath(`{${path}}`, shownApplication(found())));
      return Boolean(value) && (wanted === undefined || value === wanted);
    };
    while (!isThere()) {
      if (now(folder) > limit) end(1, `error: timed out waiting for the condition on applications/${name}`);
      skip(1);
      await new Promise((done) => setTimeout(done, 100));
    }
  }
}

/** The real git says what it would use for this address, with the same folder, variables and settings. It asks no server for that. */
function hasOtherLogin(address) {
  const real = (...question) => spawnSync(FAKE_GIT, [...args.slice(0, args.indexOf('ls-remote')), ...question], {encoding: 'utf8'}).stdout.trim();
  const {GIT_ASKPASS = real('config', '--get', 'core.askPass') || process.env.SSH_ASKPASS} = process.env;
  return Boolean(GIT_ASKPASS) || real('config', '--get-urlmatch', 'http.extraHeader', address) !== '' || real('ls-remote', '--get-url', address) !== address;
}

/** Git itself also finds a branch by the end of its name, and a tag with the same one. */
function git() {
  appendFileSync(join(folder, 'questions.txt'), `${JSON.stringify({run, args, env: process.env, folder: process.cwd()})}\n`, {mode: 0o600});
  const {refs, isGone, isPrivate} = load('remote.json');
  // This machine has a login for it, which a pod does not have.
  const isAnonymous = process.env.GIT_TERMINAL_PROMPT === '0' && options('-c').some((setting) => /^credential\.helper=?$/.test(setting)) && !hasOtherLogin(words[1]);
  if (isPrivate && isAnonymous) end(128, "fatal: could not read Username for 'https://github.example': terminal prompts disabled");
  const [, , ...patterns] = words;
  if (isGone) end(128, `fatal: unable to access '${words[1]}/': Could not resolve host: github.example`);
  const found = Object.entries(refs).filter(([ref]) => patterns.length === 0 || patterns.some((pattern) => `/${ref}`.endsWith(`/${pattern}`)))
    .filter(([ref]) => !args.some((arg) => ['--heads', '--branches', '-h', '-b'].includes(arg)) || ref.startsWith('refs/heads/'));
  found.forEach(([ref, sha]) => say(`${sha}\t${ref}`));
  if (found.length === 0 && has('--exit-code')) process.exit(2);
}

const isPending = ({labels}) => labels.owner === 'helm' && labels.status.startsWith('pending-');

function helmStarts() {
  if (words[0] === 'version') return;
  needCluster();
  aks?.helm();
  if (!['upgrade', 'install'].includes(words[0])) return;
  const cluster = load('cluster.json');
  const namespace = option('--namespace', '-n');
  const own = cluster.releases.filter((release) => release.namespace === namespace && release.labels.owner === 'helm');
  if (own.some(isPending)) end(1, 'Error: UPGRADE FAILED: another operation (install/upgrade/rollback) is in progress');
  const status = own.length === 0 ? 'pending-install' : 'pending-upgrade';
  const version = Math.max(0, ...own.map(({labels}) => Number(labels.version))) + 1;
  const name = words[1];
  cluster.releases.push({namespace, name: `sh.helm.release.v1.${name}.v${version}`, labels: {owner: 'helm', name, status, version: String(version)}});
  if (has('--create-namespace')) cluster.namespaces = [...new Set([...cluster.namespaces ?? [], namespace])];
  save('cluster.json', cluster);
}

function helmEnds() {
  if (!['upgrade', 'install'].includes(words[0])) return;
  needCluster();
  const cluster = load('cluster.json');
  cluster.releases.filter((release) => release.namespace === option('--namespace', '-n') && isPending(release)).forEach(({labels}) => { labels.status = 'deployed'; });
  save('cluster.json', cluster);
}

async function goWrong(moment) {
  if (!at || when !== moment || !new RegExp(at).test(line)) return;
  if (what === 'fail') {
    const file = join(folder, `failed-${run}.txt`);
    if (FAKE_TIMES && existsSync(file) && readFileSync(file, 'utf8').length >= Number(FAKE_TIMES)) return;
    appendFileSync(file, '.');
    skip(Number(FAKE_SECONDS ?? 0));
    end(1, `ERROR: the false ${program} failed`);
  }
  writeFileSync(join(folder, `held-${run}.txt`), String(process.pid));
  const start = Date.now();
  while (!existsSync(join(folder, `go-on-${run}`))) {
    if (Date.now() - start > LONGEST_HOLD) end(1, `ERROR: nobody ended the false ${program}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** With the real one, whose place false-machine.ts gives. */
function sed() {
  process.exitCode = spawnSync(process.env.FAKE_SED, args, {stdio: 'inherit'}).status ?? 1;
}

(async () => {
  await goWrong('before');
  await ({docker, kind, kubectl: aks?.kubectl ?? kubectl, helm: helmStarts, git, sed})[program]();
  await goWrong('after');
  await ({docker: dockerEnds, kind: kindEnds, helm: helmEnds})[program]?.();
})().catch((error) => end(1, error.stack));
