import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect} from '@playwright/test';
import {docker, execute} from '../checkout';
import type {Answer} from '../errors/problem';
import {ofKind, read, type KubeObject} from './manifests';

/*
 * The answers that Nginx writes itself, with Compose and at the gateway, without a cluster and without the application behind it.
 * The gateway puts the snippets in a normal configuration of Nginx, so the Nginx of the page can run them too.
 */
const DOCKERFILE = read('prueba/src/frontend/Dockerfile');
const [, IMAGE] = /^FROM (\S*nginx\S*)$/m.exec(DOCKERFILE) ?? [];
/** The other files of the configuration, in the places that the Dockerfile gives them: `default.conf` can include them. */
const OTHER_FILES = [...DOCKERFILE.matchAll(/^COPY (nginx\/\S+) (\S+)$/gm)].filter(([, file]) => file !== 'nginx/default.conf');
/** Nothing listens there, so the requests that would leave Nginx get its 503. */
export const NOBODY = 'http://127.0.0.1:9';

type Snippet = {context: string; value: string};
type Rule = {matches: {path: {type: string; value: string}}[]; filters?: {extensionRef?: {name: string}}[]};

/** What nginx/default.conf is with Compose. */
export const configurationOfCompose = (): string => read('prueba/src/frontend/nginx/default.conf');

/** The snippets of the policy in their places, and one location for each route with the snippets of its filter. */
export function configurationOfGateway(objects: KubeObject[]): string {
  const valuesIn = (all: KubeObject[], context: string): string =>
    all.flatMap(({spec}) => (spec.snippets as Snippet[])).filter((one) => one.context === context).map(({value}) => value).join('\n');
  const [policies, filters] = [ofKind(objects, 'SnippetsPolicy'), ofKind(objects, 'SnippetsFilter')];
  const rules = ofKind(objects, 'HTTPRoute').flatMap(({spec}) => spec.rules as Rule[]);
  const locations = rules.flatMap(({matches, filters: used = []}) => matches.map(({path: {type, value}}) => {
    const names = used.map(({extensionRef}) => extensionRef?.name);
    const place = type === 'RegularExpression' ? `~ "^${value}"` : value;
    return `location ${place} {\n${valuesIn(filters.filter(({metadata}) => names.includes(metadata.name)), 'http.server.location')}
      proxy_pass ${NOBODY};\n}`;
  }));
  expect(locations.length, 'routes of the gateway').toBeGreaterThan(0);
  return `${valuesIn(policies, 'http')}\nserver {\nlisten 8080;\n${valuesIn(policies, 'http.server')}\n${locations.join('\n')}\n}\n`;
}

/** Runs one Nginx with this configuration. The requests start inside its container, which `id` names, so it needs no port of this machine. */
export async function withNginx(configuration: string, body: (ask: (...paths: string[]) => Promise<Answer[]>, id: string) => Promise<void>): Promise<void> {
  expect(IMAGE, 'the image of Nginx in the Dockerfile of the page').toMatch(/@sha256:/);
  const folder = mkdtempSync(join(tmpdir(), 'northgate-nginx-'));
  // On Linux a container with a network can break a page that another test loads (E05).
  const id = await docker('create', '--network', 'none', IMAGE);
  try {
    writeFileSync(join(folder, 'default.conf'), configuration, {mode: 0o644});
    // A mount does not work where the evals run.
    await docker('cp', join(folder, 'default.conf'), `${id}:/etc/nginx/conf.d/default.conf`);
    for (const [, file, place] of OTHER_FILES) {
      writeFileSync(join(folder, 'other.conf'), read(`prueba/src/frontend/${file}`), {mode: 0o644});
      await docker('cp', join(folder, 'other.conf'), `${id}:${place}`);
    }
    await docker('start', id);
    // A wrong configuration ends the container, and then its log says why.
    await expect.poll(async () => (await docker('inspect', '--format', '{{.State.Running}}', id)) === 'true'
      ? docker('exec', id, 'curl', '-s', '-o', '/dev/null', 'http://127.0.0.1:8080/api').then(() => 'answers', () => 'starts')
      : execute('docker', ['logs', id]).then(({output}) => `ended: ${output}`), {message: 'Nginx', timeout: 30_000}).toBe('answers');
    await body((...paths) => askInside(id, paths), id);
  } finally {
    await docker('rm', '--force', '--volumes', id);
    rmSync(folder, {recursive: true, force: true});
  }
}

const [FIELD, END] = ['\u0001', '\u0002'];
const HEADERS = ['content-type', 'x-correlation-id', 'cache-control'];

/** One request after another, with each address as it is written here. */
async function askInside(id: string, paths: string[]): Promise<Answer[]> {
  const line = `${FIELD}%{http_code}${HEADERS.map((name) => `${FIELD}%header{${name}}`).join('')}${END}`;
  const text = await docker('exec', id, 'curl', '-s', '--globoff', '--path-as-is', '-w', line, ...paths.map((path) => `http://127.0.0.1:8080${path}`));
  const answers = text.split(END).slice(0, -1).map((one) => {
    const [body, status, ...values] = one.split(FIELD);
    return {status: Number(status), headers: Object.fromEntries(HEADERS.map((name, index) => [name, values[index]])), body};
  });
  expect(answers).toHaveLength(paths.length);
  return answers;
}
