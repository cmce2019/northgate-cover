/*
 * The kubectl of false-program.cjs for extras/deploy/aks/aks.sh, which works with two clusters: the local one of kind and the one of the backend. The
 * access file says which one a call reaches, as for the real kubectl: its server, its authority, and a token if it has one. So a call with the
 * access of the wrong cluster changes the wrong cluster, and the test sees it there.
 *
 * Each cluster keeps its objects as they were sent, by `<namespace>/<kind>/<name>`. `world` of cluster.json is the local one, and it ends with its
 * node. aks.json is AKS, with the tokens that somebody asked for: see `Aks` in false-machine.ts.
 */
const {appendFileSync, existsSync, readFileSync, statSync} = require('node:fs');
const {join} = require('node:path');
const {parse, parseAllDocuments, stringify} = require('yaml');
const {now} = require('./false-state.cjs');
const {goTemplate} = require('./false-template.cjs');
const {jsonpath, REFRESHED, shownApplication, statusNow} = require('./false-argocd.cjs');

/** Options of kubectl with a value that the other scripts do not use. */
const WITH_VALUE = ['--duration', '--audience', '--from-literal', '--from-file', '--from-env-file', '--server', '-s', '--certificate-authority', '--token', '--user', '--cluster',
  '--namespace', '--field-manager', '--dry-run', '--kustomize', '-k', '--bound-object-kind', '--bound-object-name', '--overrides', '--image'];

/** The address and the authority of the API of the local cluster, from this machine and from its pods. */
const local = (name) => ({server: 'https://127.0.0.1:41999', inside: `https://${name}-control-plane:6443`, ca: Buffer.from(`authority of ${name}`).toString('base64')});

/** What kind writes in its access file. */
const accessOfKind = (name) => stringify({
  apiVersion: 'v1', kind: 'Config', 'current-context': `kind-${name}`, preferences: {},
  clusters: [{name: `kind-${name}`, cluster: {'certificate-authority-data': local(name).ca, server: local(name).server}}],
  contexts: [{name: `kind-${name}`, context: {cluster: `kind-${name}`, user: `kind-${name}`}}],
  users: [{name: `kind-${name}`, user: {'client-certificate-data': 'Y2VydGlmaWNhdGU=', 'client-key-data': 'a2V5'}}],
}, {lineWidth: 0});

const KINDS = {
  Namespace: 'namespace namespaces ns', Secret: 'secret secrets', ConfigMap: 'configmap configmaps cm', Service: 'service services svc', Pod: 'pod pods po', Node: 'node nodes no',
  Deployment: 'deployment deployments deploy', ReplicaSet: 'replicaset replicasets rs', StatefulSet: 'statefulset statefulsets sts', Job: 'job jobs',
  PersistentVolumeClaim: 'persistentvolumeclaim persistentvolumeclaims pvc', NetworkPolicy: 'networkpolicy networkpolicies netpol',
  CiliumNetworkPolicy: 'ciliumnetworkpolicy ciliumnetworkpolicies cnp', CustomResourceDefinition: 'customresourcedefinition customresourcedefinitions crd crds',
  ServiceAccount: 'serviceaccount serviceaccounts sa', Role: 'role roles', RoleBinding: 'rolebinding rolebindings', ClusterRole: 'clusterrole clusterroles',
  ClusterRoleBinding: 'clusterrolebinding clusterrolebindings', Application: 'application applications app apps', AppProject: 'appproject appprojects appproj appprojs',
  Gateway: 'gateway gateways', HTTPRoute: 'httproute httproutes', SnippetsPolicy: 'snippetspolicy snippetspolicies', SnippetsFilter: 'snippetsfilter snippetsfilters',
};
const kindOf = (word) => Object.keys(KINDS).find((kind) => KINDS[kind].split(' ').includes(word.split('.')[0].toLowerCase()));
const WITHOUT_NAMESPACE = ['Namespace', 'Node', 'CustomResourceDefinition', 'ClusterRole', 'ClusterRoleBinding'];
/** The objects of the gateway that the overlay of the page has. The login and Keycloak are not among them. */
const OF_THE_GATEWAY = {Gateway: ['northgate'], HTTPRoute: ['api', 'web'], SnippetsPolicy: ['northgate'], SnippetsFilter: ['api', 'web']};
/** What each account may read, from the table of the story. */
const READS = {
  argocd: ['Service', 'Deployment', 'StatefulSet', 'Job', 'NetworkPolicy', 'CiliumNetworkPolicy', 'Pod', 'PersistentVolumeClaim', 'ReplicaSet'], page: ['Pod', 'Service', 'Deployment'],
};
const EMPTY = {objects: {}, applications: {}};
const [BACKEND, PAGE] = ['northgate-prod', 'northgate'];

module.exports = function aks({args, words, option, options, has, input, load, save, say, end, skip, selects, needCluster, folder, run, name: NAME, program}) {
  const here = local(NAME);
  const text = (file) => (['-', '/dev/stdin', '/dev/fd/0'].includes(file) ? input : existsSync(file) ? readFileSync(file, 'utf8') : end(1, `error: open ${file}: no such file or directory`));
  let access;

  /** The access of this call, read once: it can be a pipe. */
  function readAccess() {
    if (access) return access;
    const file = option('--kubeconfig') ?? process.env.KUBECONFIG;
    // The real one would take ~/.kube/config.
    if (!file) end(1, 'The connection to the server localhost:8080 was refused - did you specify the right host or port?');
    const config = parse(text(file)) ?? {};
    const contextName = option('--context', '--kube-context') ?? config['current-context'];
    const byName = (list, wanted) => (config[list] ?? []).find(({name}) => name === wanted);
    const context = byName('contexts', contextName)?.context;
    if (option('--context', '--kube-context') && !context) end(1, `error: context "${contextName}" does not exist`);
    const cluster = byName('clusters', option('--cluster') ?? context?.cluster)?.cluster ?? {};
    const user = byName('users', option('--user') ?? context?.user)?.user ?? {};
    const authority = option('--certificate-authority') ?? cluster['certificate-authority'];
    access = {
      file, config, contextName, cluster, user, namespace: context?.namespace,
      server: option('--server', '-s') ?? cluster.server, ca: authority ? Buffer.from(text(authority)).toString('base64') : cluster['certificate-authority-data'],
      isInsecure: cluster['insecure-skip-tls-verify'] === true || args.some((arg) => /^--insecure-skip-tls-verify(=true)?$/.test(arg)),
      token: option('--token') ?? user.token,
    };
    return access;
  }

  /** `local`, `aks`, or nothing for an address at which nobody answers this machine. */
  function target() {
    const {server} = readAccess();
    const same = (address) => server?.replace(/\/$/, '') === address;
    return same(here.server) ? 'local' : same(load('aks.json').server) ? 'aks' : undefined;
  }

  const world = () => (target() === 'local' ? load('cluster.json').world : load('aks.json').world) ?? structuredClone(EMPTY);
  function change(edit) {
    const file = target() === 'local' ? 'cluster.json' : 'aks.json';
    const all = load(file);
    const changed = all.world ?? structuredClone(EMPTY);
    edit(changed);
    save(file, {...all, world: changed});
  }

  /** Until here every call is only words. From here it needs its cluster, the right authority and somebody who may do this. */
  function connect() {
    const {server, ca, isInsecure, token, user} = readAccess();
    const where = target();
    if (where === 'local') needCluster();
    const {isSilent, ca: caOfAks, tokens, refuses = []} = load('aks.json');
    if (!where) end(1, `Unable to connect to the server: dial tcp: lookup ${/^\w+:\/\/([^/:]*)/.exec(server ?? '')?.[1]}: no such host`);
    if (where === 'aks' && isSilent) {
      skip(30);
      end(1, 'Unable to connect to the server: dial tcp 203.0.113.9:443: i/o timeout');
    }
    if (isInsecure) end(64, 'The false kubectl does not talk to a server whose certificate nobody checks');
    if (ca !== (where === 'local' ? here.ca : caOfAks)) end(1, 'Unable to connect to the server: tls: failed to verify certificate: x509: certificate signed by unknown authority');
    if (token === undefined) {
      if (user['client-certificate-data'] || user.exec) return undefined;
      end(1, 'error: You must be logged in to the server (Unauthorized)');
    }
    const found = tokens.find((one) => one.token === token);
    if (!found || found.where !== where || refuses.includes(found.account)) end(1, 'error: You must be logged in to the server (Unauthorized)');
    return found.account;
  }

  /** The namespace of the call, or of the object that it sends. */
  const namespaceOf = (object) => option('--namespace', '-n') ?? object?.metadata?.namespace ?? readAccess().namespace ?? 'default';
  const keyOf = (kind, name, namespace) => `${WITHOUT_NAMESPACE.includes(kind) ? '' : namespace}/${kind}/${name}`;
  const hasNamespace = (name) => ['default', 'kube-system'].includes(name) || world().objects[keyOf('Namespace', name)] !== undefined
    || (target() === 'local' && (load('cluster.json').namespaces ?? []).includes(name));
  const notFound = (kind, name) => `Error from server (NotFound): ${KINDS[kind].split(' ')[1]} "${name}" not found`;

  function shown(output, object) {
    if (output === '' || output === 'wide') return `NAME\n${(object.items ?? [object]).map(({metadata}) => metadata.name).join('\n')}\n`;
    if (output === 'name') return (object.items ?? [object]).map(({kind, metadata}) => `${kind.toLowerCase()}/${metadata.name}\n`).join('');
    if (output === 'json') return `${JSON.stringify(object)}\n`;
    if (output === 'yaml') return stringify(object);
    if (output.startsWith('jsonpath=')) return jsonpath(output.slice('jsonpath='.length), object);
    if (output.startsWith('go-template=')) return goTemplate(output.slice('go-template='.length), object);
    return end(64, `The false kubectl does not know the output ${output}`);
  }
  const output = () => option('--output', '-o') ?? '';

  function config() {
    const {config: all, contextName, file} = readAccess();
    if (words[1] === 'current-context') return say(contextName);
    if (words[1] !== 'view') end(64, `The false kubectl does not know config ${words[1]}`);
    const view = structuredClone(all);
    if (has('--minify') || args.includes('--minify=true')) {
      const {context} = view.contexts.find(({name}) => name === contextName);
      Object.assign(view, {
        contexts: view.contexts.filter(({name}) => name === contextName), clusters: view.clusters.filter(({name}) => name === context.cluster),
        users: view.users.filter(({name}) => name === context.user), 'current-context': contextName,
      });
    }
    if (!has('--raw') && !args.includes('--raw=true')) {
      view.clusters.forEach(({cluster}) => { if (cluster['certificate-authority-data']) cluster['certificate-authority-data'] = 'DATA+OMITTED'; });
      view.users.forEach(({user}) => { for (const key of Object.keys(user).filter((one) => /-data$|^token$/.test(one))) user[key] = key === 'token' ? 'REDACTED' : 'DATA+OMITTED'; });
    }
    if (file === undefined) end(1);
    process.stdout.write(shown(output() || 'yaml', view));
  }

  /** `application/a application/b`, `application a b`, `gateway,httproute` or only the kind. */
  function asked(list) {
    const pairs = list.some((word) => word.includes('/')) ? list.map((word) => word.split('/')) : list[0].split(',').flatMap((type) => (list.length > 1 ? list.slice(1).map((one) => [type, one]) : [[type]]));
    return pairs.map(([type, name]) => ({kind: kindOf(type) ?? end(1, `error: the server doesn't have a resource type "${type}"`), name}));
  }

  const isPageThere = () => Object.values(world().applications).some(({half}) => half === 'page');

  /** The objects of this kind, also the ones that Kubernetes, the gateway and Argo CD make by themselves. */
  function objectsOf(kind, namespace) {
    const sent = Object.entries(world().objects).filter(([key]) => key.startsWith(`${WITHOUT_NAMESPACE.includes(kind) ? '' : namespace}/${kind}/`)).map(([, object]) => object);
    const isLocal = target() === 'local';
    if (kind === 'Node') return [{kind, metadata: {name: isLocal ? `${NAME}-control-plane` : 'aks-1'}, status: {conditions: [{type: 'Ready', status: 'True'}]}}];
    if (kind === 'Application') return namespace === 'argocd' ? Object.values(world().applications).map(applicationOf) : [];
    if (kind === 'Namespace' && isLocal) {
      return [...sent, ...(load('cluster.json').namespaces ?? []).map((name) => ({kind, metadata: {name}, status: {phase: 'Active'}}))];
    }
    if (isLocal && namespace === PAGE && OF_THE_GATEWAY[kind] && isPageThere()) {
      return OF_THE_GATEWAY[kind].map((name) => {
        const conditions = ['Accepted', 'Programmed', 'ResolvedRefs'].map((type) => ({type, status: 'True', reason: type, message: `${type} is true`}));
        const place = {HTTPRoute: 'parents', SnippetsPolicy: 'ancestors', SnippetsFilter: 'controllers'}[kind];
        return {kind, metadata: {name, namespace}, status: place ? {[place]: [{conditions}]} : {conditions}};
      });
    }
    const isBackendThere = () => Object.values((load('cluster.json').world ?? EMPTY).applications).some(({half}) => half === 'backend');
    const names = isLocal && namespace === PAGE && isPageThere() ? ['tunnel', 'web'] : namespace === BACKEND && isBackendThere() ? ['api'] : [];
    if (kind === 'Deployment') {
      return names.map((name) => ({
        apiVersion: 'apps/v1', kind, metadata: {name, namespace}, spec: {replicas: 1},
        status: {conditions: [{type: 'Available', status: 'True'}, {type: 'Progressing', status: 'True', reason: 'NewReplicaSetAvailable'}]},
      }));
    }
    if (kind === 'Pod') return [...names, ...(isLocal && namespace === PAGE ? ['northgate-nginx'] : [])].map((name) => ({kind, metadata: {name: `${name}-1`, namespace}, status: {phase: 'Running'}}));
    return sent;
  }

  /** What Argo CD says of an application whose cluster or project does not fit: it does not even look at Git. */
  function problemOf({spec}) {
    const {objects} = world();
    const {server, namespace} = spec.destination ?? {};
    const project = objects[`argocd/AppProject/${spec.project}`]?.spec;
    const secrets = Object.entries(objects).filter(([key, {metadata}]) => key.startsWith('argocd/Secret/') && metadata.labels?.['argocd.argoproj.io/secret-type'] === 'cluster');
    if (server !== 'https://kubernetes.default.svc' && !secrets.some(([, secret]) => valuesOf(secret).server === server)) return `cluster "${server}" not found`;
    if (!project) return `application references project ${spec.project} which does not exist`;
    if (!(project.destinations ?? []).some((one) => one.server === server && one.namespace === namespace)) return `application destination server '${server}' and namespace '${namespace}' do not match any of the allowed destinations`;
    if (!(project.sourceRepos ?? []).includes(spec.source?.repoURL)) return `application repo ${spec.source?.repoURL} is not permitted in project`;
    return undefined;
  }

  function applicationOf(one) {
    const problem = problemOf(one);
    const all = problem ? {...one, steps: [], status: {sync: 'Unknown', health: 'Unknown', condition: problem}} : one;
    return {...shownApplication(all), metadata: {...shownApplication(all).metadata, name: one.name}, spec: one.spec};
  }

  const wayOf = (half) => load('argocd.json')[half] ?? {};

  /** Argo CD begins with a new one. One that is there gets the new text and goes on. */
  function putApplication(object) {
    const {metadata: {name}, spec} = object;
    if (!load('cluster.json').releases.some(({namespace, labels}) => namespace === 'argocd' && labels.status === 'deployed')) {
      end(1, `error: resource mapping not found for name: "${name}" namespace: "argocd": no matches for kind "${object.kind}" in version "argoproj.io/v1alpha1"\nensure CRDs are installed first`);
    }
    if (object.kind !== 'Application') return;
    const half = /\/page\/?$/.test(spec.source?.path ?? '') ? 'page' : 'backend';
    change((all) => { all.applications[name] = all.applications[name] ? {...all.applications[name], spec} : {name, spec, half, since: now(folder), steps: wayOf(half).afterCreate}; });
  }

  function changeApplication(name, {isRefreshed, operation}) {
    const one = world().applications[name] ?? end(1, `Error from server (NotFound): applications.argoproj.io "${name}" not found`);
    const {afterRefresh, afterOperation, refreshSeconds} = wayOf(one.half);
    const before = {status: statusNow(one), since: now(folder)};
    if (isRefreshed) change((all) => Object.assign(all.applications[name], {refreshedAt: now(folder), refreshSeconds, ...(afterRefresh ? {...before, operation: undefined, steps: afterRefresh} : {})}));
    if (operation) {
      appendFileSync(join(folder, 'operations.txt'), `${JSON.stringify({...operation, application: name})}\n`);
      change((all) => Object.assign(all.applications[name], {...before, operation, steps: afterOperation ?? wayOf(one.half).afterCreate}));
    }
  }

  /** The values of a Secret, however they were written. */
  const valuesOf = ({data = {}, stringData = {}}) => ({...Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Buffer.from(value, 'base64').toString('utf8')])), ...stringData});

  let sentObjects;
  /** Everything that the call sends, read once. */
  function sent() {
    if (sentObjects) return sentObjects;
    const files = options('--filename', '-f').flatMap((file) => {
      if (existsSync(file) && statSync(file).isDirectory()) end(64, 'The false kubectl reads no folder');
      return file.split(',');
    });
    sentObjects = files.flatMap((file) => parseAllDocuments(text(file), {merge: true})).map((document) => {
      if (document.errors.length > 0) end(1, `error: error parsing: ${document.errors[0].message}`);
      return document.toJS();
    }).filter(Boolean).flatMap((object) => (object.kind === 'List' ? object.items : [object]));
    return sentObjects;
  }

  /** `create secret generic`, `create configmap` and `create namespace`. */
  function madeOfWords() {
    const [, type, ...rest] = words;
    const kind = kindOf(type ?? '');
    if (!['Namespace', 'Secret', 'ConfigMap'].includes(kind)) return undefined;
    const name = rest.at(-1);
    if (kind === 'Namespace') return {apiVersion: 'v1', kind, metadata: {name}};
    const pair = (one) => [one.slice(0, one.indexOf('=')), one.slice(one.indexOf('=') + 1)];
    const values = Object.fromEntries([
      ...options('--from-literal').map(pair), ...options('--from-file').map(pair).map(([key, file]) => [key, text(file)]),
      ...options('--from-env-file').flatMap((file) => text(file).split('\n').filter((line) => line.includes('=')).map(pair)),
    ]);
    return {apiVersion: 'v1', kind, metadata: {name, namespace: namespaceOf()}, [kind === 'Secret' ? 'stringData' : 'data']: values};
  }

  function put(object, verb) {
    const {kind, metadata: {name}} = object;
    const namespace = namespaceOf(object);
    if (object.metadata.namespace && namespace !== object.metadata.namespace) end(1, `error: the namespace from the provided object "${object.metadata.namespace}" does not match the namespace "${namespace}".`);
    if (!WITHOUT_NAMESPACE.includes(kind) && !hasNamespace(namespace)) end(1, `Error from server (NotFound): error when creating: namespaces "${namespace}" not found`);
    if (['Application', 'AppProject'].includes(kind)) putApplication(object);
    if (kind === 'Application') return;
    const key = keyOf(kind, name, namespace);
    if (verb === 'create' && (world().objects[key] || (kind === 'Namespace' && hasNamespace(name)))) end(1, `Error from server (AlreadyExists): ${KINDS[kind]?.split(' ')[1]} "${name}" already exists`);
    // Kubernetes keeps the values of a Secret in Base64.
    const {stringData, ...rest} = object;
    const kept = stringData ? {...rest, data: {...object.data, ...Object.fromEntries(Object.entries(stringData).map(([one, value]) => [one, Buffer.from(String(value)).toString('base64')]))}} : object;
    change((all) => { all.objects[key] = {...kept, metadata: {...kept.metadata, ...(WITHOUT_NAMESPACE.includes(kind) ? {} : {namespace})}}; });
  }

  function createToken() {
    const account = words.at(-1);
    const [namespace, where] = [namespaceOf(), target()];
    if (!world().objects[`${namespace}/ServiceAccount/${account}`]) end(1, `error: failed to create token: serviceaccounts "${account}" not found`);
    const all = load('aks.json');
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    // Kubernetes can give less than somebody asks for.
    const token = [part({alg: 'RS256', kid: 'false'}), part({exp: Date.parse(all.tokensEnd) / 1000, sub: `system:serviceaccount:${namespace}:${account}`, jti: `token-${all.tokens.length + 1}`}),
      Buffer.from(`signature ${all.tokens.length + 1} of ${account}`).toString('base64url')].join('.');
    save('aks.json', {...all, tokens: [...all.tokens, {token, account, namespace, where, run, duration: option('--duration')}]});
    const answer = {apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', metadata: {name: account, namespace}, status: {token, expirationTimestamp: all.tokensEnd}};
    process.stdout.write(output() === '' ? `${token}\n` : shown(output(), answer));
  }

  function get() {
    const raw = option('--raw');
    if (raw) return say(/^\/version/.test(raw) ? '{"major":"1","minor":"37"}' : 'ok');
    const [namespace, selector, list] = [namespaceOf(), option('--selector', '-l'), asked(words.slice(1))];
    if (selector && list[0].kind === 'Secret') {
      const found = load('cluster.json').releases.filter((release) => release.namespace === namespace && selects(selector, release.labels));
      return found.forEach(({name}) => say(output() === 'name' ? `secret/${name}` : name));
    }
    if (list.some(({kind}) => kind === 'Application')) skip(load('argocd.json').answerSeconds ?? 0);
    const found = list.flatMap(({kind, name}) => {
      const all = objectsOf(kind, namespace);
      if (name === undefined) return all;
      const one = all.find(({metadata}) => metadata.name === name);
      if (!one && !has('--ignore-not-found') && !args.includes('--ignore-not-found=true')) end(1, notFound(kind, name));
      return one ? [one] : [];
    });
    const isOne = list.length === 1 && list[0].name !== undefined;
    if (isOne && found.length === 0) return;
    process.stdout.write(shown(output(), isOne ? found[0] : {apiVersion: 'v1', kind: 'List', items: found}));
  }

  async function wait() {
    const [, path, wanted] = /^jsonpath=["']?{(.+)}["']?(?:=(.*))?$/.exec(option('--for') ?? '') ?? [];
    const [, amount = '30', unit = 's'] = /^(\d+)(s|m|h)$/.exec(option('--timeout') ?? '') ?? [];
    const limit = now(folder) + Number(amount) * {s: 1000, m: 60_000, h: 3_600_000}[unit];
    const list = asked(words.slice(1));
    // The real one installs them with the gateway.
    if (list.every(({kind}) => kind === 'CustomResourceDefinition')) return;
    for (const {kind, name} of list) {
      const isThere = () => {
        const one = objectsOf(kind, namespaceOf()).find(({metadata}) => metadata.name === name);
        const value = one && (path === undefined ? 'there' : jsonpath(`{${path}}`, one));
        return Boolean(value) && (wanted === undefined || value === wanted);
      };
      if (option('--for') !== 'create' && !objectsOf(kind, namespaceOf()).some(({metadata}) => metadata.name === name)) end(1, notFound(kind, name));
      while (!isThere()) {
        if (now(folder) > limit) end(1, `error: timed out waiting for the condition on ${KINDS[kind].split(' ')[1]}/${name}`);
        skip(kind === 'Application' ? Math.max(1, load('argocd.json').answerSeconds ?? 0) : 1);
        await new Promise((done) => setTimeout(done, 50));
      }
    }
  }

  function patch() {
    const [{kind, name}] = asked(words.slice(1));
    const body = JSON.parse(option('--patch', '-p') ?? text(option('--patch-file')));
    if (kind === 'Application') return changeApplication(name, {isRefreshed: body.metadata?.annotations?.[REFRESHED] !== undefined, operation: body.operation});
    const key = keyOf(kind, name, namespaceOf());
    if (!world().objects[key]) end(1, notFound(kind, name));
    const merge = (one, other) => Object.fromEntries([...new Set([...Object.keys(one), ...Object.keys(other)])].map((field) => [field,
      other[field] !== null && typeof other[field] === 'object' && !Array.isArray(other[field]) ? merge(one[field] ?? {}, other[field]) : field in other ? other[field] : one[field]]));
    put(merge(world().objects[key], body), 'apply');
  }

  /** `annotate` and `label`. */
  function mark(place) {
    const isPair = (word) => /^[^=]+=/.test(word) || /-$/.test(word);
    const pairs = Object.fromEntries(words.slice(1).filter((word) => word.includes('=')).map((word) => [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)]));
    const list = asked(words.slice(1).filter((word) => !isPair(word)));
    for (const {kind, name} of list.flatMap((one) => (one.name ? [one] : objectsOf(one.kind, namespaceOf()).map(({metadata}) => ({kind: one.kind, name: metadata.name}))))) {
      if (kind === 'Application') {
        changeApplication(name, {isRefreshed: REFRESHED in pairs});
      } else {
        const key = keyOf(kind, name, namespaceOf());
        if (!world().objects[key] && !hasNamespace(name)) end(1, notFound(kind, name));
        change((all) => {
          const one = all.objects[key] ?? {apiVersion: 'v1', kind, metadata: {name}};
          all.objects[key] = {...one, metadata: {...one.metadata, [place]: {...one.metadata[place], ...pairs}}};
        });
      }
    }
  }

  function remove() {
    const [selector, namespace] = [option('--selector', '-l'), namespaceOf()];
    if (selector) {
      const all = load('cluster.json');
      return save('cluster.json', {...all, releases: all.releases.filter((release) => release.namespace !== namespace || !selects(selector, release.labels))});
    }
    for (const {kind, name} of options('--filename', '-f').length > 0 ? sent().map((object) => ({kind: object.kind, name: object.metadata.name})) : asked(words.slice(1))) {
      const key = keyOf(kind, name, namespace);
      if (!world().objects[key] && !has('--ignore-not-found')) end(1, notFound(kind, name));
      change((all) => { delete all.objects[key]; });
    }
  }

  /** The run of the script that asked for the token in the access of the page, as a pod that starts now reads it. */
  function runOfAccess() {
    const text = Object.values(valuesOf(world().objects[`${PAGE}/Secret/northgate-backend-access`] ?? {})).join();
    return load('aks.json').tokens.find(({token}) => text.includes(token))?.run;
  }

  function rollout() {
    const list = asked(words.slice(2));
    for (const {kind, name} of list.flatMap((one) => (one.name ? [one] : objectsOf(one.kind, namespaceOf()).map(({metadata}) => ({kind: one.kind, name: metadata.name}))))) {
      if (!objectsOf(kind, namespaceOf()).some(({metadata}) => metadata.name === name)) end(1, notFound(kind, name));
      if (words[1] === 'restart') appendFileSync(join(folder, 'restarts.txt'), `${JSON.stringify({name, operations: 0, run, accessOf: runOfAccess()})}\n`);
    }
  }

  /** What a token may ask. A person may do everything. */
  function check(account) {
    const [verb] = words;
    if (account === undefined || verb === 'version' || verb === 'auth' || (verb === 'get' && option('--raw'))) return;
    const refused = verb !== 'get' ? verb : asked(words.slice(1)).map(({kind}) => kind).find((kind) => namespaceOf() !== BACKEND || !READS[account]?.includes(kind));
    if (refused) end(1, `Error from server (Forbidden): ${refused} is forbidden: User "system:serviceaccount:${BACKEND}:${account}" cannot do this in the namespace "${namespaceOf()}"`);
  }

  async function kubectl() {
    const [verb] = words;
    if (verb === 'version' && has('--client')) return say('Client Version: v1.37.0');
    if (verb === 'config') return config();
    const isDry = (option('--dry-run') ?? '') === 'client';
    if (verb === 'create' && isDry) return process.stdout.write(shown(output() || 'yaml', madeOfWords() ?? sent()[0]));
    check(connect());
    if (verb === 'version') return say('Server Version: v1.37.2');
    if (verb === 'auth') return say(words[1] === 'whoami' ? 'ATTRIBUTE VALUE' : 'yes');
    if (verb === 'create' && words[1] === 'token') return createToken();
    if (verb === 'create' || verb === 'apply' || verb === 'replace') {
      if (options('--kustomize', '-k').length > 0) end(64, 'The false kubectl renders no folder: Argo CD does it');
      const one = verb === 'create' && options('--filename', '-f').length === 0 ? madeOfWords() ?? end(64, `The false kubectl does not know create ${words[1]}`) : undefined;
      return (one ? [one] : sent()).forEach((object) => put(object, verb));
    }
    if (verb === 'logs' && load('modes.json').isLogEmpty) return;
    if (verb === 'logs') return process.stdout.write(readFileSync(join(folder, 'gateway-log.txt'), 'utf8'));
    const verbs = {get, wait, patch, delete: remove, rollout, annotate: () => mark('annotations'), label: () => mark('labels')};
    if (!verbs[verb]) end(64, `The false kubectl does not know ${verb}`);
    return verbs[verb]();
  }

  return {
    kubectl,
    /** helm works only with the local cluster here: nothing else is installed by a chart. */
    helm() {
      if (words[0] === 'version') return;
      connect();
      if (target() !== 'local') end(1, 'Error: this chart is not for the cluster of the backend');
    },
    /** What the test can name in a fault: the cluster, and the kinds that the call sends. */
    marks() {
      if (!option('--kubeconfig') && !process.env.KUBECONFIG) return [];
      const isMade = words[0] === 'create' && ['secret', 'configmap', 'namespace', 'ns', 'cm'].includes(words[1]);
      const objects = program !== 'kubectl' ? [] : options('--filename', '-f').length > 0 ? sent() : isMade ? [madeOfWords()] : [];
      const kinds = objects.map(({kind}) => `<${kind}>`);
      return [`@${target() ?? 'nobody'}`, ...(readAccess().token ? ['@token'] : []), ...new Set(kinds)];
    },
  };
};
module.exports.accessOfKind = accessOfKind;
module.exports.local = local;
module.exports.WITH_VALUE = WITH_VALUE;
