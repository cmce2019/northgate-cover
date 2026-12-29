import {appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {imagesFile, madeUp, reference} from './deployed';
import {containersOf, DEPLOY, LOGIN_FILE, read, render, valuesIn, withoutOwnLogin, workload, workloads, type KubeObject, type Mount, type Volume} from './manifests';

/*
 * Development and production run the same extras/deploy/base: only the images, the number of API instances and the login.json with the name of
 * development are different. These tests need only Docker,
 * so they run in every ./verify.sh, and their message names each other difference.
 */
test.describe.configure({timeout: 3 * 60_000});

const DEV_IMAGES = 'overlays/dev/images/kustomization.yaml';
const PROD_IMAGES = 'overlays/prod/images/kustomization.yaml';
/** The workloads with one of the three images. The database has the same one everywhere. */
const OURS = ['api', 'keycloak', 'migrations', 'web'];

/** Every value of an object by its path. */
function valuesOf(value: unknown, path = ''): [path: string, value: string][] {
  if (typeof value !== 'object' || value === null || Object.keys(value).length === 0) {
    return [[path, JSON.stringify(value)]];
  }
  return Object.entries(value).flatMap(([key, one]) => valuesOf(one, Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key));
}

/**
 * What is different between the two overlays and may not be. Only development may have a login.json of its own (E26_AC3). Each line names the
 * object, the place and both values.
 */
function differences(dev: KubeObject[], prod: KubeObject[]): string[] {
  const [inDev, inProd] = [withoutOwnLogin(dev), prod].map((objects) => {
    const copy = structuredClone(objects);
    for (const {kind, name, spec, pod} of workloads(copy)) {
      if (OURS.includes(name)) {
        containersOf(pod).forEach((container) => { container.image = 'one of the three images'; });
      }
      if (kind === 'Deployment' && name === 'api') {
        delete spec.replicas;
      }
    }
    return new Map(copy.flatMap((object) => valuesOf(object).map(([path, value]) => [`${object.kind} ${object.metadata.name} ${path}`, value])));
  });
  return [...new Set([...inDev.keys(), ...inProd.keys()])].filter((key) => inDev.get(key) !== inProd.get(key))
    .map((key) => `${key}: dev ${inDev.get(key) ?? 'has nothing'}, prod ${inProd.get(key) ?? 'has nothing'}`);
}

/** The lines of argocd/dev.yaml that are not the ones of argocd/prod.yaml with `dev` in place of `prod`. */
function linesOfArgo(deploy: string): string[] {
  const [dev, prod] = ['dev', 'prod'].map((name) => {
    const file = join(deploy, 'argocd', `${name}.yaml`);
    expect(existsSync(file), `extras/deploy/argocd/${name}.yaml exists`).toBe(true);
    return readFileSync(file, 'utf8');
  });
  const [lines, wanted] = [dev.split('\n'), prod.replaceAll(/\bprod\b/g, 'dev').split('\n')];
  return Array.from({length: Math.max(lines.length, wanted.length)}, (_, index) => index).filter((index) => lines[index] !== wanted[index])
    .map((index) => `line ${index + 1}: ${lines[index] ?? 'nothing'}, not ${wanted[index] ?? 'nothing'}`);
}

/** Copies of extras/deploy/ that the test may change. */
async function withCopies<T>(body: (copy: (change: (deploy: string) => void) => string) => Promise<T>): Promise<T> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-overlays-')));
  try {
    return await body((change) => {
      const deploy = join(mkdtempSync(join(folder, 'copy-')), 'deploy');
      cpSync(DEPLOY, deploy, {recursive: true});
      change(deploy);
      return deploy;
    });
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

const expectImagesFile = () => expect(existsSync(join(DEPLOY, DEV_IMAGES)), `extras/deploy/${DEV_IMAGES} exists`).toBe(true);
const apis = (objects: KubeObject[]): number => workload(objects, 'Deployment', 'api').spec.replicas as number;

/** Development with one thing more: the overlay of the checkout below, and this patch on top of it. */
function patched(deploy: string, patch: string): void {
  renameSync(join(deploy, 'overlays/dev'), join(deploy, 'overlays/dev-of-the-checkout'));
  mkdirSync(join(deploy, 'overlays/dev'));
  writeFileSync(join(deploy, 'overlays/dev/kustomization.yaml'), `apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources: [../dev-of-the-checkout]
patches:
  - patch: |
${patch.split('\n').map((line) => `      ${line}`).join('\n')}
`);
}

/** The three parts of a login.json that is mounted over the one of the image. */
type OwnLogin = {map: KubeObject; volume: Volume; mount: Mount};
/** These objects with a login.json for `web`, after `change`. */
function withLogin(objects: KubeObject[], change: (login: OwnLogin) => void = () => {}): KubeObject[] {
  const copy = withoutOwnLogin(objects);
  const name = 'own-login-0123456789';
  const login: OwnLogin = {
    map: {apiVersion: 'v1', kind: 'ConfigMap', metadata: {name, namespace: 'northgate'}, data: {'login.json': '{}'}},
    volume: {name: 'own-login', configMap: {name}}, mount: {name: 'own-login', mountPath: LOGIN_FILE, subPath: 'login.json'},
  };
  change(login);
  const {pod} = workload(copy, 'Deployment', 'web');
  (pod.volumes ??= []).push(login.volume);
  (pod.containers[0].volumeMounts ??= []).push(login.mount);
  return [...copy, login.map];
}

const patchOfApi = (container: string) => `apiVersion: apps/v1
kind: Deployment
metadata: {name: api, namespace: northgate}
spec: {template: {spec: {containers: [{name: api, ${container}}]}}}`;

test('E22_AC4 development differs from production only in the images and in one API instance in place of two, and any other difference is named', async () => {
  // One after the other: without the first one, the second would leave its container.
  const dev = await render('overlays/dev');
  const prod = await render('overlays/prod');
  expect(differences(dev, prod)).toEqual([]);
  expect([apis(dev), apis(prod)]).toEqual([1, 2]);

  // The check is only worth something if it finds these.
  await withCopies(async (copy) => {
    const changed = (patch: string) => render('overlays/dev', copy((deploy) => patched(deploy, patch)));
    const [variable, memory, policy, database, web] = await Promise.all([
      changed(patchOfApi('env: [{name: ONLY_IN_DEVELOPMENT, value: "yes"}]')),
      changed(patchOfApi('resources: {limits: {memory: 123Mi}}')),
      changed('apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata: {name: db, namespace: northgate}\n$patch: delete'),
      changed(`apiVersion: apps/v1\nkind: StatefulSet\nmetadata: {name: db, namespace: northgate}
spec: {template: {spec: {containers: [{name: ${containersOf(workload(prod, 'StatefulSet', 'db').pod)[0].name}, image: "postgres:other"}]}}}`),
      changed('apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: web, namespace: northgate}\nspec: {replicas: 3}'),
    ]);
    const named = (objects: KubeObject[]) => differences(objects, prod).join('\n');
    expect(named(variable)).toMatch(/^Deployment api .*env.*ONLY_IN_DEVELOPMENT/m);
    expect(named(memory)).toMatch(/^Deployment api .*resources\.limits\.memory: dev "123Mi", prod "\w+"$/m);
    expect(named(policy)).toMatch(/^NetworkPolicy db .*dev has nothing/m);
    expect(named(database)).toMatch(/^StatefulSet db .*image: dev "postgres:other"/m);
    expect(named(web)).toBe('Deployment web spec.replicas: dev 3, prod 1');
  });

  // Of a login.json only the file itself is accepted, in `web` of development.
  expect(differences(withLogin(dev), prod)).toEqual([]);
  expect(differences(dev, withLogin(prod)).join('\n')).toMatch(/^ConfigMap own-login-0123456789 .*dev has nothing/m);
  const more = (change: (login: OwnLogin) => void) => differences(withLogin(dev, change), prod).join('\n');
  expect(more(({map}) => { map.data!['other.json'] = '{}'; })).toMatch(/^ConfigMap own-login-0123456789 data\.other\.json: dev "\{\}", prod has nothing$/m);
  expect(more(({map}) => { map.metadata.annotations = {a: 'b'}; })).toMatch(/^ConfigMap own-login-0123456789 metadata\.annotations\.a: /m);
  expect(more(({mount}) => { mount.mountPath = '/usr/share/nginx/html'; })).toMatch(/^Deployment web .*mountPath: dev "\/usr\/share\/nginx\/html"/m);
  expect(more(({mount}) => { delete mount.subPath; })).toMatch(/^Deployment web .*mountPath: dev "\/usr\/share\/nginx\/html\/login\.json"/m);
  expect(more(({volume}) => { volume.configMap!.defaultMode = 0o600; })).toMatch(/^Deployment web .*defaultMode: dev 384/m);
  const twice = withLogin(dev);
  workload(twice, 'Deployment', 'web').pod.containers[0].volumeMounts!.push({name: 'own-login', mountPath: '/etc/nginx/more'});
  expect(differences(twice, prod).join('\n')).toMatch(/^Deployment web .*mountPath: dev "\/etc\/nginx\/more"/m);
  const another = [...withLogin(dev), {apiVersion: 'v1', kind: 'ConfigMap', metadata: {name: 'more'}, data: {a: 'b'}}];
  expect(differences(another, prod).join('\n')).toMatch(/^ConfigMap more data\.a: dev "b", prod has nothing$/m);
});

test('E22_AC4 argocd/dev.yaml is argocd/prod.yaml with dev in place of prod, and any other difference is named', async () => {
  expect(linesOfArgo(DEPLOY)).toEqual([]);
  await withCopies(async (copy) => {
    const change = (from: string, to: string) => copy((deploy) => {
      const file = join(deploy, 'argocd/dev.yaml');
      const text = readFileSync(file, 'utf8');
      expect(text).toContain(from);
      writeFileSync(file, text.replace(from, to));
    });
    expect(linesOfArgo(change('prune: true', 'prune: false'))).toEqual([expect.stringContaining('prune: false')]);
    expect(linesOfArgo(change('targetRevision: deployed/dev', 'targetRevision: deployed/prod'))).toEqual([expect.stringContaining('targetRevision: deployed/prod, not')]);
    expect(linesOfArgo(copy((deploy) => appendFileSync(join(deploy, 'argocd/dev.yaml'), '# more\n')))).not.toEqual([]);
  });
});

test('E22_AC2 the images of development are exactly the ones of its own file, and production does not read it', async () => {
  expectImagesFile();
  await withCopies(async (copy) => {
    const [ofDev, ofProd] = [madeUp('development'), madeUp('production')];
    const deploy = copy((folder) => {
      writeFileSync(join(folder, DEV_IMAGES), imagesFile(ofDev));
      writeFileSync(join(folder, PROD_IMAGES), imagesFile(ofProd));
    });
    const images = (objects: KubeObject[]) => Object.fromEntries(workloads(objects).filter(({name}) => OURS.includes(name))
      .map(({name, pod}) => [name, containersOf(pod).map(({image}) => image)]));
    const [dev, prod] = await Promise.all([render('overlays/dev', deploy), render('overlays/prod', deploy)]);
    for (const [found, version] of [[images(dev), ofDev], [images(prod), ofProd]] as const) {
      expect(found).toEqual({
        migrations: [reference(version['northgate-api'])], api: [reference(version['northgate-api'])],
        keycloak: [reference(version['northgate-keycloak'])], web: [reference(version['northgate-web'])],
      });
    }
  });
});

test('E22_AC2 main has only an example of the images of development, which does not exist: the one of production with tags of main', async () => {
  expectImagesFile();
  const [dev, prod] = await Promise.all([valuesIn(DEV_IMAGES), valuesIn(PROD_IMAGES)]);
  const none = '0'.repeat(40);
  expect(prod.images.map(({newTag}: {newTag: string}) => newTag)).toEqual(Array(3).fill(`release-${none}`));
  expect(dev).toEqual({...prod, images: prod.images.map((image: object) => ({...image, newTag: `main-${none}`}))});
  // CI and check-release.sh read this form, each tag in a line of its own.
  const lines = readFileSync(join(DEPLOY, DEV_IMAGES), 'utf8').split('\n').filter((line) => line.includes('newTag'));
  expect(lines.map((line) => line.trim())).toEqual(Array(3).fill(`newTag: main-${none}`));
});

/** What `web` gets in the folder of the page, or around it: the place, the file of the ConfigMap, and the text. */
function filesOverThePage(objects: KubeObject[]): {place: string; name: string; text: string | undefined}[] {
  const {pod} = workload(objects, 'Deployment', 'web');
  const page = '/usr/share/nginx/html';
  return containersOf(pod).flatMap(({volumeMounts = []}) => volumeMounts as Mount[])
    .filter(({mountPath}) => `${mountPath}/`.startsWith(`${page}/`) || `${page}/`.startsWith(`${mountPath.replace(/\/$/, '')}/`))
    .map(({name, mountPath, subPath = ''}) => {
      const map = ((pod.volumes ?? []) as Volume[]).find((one) => one.name === name)?.configMap?.name ?? 'no ConfigMap';
      return {place: mountPath, name: map, text: objects.find(({kind, metadata}) => kind === 'ConfigMap' && metadata.name === map)?.data?.[subPath]};
    });
}

/** What the login.json of development has and may not have: it is the one of the image plus the name of the environment. */
function loginProblems(ofDevelopment: string, ofTheImage: string): string[] {
  const [found, wanted] = [new Map(valuesOf(JSON.parse(ofDevelopment))), new Map(valuesOf({...JSON.parse(ofTheImage), environment: 'Development'}))];
  return [...new Set([...found.keys(), ...wanted.keys()])].filter((key) => found.get(key) !== wanted.get(key))
    .map((key) => `${key}: ${found.get(key) ?? 'nothing'}, not ${wanted.get(key) ?? 'nothing'}`);
}

test('E26_AC3 overlays/dev gives the page the login.json of the image plus "environment": "Development", and any other difference is named', async () => {
  const ofTheImage = read('prueba/src/frontend/public/login.json');
  const files = filesOverThePage(await render('overlays/dev'));
  // Only this one file: a mount over the folder would hide the page.
  expect(files.map(({place}) => place)).toEqual([LOGIN_FILE]);
  const [{name, text}] = files;
  // The hash of its text, so that a change replaces the pod: a running one never sees a new file at a subPath.
  expect(name).toMatch(/-[0-9a-z]{10}$/);
  expect(text, `the file of the ConfigMap ${name} at the subPath of the mount`).toBeDefined();
  expect(loginProblems(text!, ofTheImage)).toEqual([]);

  // The check is only worth something if it finds these, on either side.
  const image = '{"issuer": "/a", "clientId": "b"}';
  expect(loginProblems('{"environment": "Development", "clientId": "b", "issuer": "/a"}', image)).toEqual([]);
  expect(loginProblems(image, image)).toEqual(['environment: nothing, not "Development"']);
  expect(loginProblems('{"issuer": "/a", "clientId": "b", "environment": "Production"}', image)).toEqual(['environment: "Production", not "Development"']);
  expect(loginProblems('{"issuer": "/other", "clientId": "b", "environment": "Development"}', image)).toEqual(['issuer: "/other", not "/a"']);
  expect(loginProblems('{"issuer": "/a", "environment": "Development"}', image)).toEqual(['clientId: nothing, not "b"']);
  expect(loginProblems('{"issuer": "/a", "clientId": "b", "environment": "Development", "more": 1}', image)).toEqual(['more: 1, not nothing']);
});

test('E26_AC3 only overlays/dev gives the page a login.json: production, the cluster northgate and the image have no name', async () => {
  const [dev, prod, local] = await Promise.all((['overlays/dev', 'overlays/prod', 'overlays/local'] as const).map((folder) => render(folder)));
  const named = (objects: KubeObject[]) => objects.filter(({kind, data = {}}) => kind === 'ConfigMap'
    && Object.values(data).some((text) => text.includes('"environment"')));
  expect({files: filesOverThePage(dev).length, maps: named(dev).length}, 'in development').toEqual({files: 1, maps: 1});
  for (const [name, objects] of Object.entries({prod, local})) {
    expect({files: filesOverThePage(objects), maps: named(objects)}, name).toEqual({files: [], maps: []});
  }
  expect(JSON.parse(read('prueba/src/frontend/public/login.json'))).not.toHaveProperty('environment');
});
