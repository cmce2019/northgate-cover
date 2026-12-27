import {appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {imagesFile, madeUp, reference} from './deployed';
import {containersOf, DEPLOY, render, valuesIn, workload, workloads, type KubeObject} from './manifests';

/*
 * Development and production run the same deploy/base: only the images and the number of API instances are different. These tests need only Docker,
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

/** What is different between two overlays and may not be. Each line names the object, the place and both values. */
function differences(dev: KubeObject[], prod: KubeObject[]): string[] {
  const [inDev, inProd] = [dev, prod].map((objects) => {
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
    expect(existsSync(file), `deploy/argocd/${name}.yaml exists`).toBe(true);
    return readFileSync(file, 'utf8');
  });
  const [lines, wanted] = [dev.split('\n'), prod.replaceAll(/\bprod\b/g, 'dev').split('\n')];
  return Array.from({length: Math.max(lines.length, wanted.length)}, (_, index) => index).filter((index) => lines[index] !== wanted[index])
    .map((index) => `line ${index + 1}: ${lines[index] ?? 'nothing'}, not ${wanted[index] ?? 'nothing'}`);
}

/** Copies of deploy/ that the test may change. */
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

const expectImagesFile = () => expect(existsSync(join(DEPLOY, DEV_IMAGES)), `deploy/${DEV_IMAGES} exists`).toBe(true);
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
