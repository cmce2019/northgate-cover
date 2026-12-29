import {existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {docker, execute} from '../checkout';
import {expectProblem, type Answer} from '../errors/problem';
import {configurationOfCompose, configurationOfGateway, NOBODY, withNginx} from './nginx';
import {code, containersOf, DEPLOY, LOGIN_CLOSED_WITH_EXTENSION, ofKind, read, render, workload, type KubeObject} from './manifests';

// What the login needs from extras/deploy/, without a cluster. They need only Docker, so they run in every ./verify.sh.
test.describe.configure({timeout: 3 * 60_000});

// Each overlay that is there, also one of a later story. If there is none, the tests of overlays/local are still in the list, and fail.
const OVERLAYS = existsSync(join(DEPLOY, 'overlays')) ? readdirSync(join(DEPLOY, 'overlays')) : [];
const FOLDERS = ['base', ...(OVERLAYS.length > 0 ? OVERLAYS : ['local']).map((name) => `overlays/${name}`)] as Parameters<typeof render>[0][];
// One render of each folder for all tests of a worker.
const renders = new Map<string, Promise<KubeObject[]>>();
function objects(folder: typeof FOLDERS[number] = 'overlays/local'): Promise<KubeObject[]> {
  const made = renders.get(folder) ?? render(folder);
  renders.set(folder, made);
  return made;
}

/** The headers of an answer in their order, with each one that comes twice. */
type Shown = {status: number; headers: [string, string][]; body: string};

/** One request inside the container of an Nginx, also with a Host of its own. */
async function askIn(id: string, path: string, {host = 'localhost', method = 'GET'} = {}): Promise<Shown> {
  const {code: exit, stdout, output} = await execute('docker',
    ['exec', id, 'curl', '-s', '-i', '--path-as-is', '-X', method, '-H', `Host: ${host}`, `http://127.0.0.1:8080${path}`]);
  expect(exit, `${path}: ${output}`).toBe(0);
  const end = stdout.indexOf('\r\n\r\n');
  const [first, ...lines] = stdout.slice(0, end).split('\r\n');
  return {
    status: Number(first.split(' ')[1]), body: stdout.slice(end + 4),
    headers: lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]),
  };
}
const valuesOf = ({headers}: Shown, name: string): string[] => headers.filter(([one]) => one === name).map(([, value]) => value);
const asAnswer = ({status, headers, body}: Shown): Answer => ({status, headers: Object.fromEntries(headers), body});

/** With the longest search, Keycloak sends an address of up to 16 kB back. Nginx takes 4 kB if nobody says more. */
const LONG = 15_000;
/** In the place of Keycloak: it marks its cookies as the real one does, and one of them in another way. */
const KEYCLOAK = `server {
  listen ${new URL(NOBODY).host};
  location = /auth/resources/x { return 204; }
  location / {
    set $part ${'x'.repeat(1000)};
    add_header Set-Cookie "ONE=1; Version=1; Path=/auth/realms/northgate/; Secure; HttpOnly; SameSite=None";
    add_header Set-Cookie "TWO=2; Path=/auth/realms/northgate/; Secure";
    add_header Set-Cookie "THREE=3; Path=/auth/realms/northgate/; HttpOnly; SameSite=Strict";
    return 302 http://localhost/?state=${'$part'.repeat(LONG / 1000)};
  }
}
`;
const LOGIN = '/auth/realms/northgate/login-actions/authenticate?q=1';

for (const {name, configuration} of [
  // The first one proves that the test asks for what Compose really does.
  {name: 'Compose', configuration: async () => configurationOfCompose().replace('proxy_pass http://keycloak;', `proxy_pass ${NOBODY};`)},
  {name: 'the gateway', configuration: async () => configurationOfGateway(await objects())},
]) {
  test(`E21_AC4 E21_AC1 ${name} makes each cookie of the login Lax and takes Secure away only at localhost, and passes on an address of 15 kB`, async () => {
    await withNginx(`${await configuration()}\n${KEYCLOAK}`, async (_, id) => {
      for (const [host, isLocal] of Object.entries({
        localhost: true, 'localhost:28080': true, '127.0.0.1:28080': false, 'localhost.example.com': false, 'other-localhost': false,
      })) {
        const answer = await askIn(id, LOGIN, {host});
        expect(answer.status, `${host}: ${answer.body}`).toBe(302);
        const secure = isLocal ? [] : ['secure'];
        expect(valuesOf(answer, 'set-cookie').map((cookie) => {
          const [value, ...marks] = cookie.split(/;\s*/);
          return [value, ...marks.map((mark) => mark.toLowerCase()).filter((mark) => /^(secure|httponly|samesite)/.test(mark)).sort()];
        }), host).toEqual([
          ['ONE=1', 'httponly', 'samesite=lax', ...secure], ['TWO=2', 'samesite=lax', ...secure], ['THREE=3', 'httponly', 'samesite=lax'],
        ]);
        expect(valuesOf(answer, 'location').map((address) => address.length)).toEqual(['http://localhost/?state='.length + LONG]);
      }
    });
  });
}

const POLICY = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; "
  + "form-action 'self'; frame-ancestors 'none'";
const OURS = [['content-security-policy', POLICY], ['referrer-policy', 'same-origin'], ['x-content-type-options', 'nosniff']];
const FILES = {'index.html': '<html>the page</html>', 'login.json': '{"clientId":"of-the-test"}', 'main.js': 'let one;', 'styles.css': 'a {}'};
/** What an answer has whatever the configuration says, or another one each time. */
const OF_NGINX = ['date', 'etag', 'last-modified', 'content-length', 'connection', 'accept-ranges', 'server'];

/** The configuration that the pod of the page gets in place of the one of its image. */
async function configurationOfPage(): Promise<string> {
  const [map, ...others] = ofKind(await objects(), 'ConfigMap').filter(({metadata}) => /^web\b/.test(metadata.name));
  expect(others).toEqual([]);
  return map.data!['default.conf'];
}

for (const {name, configuration} of [
  {name: 'Compose', configuration: async () => configurationOfCompose()},
  {name: 'the cluster', configuration: configurationOfPage},
]) {
  test(`E21_AC4 in ${name} /login.json is never kept, and the page and its files have their security headers`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'northgate-page-'));
    try {
      await withNginx(await configuration(), async (_, id) => {
        for (const [file, content] of Object.entries(FILES)) {
          writeFileSync(join(folder, file), content, {mode: 0o644});
          await docker('cp', join(folder, file), `${id}:/usr/share/nginx/html/${file}`);
        }
        const page = {type: 'text/html', body: FILES['index.html'], more: [] as string[][]};
        const settings = {type: 'application/json', body: FILES['login.json'], more: [['cache-control', 'no-store']]};
        for (const [path, {type, body, more}] of Object.entries({
          '/': page, '/policies': page, '/quotes/new?q=1': page, '/not-a-file.js': page,
          '/main.js': {type: 'application/javascript', body: FILES['main.js'], more: []}, '/styles.css': {type: 'text/css', body: FILES['styles.css'], more: []},
          '/login.json': settings, '/login.json?x=1': settings,
        })) {
          const answer = await askIn(id, path);
          expect({status: answer.status, body: answer.body}, path).toEqual({status: 200, body});
          expect(answer.headers.filter(([one]) => !OF_NGINX.includes(one)).sort(), path).toEqual([...OURS, ['content-type', type], ...more].sort());
          expect(valuesOf(answer, 'server'), 'without the version').toEqual(['nginx']);
        }
      });
    } finally {
      rmSync(folder, {recursive: true, force: true});
    }
  });
}

/** Each directive of a text with some, as its words. */
const directivesIn = (text: string): string[] => text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n')
  .split(/;\s*(?:\n|$)/).map((one) => one.trim().replaceAll(/\s+/g, ' ')).filter(Boolean);

test('E21_AC4 the gateway has every directive of the login of nginx/default.conf, with the same values', async () => {
  const [, map] = /map \$http_host \$cookie_secure \{\n(.*?)\n\}/s.exec(configurationOfCompose())!;
  const [, location] = /\n {4}location ~ "\^\/auth\/\([^\n]*\{\n(.*?)\n {4}\}/s.exec(configurationOfCompose())!;
  // The route does these two.
  const wanted = directivesIn(location).filter((one) => !/^proxy_(pass|set_header Host) /.test(one));
  expect(wanted.length).toBeGreaterThanOrEqual(8);
  type Snippets = {context: string; value: string}[];
  const [filter, ...others] = ofKind(await objects(), 'SnippetsFilter').filter(({metadata}) => metadata.name === 'keycloak');
  expect(others).toEqual([]);
  const found = (filter.spec.snippets as Snippets).filter(({context}) => context === 'http.server.location').flatMap(({value}) => directivesIn(value));
  expect(found).toEqual(expect.arrayContaining(wanted));
  const http = ofKind(await objects(), 'SnippetsPolicy').flatMap(({spec}) => spec.snippets as Snippets).filter(({context}) => context === 'http').map(({value}) => value).join('\n');
  const own = /map \$http_host \$cookie_secure \{\n(.*?)\n\s*\}/s.exec(http)?.[1];
  expect(directivesIn(own ?? ''), 'the map of the policy').toEqual(directivesIn(map));
});

test('E21_AC4 a closed address below /auth gives 404 as application/problem+json to GET and to POST, whatever it ends with', async () => {
  await withNginx(`${configurationOfGateway(await objects())}\n${KEYCLOAK}`, async (_, id) => {
    for (const path of LOGIN_CLOSED_WITH_EXTENSION.filter((one) => /\.(html|css|js)$/.test(one))) {
      for (const method of ['GET', 'POST']) {
        const answer = asAnswer(await askIn(id, path, {method}));
        expect(answer.headers['content-type'], `${method} ${path}`).toBe('application/problem+json');
        expectProblem(answer, 404, 'NOT_FOUND');
      }
    }
    // An address of the list arrives at Keycloak.
    expect((await askIn(id, '/auth/resources/x')).status).toBe(204);
  });
});

for (const folder of FOLDERS) {
  test(`E21_AC5 in ${folder} there is one Keycloak, and a new one is ready before the old one goes`, async () => {
    const {spec} = workload(await objects(folder), 'Deployment', 'keycloak');
    expect(spec.replicas).toBe(1);
    expect(spec.strategy?.type ?? 'RollingUpdate').toBe('RollingUpdate');
    // Written, so that nobody takes it for an accident.
    expect(spec.strategy?.rollingUpdate).toEqual({maxSurge: 1, maxUnavailable: 0});
  });

  test(`E21_AC2 in ${folder} the readiness of the API looks at itself and the database, and not at Keycloak`, async () => {
    const {pod} = workload(await objects(folder), 'Deployment', 'api');
    const [api, ...others] = containersOf(pod);
    expect(others).toEqual([]);
    const groups = (api.env ?? []).filter(({name}) => /^MANAGEMENT_ENDPOINT_HEALTH_GROUP_/.test(name));
    expect(groups.map(({name, value}) => [name, value?.split(',').map((one) => one.trim()).sort()]))
      .toEqual([['MANAGEMENT_ENDPOINT_HEALTH_GROUP_READINESS_INCLUDE', ['db', 'readinessState']]]);
    expect([api.readinessProbe, api.livenessProbe].map((probe) => probe?.httpGet?.path)).toEqual(['/api/v1/health/readiness', '/api/v1/health/liveness']);
  });
}

test('E21_AC2 nothing in extras/deploy/ names an agent for the API: it takes the agent from the token', () => {
  const texts = code();
  expect(texts.some((text) => text.includes('OIDC_ISSUER_URI')), 'the settings of the token are there').toBe(true);
  expect(texts.filter((text) => text.includes('NORTHGATE_AGENT_'))).toEqual([]);
});

test('E21_AC3 extras/deploy/README.md shows the passwords only with agents, and no longer says that the login may fail', () => {
  const text = read('extras/deploy/README.md');
  for (const command of ['extras/deploy/cluster.sh agents', 'extras/deploy/environment.sh agents']) {
    expect(text).toContain(command);
  }
  // The one of Argo CD stays: it is another Secret.
  expect(text).not.toMatch(/northgate-passwords|AGENT_[AB]_PASSWORD/);
  expect(text).not.toMatch(/login in a browser may fail/i);
});
