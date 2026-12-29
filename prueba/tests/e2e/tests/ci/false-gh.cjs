/*
 * `gh api` for the steps of the job `deploy`, with a bare repository of the test in the place of GitHub. It knows only the calls that such a
 * job can need, and says so for any other one. Its answers and its errors have the form of GitHub: after an error the body is on the standard
 * output too, `null` in --jq is an empty line, and `matching-refs` also gives the branches that only start with the name.
 * It promises no more than the documentation: what that leaves open, such as the files of a tree by the SHA of a commit, is an error here.
 *
 * node false-gh.cjs <folder of the test> <arguments of gh>. The folder has the settings, the plan of what goes wrong, and gets the calls.
 */
const {execFileSync} = require('node:child_process');
const {appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {join} = require('node:path');
const {loadJq} = require('jq-wasm');

const [, , folder, command, ...rest] = process.argv;
const {git: program, bare, repository, token, test} = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'));
const CALLS = join(folder, 'calls.jsonl');
const PLAN = join(folder, 'plan.json');
const SHA = /^[0-9a-f]{40}$/;

function stop(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function git(args, {input, env = {}} = {}) {
  return execFileSync(program, [`--git-dir=${bare}`, ...args], {
    input, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_AUTHOR_EMAIL: 'bot@example.com',
      GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'github@example.com', ...env,
    },
  });
}
const text = (...args) => git(args).toString().trim();
const attempt = (...args) => {
  try {
    return text(...args);
  } catch {
    return undefined;
  }
};

/* The arguments, as gh reads them. */
const WITH_VALUE = {
  '-X': 'method', '--method': 'method', '-f': 'raw', '--raw-field': 'raw', '-F': 'field', '--field': 'field', '-q': 'jq', '--jq': 'jq',
  '-H': 'header', '--header': 'header', '--input': 'input',
};
const ALONE = {'--silent': 'silent', '-i': 'include', '--include': 'include', '--paginate': 'paginate'};

function readArguments(words) {
  const found = {fields: [], headers: []};
  while (words.length > 0) {
    let word = words.shift();
    let value;
    const joined = /^(--[a-z-]+)=(.*)$/s.exec(word) ?? /^(-[XfFqH])(.+)$/s.exec(word);
    if (joined) [, word, value] = joined;
    if (word in ALONE) {
      found[ALONE[word]] = true;
    } else if (word in WITH_VALUE) {
      value ??= words.shift();
      if (value === undefined) stop(`flag needs an argument: ${word}`);
      const name = WITH_VALUE[word];
      if (name === 'raw' || name === 'field') found.fields.push([name, value]);
      else if (name === 'header') found.headers.push(value);
      else found[name] = value;
    } else if (word.startsWith('-')) {
      stop(`false gh: the test does not know the option ${word}`);
    } else if (found.endpoint !== undefined) {
      stop(`accepts 1 arg(s), received 2: ${word}`);
    } else {
      found.endpoint = word;
    }
  }
  if (found.endpoint === undefined) stop('accepts 1 arg(s), received 0');
  return found;
}

/** `-F` changes the type of some values, so a mode of a file such as 100644 becomes a number. */
function typed(value) {
  if (value === 'true' || value === 'false') return value === 'true';
  if (value === 'null') return null;
  if (/^[+-]?\d+$/.test(value)) return Number(value);
  if (value.startsWith('@')) return readFileSync(value === '@-' ? 0 : value.slice(1), 'utf8');
  return value;
}

/** `tree[][path]=a` begins a new object when the last one of the list already has a path. */
function putField(body, key, value) {
  const [name, ...parts] = key.replace(/\]$/, '').split(/\]?\[/);
  let place = body;
  let at = name;
  parts.forEach((part, index) => {
    if (part === '') {
      const items = (place[at] ??= []);
      const next = parts[index + 1];
      const last = items.at(-1);
      if (next === undefined || last === undefined || typeof last !== 'object' || next in last) items.push(next === undefined ? undefined : {});
      place = items;
      at = items.length - 1;
    } else {
      place = place[at] ??= {};
      at = part;
    }
  });
  place[at] = value;
}

/* What GitHub answers. */
class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const invalid = (message) => new Refused(422, message);
const missing = () => new Refused(404, 'Not Found');

const branchOf = (name) => attempt('rev-parse', '--verify', '--quiet', `refs/heads/${name}`);
/** A commit by its SHA, or by the name of a branch or a tag. */
function commitOf(ref) {
  const found = SHA.test(ref) ? ref : attempt('rev-parse', '--verify', '--quiet', `refs/${ref.replace(/^refs\//, '')}`)
    ?? branchOf(ref) ?? attempt('rev-parse', '--verify', '--quiet', `refs/tags/${ref}`);
  if (found === undefined || attempt('cat-file', '-t', found) !== 'commit') throw missing();
  return found;
}
const refObject = (ref, sha) => ({ref, node_id: 'x', url: `https://api.github.com/repos/${repository}/git/${ref}`, object: {sha, type: 'commit', url: 'x'}});
const wrapped = (bytes) => `${bytes.toString('base64').replace(/(.{60})/g, '$1\n').trimEnd()}\n`;

function entriesOf(tree, options = [], path = undefined) {
  return git(['ls-tree', '-z', ...options, tree, ...(path === undefined ? [] : ['--', path])]).toString().split('\0').filter(Boolean).map((line) => {
    const [, mode, type, sha, path] = /^(\d+) (\w+) (\w+)\t(.*)$/s.exec(line);
    return {path, mode, type, sha};
  });
}
/** "The SHA1 value or ref name of the tree". Nobody promises an answer for the SHA of a commit. */
function treeOf(ref) {
  if (SHA.test(ref)) {
    if (attempt('cat-file', '-t', ref) !== 'tree') throw missing();
    return ref;
  }
  return text('rev-parse', `${commitOf(ref)}^{tree}`);
}
const commitObject = (sha) => ({
  sha, message: text('show', '--no-patch', '--format=%B', sha), tree: {sha: text('rev-parse', `${sha}^{tree}`)},
  parents: text('show', '--no-patch', '--format=%P', sha).split(' ').filter(Boolean).map((parent) => ({sha: parent})),
});

function contents(path, ref, headers) {
  const commit = commitOf(ref ?? 'main');
  const name = path.replace(/\/$/, '');
  const [entry] = name === '' ? [{type: 'tree'}] : entriesOf(commit, [], name);
  if (entry === undefined) throw missing();
  if (entry.type === 'tree') {
    return entriesOf(name === '' ? commit : `${commit}:${name}`).map((one) => ({
      name: one.path, path: name === '' ? one.path : `${name}/${one.path}`, sha: one.sha, type: one.type === 'tree' ? 'dir' : 'file',
    }));
  }
  const bytes = git(['cat-file', 'blob', entry.sha]);
  if (headers.some((header) => /^accept:\s*application\/vnd\.github\.(v3\.)?raw(\+json)?\s*$/i.test(header))) return bytes;
  return {name: name.split('/').at(-1), path: name, sha: entry.sha, size: bytes.length, type: 'file', encoding: 'base64', content: wrapped(bytes)};
}

function compare(range) {
  const [from, to] = range.split('...').map(commitOf);
  const base = attempt('merge-base', from, to);
  if (base === undefined) throw new Refused(404, `No common ancestor between ${from} and ${to}.`);
  const count = (one, other) => Number(text('rev-list', '--count', `${one}..${other}`));
  const [ahead, behind] = [count(from, to), count(to, from)];
  const status = ahead > 0 && behind > 0 ? 'diverged' : ahead > 0 ? 'ahead' : behind > 0 ? 'behind' : 'identical';
  return {status, ahead_by: ahead, behind_by: behind, total_commits: ahead, merge_base_commit: {sha: base}, base_commit: {sha: from}, commits: [], files: []};
}

function makeTree({tree, base_tree: base}) {
  if (!Array.isArray(tree) || tree.length === 0) throw invalid('Invalid tree info');
  const index = mkdtempSync(join(folder, 'index-'));
  // The folder has no other file, and Git asks for one before it puts a folder into the index.
  const env = {GIT_INDEX_FILE: join(index, 'index'), GIT_WORK_TREE: index};
  const isInside = ({path}) => tree.some((folder) => (folder.mode === '040000' || folder.type === 'tree') && String(path).startsWith(`${folder.path}/`));
  if (tree.some(isInside)) throw invalid('false gh: nobody promises what a folder and a path inside it give in the same call');
  try {
    if (base !== undefined && !SHA.test(base)) throw invalid('base_tree is not the SHA of a tree');
    git(base === undefined ? ['read-tree', '--empty'] : ['read-tree', treeOf(base)], {env});
    for (const entry of tree) {
      const {path, mode, type, sha, content} = entry;
      if (typeof path !== 'string' || path === '' || path.startsWith('/')) throw invalid('tree.path contains a malformed path component');
      if (!['100644', '100755', '040000', '120000', '160000'].includes(mode)) throw invalid(`tree.mode ${JSON.stringify(mode)} is not a supported mode`);
      if (type !== undefined && !['blob', 'tree', 'commit'].includes(type)) throw invalid('tree.type is not supported');
      if ((sha === undefined) === (content === undefined)) throw invalid("Must supply either tree.sha or tree.content, and not both");
      if (sha === null) {
        git(['rm', '--cached', '-r', '--quiet', '--', path], {env});
        continue;
      }
      if (sha !== undefined && (!SHA.test(sha) || attempt('cat-file', '-t', sha) !== (mode === '040000' ? 'tree' : 'blob'))) {
        throw invalid(`tree.sha ${sha} is not a valid ${mode === '040000' ? 'tree' : 'blob'}`);
      }
      if (mode === '040000') {
        // In the place of the whole folder that a base_tree has there.
        git(['rm', '--cached', '-r', '--quiet', '--ignore-unmatch', '--', path], {env});
        git(['read-tree', `--prefix=${path}/`, sha], {env});
      } else {
        const blob = sha ?? git(['hash-object', '-w', '--stdin'], {input: String(content)}).toString().trim();
        git(['update-index', '--add', '--replace', '--cacheinfo', `${mode},${blob},${path}`], {env});
      }
    }
    const made = git(['write-tree'], {env}).toString().trim();
    return {sha: made, tree: entriesOf(made)};
  } finally {
    rmSync(index, {recursive: true, force: true});
  }
}

function makeCommit({message, tree, parents = []}) {
  if (typeof message !== 'string' || typeof tree !== 'string' || !Array.isArray(parents)) throw invalid('Invalid request.');
  if (attempt('cat-file', '-t', tree) !== 'tree') throw invalid('Tree SHA does not exist');
  if (parents.some((parent) => !SHA.test(parent) || attempt('cat-file', '-t', parent) !== 'commit')) throw invalid('Parent SHA does not exist or is not a commit object');
  return commitObject(git(['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message]).toString().trim());
}

const mustBeCommit = (sha) => {
  if (typeof sha !== 'string' || !SHA.test(sha) || attempt('cat-file', '-t', sha) !== 'commit') throw invalid('Object does not exist');
};
function makeRef({ref, sha}) {
  if (typeof ref !== 'string' || !/^refs\/.+\/.+/.test(ref)) throw invalid('Reference name must start with \'refs/\'.');
  mustBeCommit(sha);
  if (attempt('rev-parse', '--verify', '--quiet', ref) !== undefined) throw invalid('Reference already exists');
  git(['update-ref', ref, sha, '0'.repeat(40)]);
  return refObject(ref, sha);
}
function moveRef(name, {sha, force = false}) {
  if (typeof force !== 'boolean') throw invalid(`Invalid request. For 'properties/force', ${JSON.stringify(force)} is not a boolean.`);
  const ref = `refs/${name}`;
  const now = attempt('rev-parse', '--verify', '--quiet', ref);
  if (now === undefined) throw invalid('Reference does not exist');
  mustBeCommit(sha);
  if (!force && attempt('merge-base', '--is-ancestor', now, sha) === undefined) throw invalid('Update is not a fast forward');
  git(['update-ref', ref, sha, now]);
  return refObject(ref, sha);
}

/** What GitHub does by mistake with a new tree that has the folder deploy/. The trees below it stay right. */
function spoiled(made, {files = {}, tree}) {
  if (!made.tree.some(({path, type}) => path === 'deploy' && type === 'tree')) return made;
  if (tree !== undefined) return {sha: tree, tree: entriesOf(tree)};
  return makeTree({base_tree: made.sha, tree: Object.entries(files).map(([path, file]) =>
    ({path, mode: file?.mode ?? '100644', type: 'blob', ...(file === null ? {sha: null} : {content: file.text})}))});
}

const ROUTES = [
  ['GET', /^git\/matching-refs\/(.+)$/, ([name]) => text('for-each-ref', '--format=%(refname) %(objectname)').split('\n').filter(Boolean)
    .map((line) => line.split(' ')).filter(([ref]) => ref.startsWith(`refs/${name}`)).map(([ref, sha]) => refObject(ref, sha))],
  ['GET', /^git\/refs?\/(.+)$/, ([name]) => {
    const sha = attempt('rev-parse', '--verify', '--quiet', `refs/${name}`);
    if (sha === undefined) throw missing();
    return refObject(`refs/${name}`, sha);
  }],
  ['GET', /^branches\/(.+)$/, ([name]) => {
    const sha = branchOf(name);
    if (sha === undefined) throw new Refused(404, 'Branch not found');
    return {name, commit: {sha, commit: commitObject(sha)}, protected: false};
  }],
  ['GET', /^compare\/(.+\.\.\..+)$/, ([range]) => compare(range)],
  ['GET', /^commits\/([^/]+(?:\/[^/]+)*)$/, ([ref]) => {
    const {sha, parents, ...commit} = commitObject(commitOf(ref));
    return {sha, commit, parents};
  }],
  ['GET', /^git\/commits\/(\w+)$/, ([sha]) => {
    if (!SHA.test(sha)) throw missing();
    return commitObject(commitOf(sha));
  }],
  ['GET', /^git\/trees\/(.+)$/, ([ref], {query}) => ({sha: treeOf(ref), tree: entriesOf(treeOf(ref), query.recursive === undefined ? [] : ['-r', '-t']), truncated: false})],
  ['GET', /^git\/blobs\/(\w+)$/, ([sha]) => {
    if (attempt('cat-file', '-t', sha) !== 'blob') throw missing();
    const bytes = git(['cat-file', 'blob', sha]);
    return {sha, size: bytes.length, encoding: 'base64', content: wrapped(bytes)};
  }],
  ['GET', /^contents(?:\/(.*))?$/, ([path = ''], {query, headers}) => contents(path, query.ref, headers)],
  ['POST', /^git\/trees$/, (_, {body}) => makeTree(body)],
  ['POST', /^git\/blobs$/, (_, {body: {content, encoding = 'utf-8'}}) =>
    ({sha: git(['hash-object', '-w', '--stdin'], {input: Buffer.from(String(content), encoding === 'base64' ? 'base64' : 'utf8')}).toString().trim()})],
  ['POST', /^git\/commits$/, (_, {body}) => makeCommit(body)],
  ['POST', /^git\/refs$/, (_, {body}) => makeRef(body)],
  ['PATCH', /^git\/refs\/(.+)$/, ([name], {body}) => moveRef(name, body)],
];

function answerOf(call) {
  if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
    stop('gh: To use GitHub CLI in a GitHub Actions workflow, set the GH_TOKEN environment variable.', 4);
  }
  if ((process.env.GH_TOKEN || process.env.GITHUB_TOKEN) !== token) return {status: 401, body: {message: 'Bad credentials', status: '401'}};
  for (const [method, path, answer] of ROUTES) {
    const found = method === call.method && path.exec(call.path);
    if (found) {
      try {
        return {status: call.method === 'POST' ? 201 : 200, body: answer(found.slice(1), call)};
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return {status: error.status, body: {message: error.message, documentation_url: 'https://docs.github.com/rest', status: String(error.status)}};
      }
    }
  }
  return stop(`false gh: the test does not know the call ${call.method} ${call.path}`);
}

/** gh writes a text without its quotes, and `null` as nothing. It has a jq of its own, so no machine needs the program. */
function filtered(jq, body, filter) {
  const {stdout, stderr, exitCode} = jq.raw(body, filter, ['--compact-output']);
  if (exitCode !== 0) stop(stderr.trim());
  return stdout.split('\n').filter(Boolean).map((line) => {
    const value = JSON.parse(line);
    return `${value === null ? '' : typeof value === 'string' ? value : line}\n`;
  }).join('');
}

if (command !== 'api') stop(`false gh: the test does not know gh ${command}`);
const found = readArguments(rest);
let [path, query = ''] = found.endpoint.replace(/^https:\/\/api\.github\.com/, '').replace(/^\//, '').split('?');
if (/^repos\/(\{owner\}|:owner)\/(\{repo\}|:repo)(\/|$)/.test(path)) {
  if (!process.env.GH_REPO) stop('unable to expand placeholder in path: failed to run git: fatal: not a git repository');
  path = path.replace(/^repos\/[^/]+\/[^/]+/, `repos/${process.env.GH_REPO}`);
}
const start = `repos/${repository}/`.toLowerCase();
if (!path.toLowerCase().startsWith(start)) stop(`false gh: the test does not know the address ${path}`);

const fields = {};
for (const [kind, field] of found.fields) {
  const [, key, value] = /^([^=]+)=(.*)$/s.exec(field) ?? stop(`field "${field}" requires a value separated by an '=' sign`);
  putField(fields, key, kind === 'raw' ? value : typed(value));
}
const method = (found.method ?? (found.fields.length > 0 || found.input !== undefined ? 'POST' : 'GET')).toUpperCase();
const call = {
  method, path: decodeURIComponent(path.slice(start.length)), headers: found.headers,
  query: {...Object.fromEntries(new URLSearchParams(query)), ...(method === 'GET' ? fields : {})},
  body: found.input === undefined ? fields : JSON.parse(readFileSync(found.input === '-' ? 0 : found.input, 'utf8')),
};
appendFileSync(CALLS, `${JSON.stringify({...call, args: process.argv.slice(3)})}\n`);

/** The Bash of the step: the program that the test started. This one can also run in a shell of its own, as in `$(gh api …)`. */
function bashOfStep() {
  const parentOf = (pid) => Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], {encoding: 'utf8'}));
  let pid = process.ppid;
  for (let parent = parentOf(pid); parent !== test; parent = parentOf(pid)) {
    if (parent <= 1) stop('false gh: the test did not start this step');
    pid = parent;
  }
  return pid;
}

/* What goes wrong, by the number of the call. */
const all = readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
let answer;
let isLost = false;
const mistakes = [];
for (const {method: one = '.*', path: where = '', nth = 1, last = nth, what, ref, commit, status, message, signal, ...mistake} of existsSync(PLAN) ? JSON.parse(readFileSync(PLAN, 'utf8')) : []) {
  const isLike = (other) => new RegExp(`^(${one})$`).test(other.method) && new RegExp(where).test(other.path);
  const number = isLike(call) ? all.filter(isLike).length : 0;
  if (number < nth || number > (last ?? Infinity)) continue;
  // Somebody else writes in the moment before GitHub gets this call.
  if (what === 'move') git(['update-ref', ref, commit[number - nth] ?? commit.at(-1)]);
  if (what === 'network') stop('error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com');
  if (what === 'refuse') answer = {status, body: {message, documentation_url: 'https://docs.github.com/rest', status: String(status)}};
  if (what === 'lost') isLost = true;
  // Only that Bash gets it, and always while this call runs. Then GitHub answers as usual.
  if (what === 'signal') process.kill(bashOfStep(), signal);
  if (what === 'spoil' || what === 'cut') mistakes.push({what, ...mistake});
}
answer ??= answerOf(call);
for (const {what, entries, ...mistake} of answer.status < 300 ? mistakes : []) {
  if (what === 'spoil' && `${call.method} ${call.path}` === 'POST git/trees') answer.body = spoiled(answer.body, mistake);
  if (what === 'cut' && call.query.recursive !== undefined) answer.body = {...answer.body, tree: answer.body.tree.slice(0, entries), truncated: true};
}
if (isLost) stop('Patch "https://api.github.com": read tcp: connection reset by peer');

async function respond() {
  const isRight = answer.status < 300;
  if (found.include) process.stdout.write(`HTTP/2.0 ${answer.status}\r\nContent-Type: application/json\r\n\r\n`);
  if (!found.silent) {
    const isRaw = Buffer.isBuffer(answer.body);
    const isFiltered = found.jq !== undefined && isRight && !isRaw;
    process.stdout.write(isFiltered ? filtered(await loadJq(), answer.body, found.jq) : isRaw ? answer.body : JSON.stringify(answer.body));
  }
  if (!isRight) stop(`gh: ${answer.body.message} (HTTP ${answer.status})`);
}
void respond();
