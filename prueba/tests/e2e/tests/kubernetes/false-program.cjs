/*
 * docker, kind, kubectl and helm for script.spec.ts, and a `sed` that can wait and then does the work of the real one. The name of the file that starts it says which one it is. FAKE_STATE is a folder with
 * what "runs": node.json is the container of the node, and objects.json what is in the cluster. Every call is written down, with the
 * file of the ID as it was at that moment.
 *
 * FAKE_AT is an expression for one call that goes wrong: with FAKE_DO=fail it ends with an error, with FAKE_DO=hold it waits until the test
 * ends it or lets it go on. FAKE_WHEN says if that is before or after the call did its work.
 *
 * modes.json says what is different in this Docker: see `Modes` in false-machine.ts.
 */
const {spawnSync} = require('node:child_process');
const {appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, writeSync} = require('node:fs');
const {createHash} = require('node:crypto');
const {basename, dirname, join} = require('node:path');
const {look, now} = require('./false-state.cjs');

const {FAKE_STATE: folder, FAKE_RUN: run, FAKE_ID: idFile, FAKE_AT: at, FAKE_DO: what, FAKE_WHEN: when, FAKE_NAME: NAME} = process.env;
const NODE = `${NAME}-control-plane`;
/** A test that is killed cannot let a program go on, so it ends by itself. */
const LONGEST_HOLD = 90_000;

const program = basename(process.argv[1]);
const args = process.argv.slice(2);
const load = (file) => JSON.parse(readFileSync(join(folder, file), 'utf8'));
const save = (file, value) => writeFileSync(join(folder, file), JSON.stringify(value));
const say = (text) => process.stdout.write(`${text}\n`);
const end = (code, text) => {
  if (text) process.stderr.write(`${text}\n`);
  process.exit(code);
};

appendFileSync(join(folder, 'pids.txt'), `${process.pid}\n`);

// The words without the options and their values.
const WITH_VALUE = {
  docker: ['--format', '-f', '--filter', '--label', '--tag', '-t', '--time', '--timeout', '--type'],
  kind: ['--name', '-n', '--kubeconfig', '--config', '--image', '--wait'],
  kubectl: ['--kubeconfig', '--context', '--namespace', '-n', '--output', '-o', '--selector', '-l', '--filename', '-f', '--timeout', '--container', '-c', '--raw', '--tail',
    '--since', '--request-timeout', '--field-selector'],
  helm: ['--kubeconfig', '--kube-context', '--namespace', '-n', '--values', '-f', '--timeout', '--version'],
}[program] ?? [];
const words = args.filter((arg, i) => !arg.startsWith('-') && !WITH_VALUE.includes(args[i - 1]));
const options = (...names) => args.flatMap((arg, i) => {
  if (names.includes(arg)) return [args[i + 1]];
  const name = names.find((one) => arg.startsWith(`${one}=`));
  return name ? [arg.slice(name.length + 1)] : [];
});
const option = (...names) => options(...names)[0];
const has = (...all) => all.every((word) => args.includes(word));
const isQuiet = args.some((arg) => arg === '--quiet' || /^-[a-z]*q[a-z]*$/.test(arg));

const input = options('--config', '--filename', '-f').some((file) => ['-', '/dev/stdin'].includes(file)) && program !== 'docker' ? readFileSync(0, 'utf8') : '';
const isSecret = /kind["']?:\s*["']?Secret\b/.test(input);
const line = [program, ...args, ...(isSecret ? ['<Secret>'] : [])].join(' ');
appendFileSync(join(folder, 'calls.txt'), `${JSON.stringify({
  run, program, args, host: process.env.DOCKER_HOST, context: process.env.DOCKER_CONTEXT, access: process.env.KUBECONFIG ?? '', id: existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : null,
})}\n`);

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

function docker() {
  if (words[0] === 'context') return context();
  needDocker();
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
  writeFileSync(access, 'apiVersion: v1\nkind: Config\n');
  // As any program would leave a file that others can read.
  chmodSync(access, mode);
}

function kind() {
  const {node, isNameFree} = look(folder);
  const [verb, noun] = words;
  if (verb === 'version' || has('--version')) return say('kind v0.33.0 go1.27.0 linux/arm64');
  needDocker();
  if (verb === 'get') {
    if (node) say(noun === 'nodes' ? NODE : NAME);
    else process.stderr.write(`No kind ${noun} found.\n`);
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
  const cluster = load('cluster.json');
  const namespace = option('--namespace', '-n') ?? 'default';
  const [output, selector] = [option('--output', '-o') ?? '', option('--selector', '-l')];
  const [type, name = names[0]] = noun.split('/');
  const isType = (...types) => types.some((one) => type === one || type === `${one}s`);
  const key = `${type.replace(/s$/, '')}/${name}`;
  const isRelease = (release) => release.namespace === namespace && (selector ? selects(selector, release.labels) : [name, ...names].includes(release.name));

  const isNodeReady = !look(folder).node.isHalfMade;
  if (verb === 'wait' && isType('node') && !isNodeReady) {
    skip(Number(/^(\d+)s$/.exec(option('--timeout') ?? '30s')?.[1] ?? 60));
    end(1, `error: timed out waiting for the condition on nodes/${NODE}`);
  } else if (verb === 'get' && isType('node') && !isNodeReady) {
    say('False');
  } else if (args.some((arg) => arg.includes('/readyz') || arg.includes('/livez'))) {
    say('ok');
  } else if (verb === 'get' && isType('secret') && (selector || !name)) {
    cluster.releases.filter(isRelease).forEach((release) => say(output === 'name' ? `secret/${release.name}` : release.name));
  } else if (verb === 'get' && isType('secret', 'configmap')) {
    if (cluster.objects[key]) say(output === 'name' ? key : '');
    else if (!has('--ignore-not-found')) end(1, `Error from server (NotFound): ${type}s "${name}" not found`);
  } else if (verb === 'get' && isType('job')) {
    say(output.includes('jsonpath') ? 'SuccessCriteriaMet Complete' : JSON.stringify({status: {succeeded: 1, conditions: [{type: 'Complete', status: 'True'}]}}));
  } else if (verb === 'get' && isType('pod', 'po') && !output.includes('jsonpath')) {
    say(output === 'name' ? 'pod/northgate-nginx-1' : 'NAME                READY   STATUS    RESTARTS   AGE\nnorthgate-nginx-1   1/1     Running   0          9s');
  } else if (verb === 'get' && isType('pod', 'po')) {
    say('northgate-nginx-1');
  } else if (verb === 'get') {
    say(/status}$/.test(output) ? 'True' : '');
  } else if (verb === 'logs') {
    process.stdout.write(readFileSync(join(folder, 'gateway-log.txt'), 'utf8'));
  } else if (verb === 'delete' && isType('secret')) {
    save('cluster.json', {...cluster, releases: cluster.releases.filter((release) => !isRelease(release))});
  } else if (['create', 'apply'].includes(verb)) {
    const made = isSecret ? `secret/${/name["']?:\s*["']?([\w-]+)/.exec(input)[1]}` : isType('secret') ? `secret/${names.at(-1)}` : isType('configmap') ? `configmap/${names.at(-1)}` : undefined;
    if (made && verb === 'create' && cluster.objects[made]) end(1, `Error from server (AlreadyExists): ${made} already exists`);
    if (made) save('cluster.json', {...cluster, objects: {...cluster.objects, [made]: createHash('sha256').update(input + args).digest('hex')}});
  }
}

const isPending = ({labels}) => labels.owner === 'helm' && labels.status.startsWith('pending-');

function helmStarts() {
  if (words[0] === 'version') return;
  needCluster();
  if (!['upgrade', 'install'].includes(words[0])) return;
  const cluster = load('cluster.json');
  const namespace = option('--namespace', '-n');
  const own = cluster.releases.filter((release) => release.namespace === namespace && release.labels.owner === 'helm');
  if (own.some(isPending)) end(1, 'Error: UPGRADE FAILED: another operation (install/upgrade/rollback) is in progress');
  const status = own.length === 0 ? 'pending-install' : 'pending-upgrade';
  const version = Math.max(0, ...own.map(({labels}) => Number(labels.version))) + 1;
  cluster.releases.push({namespace, name: `sh.helm.release.v1.ngf.v${version}`, labels: {owner: 'helm', name: 'ngf', status, version: String(version)}});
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
  if (what === 'fail') end(1, `ERROR: the false ${program} failed`);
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
  ({docker, kind, kubectl, helm: helmStarts, sed})[program]();
  await goWrong('after');
  await ({docker: dockerEnds, kind: kindEnds, helm: helmEnds})[program]?.();
})();
