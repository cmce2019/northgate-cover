import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {parse} from 'yaml';

/*
 * Where the images come from that we build on. It only reads files: no container and no network, so a registry that refuses a download
 * cannot make it fail. Each check is also proven with the real files and one thing broken in them.
 */
const ROOT = resolve(__dirname, '../../../../..');
const COMPOSE = 'compose.yaml';
const BACKEND = 'prueba/src/backend/Dockerfile';
const FRONTEND = 'prueba/src/frontend/Dockerfile';
const KEYCLOAK = 'prueba/src/keycloak/Dockerfile';
const INFRA = 'infra/Dockerfile';

const MAVEN = 'docker.io/library/maven:3.9-eclipse-temurin-25@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976';
const JAVA = 'docker.io/library/eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89';
const NODE = 'docker.io/library/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
const NGINX = 'docker.io/nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03';
const BASE_IMAGES = {[BACKEND]: [MAVEN, JAVA], [FRONTEND]: [NODE, NGINX]};

const REFUSES_GITHUB = 'public.ecr.aws';
/** Docker Hub is `docker.io`, also for a name without a registry. Another one is a decision: a story that needs it adds it here. */
const REGISTRIES = ['docker.io', 'quay.io'];
const DIGEST = `sha256:${'0123456789abcdef'.repeat(4)}`;

/** The text of each file, by its path in the repository. */
type Files = Record<string, string>;

const isDockerfile = (path: string) => /^(Docker|Container)file(\..+)?$|\.(Docker|Container)file$/i.test(basename(path));
const isCompose = (path: string) => /^(docker-)?compose.*\.ya?ml$/i.test(basename(path));

/** Every Dockerfile and Compose file of the repository, also a new one that is not committed. */
function filesOfTheRepository(): Files {
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {cwd: ROOT, encoding: 'utf8'}).split('\0');
  return Object.fromEntries(paths.filter((path) => (isDockerfile(path) || isCompose(path)) && existsSync(join(ROOT, path)))
    .map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]));
}

/** What each `FROM` downloads, in its order. The name of a stage above it in the same file is not an image. */
function imagesOf(dockerfile: string): string[] {
  const stages = new Set<string>();
  const instructions = dockerfile.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join('\n').replace(/\\[ \t]*\n/g, ' ').split('\n');
  return instructions.map((line) => line.trim().split(/\s+/)).filter(([instruction]) => instruction.toUpperCase() === 'FROM').flatMap((words) => {
    const [image = '', , stage] = words.slice(1).filter((word) => !word.startsWith('--'));
    const isStage = stages.has(image.toLowerCase());
    if (stage) {
      stages.add(stage.toLowerCase());
    }
    return isStage ? [] : [image];
  });
}

/** The images of a Compose file, without the ones that one of its services builds. */
function downloadedBy(compose: string): string[] {
  const {services} = parse(compose, {merge: true}) as {services: Record<string, {image?: string; build?: unknown}>};
  const all = Object.values(services);
  const built = all.filter(({build}) => build !== undefined).map(({image}) => image);
  return all.flatMap(({image}) => (image === undefined || built.includes(image) ? [] : [image]));
}

/** E30_AC1 */
function nameProblems(files: Files): string[] {
  const problems = Object.entries(files).filter(([, text]) => text.toLowerCase().includes(REFUSES_GITHUB))
    .map(([path]) => `${path} names ${REFUSES_GITHUB}`);
  for (const [path, expected] of Object.entries(BASE_IMAGES)) {
    const images = imagesOf(files[path]);
    problems.push(...expected.filter((image) => !images.includes(image)).map((image) => `${path} does not have ${image}`));
    problems.push(...images.filter((image) => !expected.includes(image)).map((image) => `${path} has ${image}`));
  }
  return problems;
}

/** E30_AC2 */
function originProblems(files: Files): string[] {
  const images = Object.entries(files).flatMap(([path, text]) => {
    if (isDockerfile(path) && /^(prueba\/src|infra)\//.test(path)) {
      return imagesOf(text).map((image) => [path, image]);
    }
    return path === COMPOSE ? downloadedBy(text).map((image) => [path, image]) : [];
  });
  return images.flatMap(([path, image]) => {
    const [reference, digest = ''] = image.split('@');
    const [first, ...rest] = reference.split('/');
    const registry = rest.length > 0 && (/[.:]/.test(first) || first === 'localhost') ? first : 'docker.io';
    const version = reference.split('/').at(-1)!.split(':')[1] ?? '';
    const problems: string[] = [];
    if (!REGISTRIES.includes(registry)) {
      problems.push(`comes from ${registry}`);
    }
    if (!/\d/.test(version) || version.startsWith('latest')) {
      problems.push('has no version');
    }
    if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
      problems.push('has no digest');
    }
    return problems.map((problem) => `${path}: ${image} ${problem}`);
  });
}

/** The same files with one text changed. A text that is not there would prove nothing. */
function changed(files: Files, path: string, from: string, to: string): Files {
  expect(files[path], `${path} has the text to break`).toContain(from);
  return {...files, [path]: files[path].replace(from, () => to)};
}

const withoutDigest = (image: string) => image.split('@')[0];

test('E30_AC1 the four base images have their names of Docker Hub and the digests of before', () => {
  const files = filesOfTheRepository();
  expect(Object.keys(files)).toEqual(expect.arrayContaining([COMPOSE, BACKEND, FRONTEND, KEYCLOAK, INFRA]));
  expect(nameProblems(files)).toEqual([]);

  for (const [path, images] of Object.entries(BASE_IMAGES)) {
    for (const image of images) {
      const otherDigest = image.slice(0, -1) + (image.endsWith('0') ? '1' : '0');
      const mirror = image.replace('docker.io/', 'public.ecr.aws/docker/');
      for (const wrong of [otherDigest, withoutDigest(image), image.replace('docker.io', 'quay.io'), image.replace(/:[^@]+@/, ':latest@')]) {
        expect(nameProblems(changed(files, path, image, wrong))).toEqual([`${path} does not have ${image}`, `${path} has ${wrong}`]);
      }
      expect(nameProblems(changed(files, path, image, mirror)))
        .toEqual([`${path} names public.ecr.aws`, `${path} does not have ${image}`, `${path} has ${mirror}`]);
      // The right name only in a comment.
      expect(nameProblems(changed(files, path, `FROM ${image}`, `# FROM ${image}\nFROM ${withoutDigest(image)}`)))
        .toEqual([`${path} does not have ${image}`, `${path} has ${withoutDigest(image)}`]);
    }
  }
});

test('E30_AC1 no Dockerfile and no Compose file names public.ecr.aws, also not in a comment', () => {
  const files = filesOfTheRepository();
  expect(nameProblems(files).filter((problem) => problem.endsWith('names public.ecr.aws'))).toEqual([]);

  for (const path of Object.keys(files)) {
    expect(nameProblems({...files, [path]: `# Not public.ecr.aws\n${files[path]}`})).toEqual([`${path} names public.ecr.aws`]);
  }
  for (const path of ['Dockerfile', 'prueba/tests/new.Dockerfile', 'infra/new/Dockerfile.checks', 'infra/compose.override.yml',
    'docker-compose.yaml']) {
    expect(isDockerfile(path) || isCompose(path), path).toBe(true);
    expect(nameProblems({...files, [path]: `COPY --from=public.ecr.aws/a/b:1 /c /c\n`})).toEqual([`${path} names public.ecr.aws`]);
  }
});

test('E30_AC2 every image that we download has a version and a digest and comes from Docker Hub or quay.io', () => {
  const files = filesOfTheRepository();
  expect(originProblems(files)).toEqual([]);

  // The first image of each file that downloads one, and what is wrong with it.
  const firsts: [string, string][] = [BACKEND, FRONTEND, KEYCLOAK, INFRA].map((path) => [path, imagesOf(files[path])[0]]);
  firsts.push([COMPOSE, downloadedBy(files[COMPOSE])[0]]);
  for (const [path, image] of firsts) {
    const [reference, digest] = image.split('@');
    const name = reference.slice(0, reference.lastIndexOf(':'));
    const broken: [string, string[]][] = [
      [reference, ['has no digest']],
      [`${reference}@${digest.slice(0, -1)}`, ['has no digest']],
      [`${name}@${digest}`, ['has no version']],
      [`${name}:latest@${digest}`, ['has no version']],
      [`${name}:latest`, ['has no version', 'has no digest']],
      [name, ['has no version', 'has no digest']],
      [`public.ecr.aws/a/b:1@${digest}`, ['comes from public.ecr.aws']],
      [`ghcr.io/a/b:1@${digest}`, ['comes from ghcr.io']],
      [`localhost:5000/b:1@${digest}`, ['comes from localhost:5000']],
      // It looks like the right registry.
      [`docker.io.example.com/a/b:1@${digest}`, ['comes from docker.io.example.com']],
      [`example.com/docker.io/b:1@${digest}`, ['comes from example.com']],
    ];
    for (const [wrong, problems] of broken) {
      expect(originProblems(changed(files, path, image, wrong))).toEqual(problems.map((problem) => `${path}: ${wrong} ${problem}`));
    }
  }
});

test('E30_AC2 in a new Dockerfile or service only a stage of the same file and an image that we build need no version and no digest', () => {
  const files = filesOfTheRepository();
  const right = `FROM --platform=linux/amd64 node:24@${DIGEST} AS Build\nFROM build AS test\nFROM quay.io/a/b:1@${DIGEST}\n`;
  for (const path of ['prueba/src/new/Dockerfile', 'infra/new/checks.Dockerfile']) {
    const problems = (text: string) => originProblems({...files, [path]: text});
    expect(problems(right)).toEqual([]);
    expect(problems(`${right}from --platform=linux/amd64 \\\n  ghcr.io/a/b:1@${DIGEST} as last\n`))
      .toEqual([`${path}: ghcr.io/a/b:1@${DIGEST} comes from ghcr.io`]);
    // A stage of another file, and one that comes later, are images of Docker Hub.
    for (const text of ['FROM build\n', `FROM build\nFROM node:24@${DIGEST} AS build\n`]) {
      expect(problems(text)).toEqual([`${path}: build has no version`, `${path}: build has no digest`]);
    }
    // Nobody can read here what a build argument will hold.
    expect(problems(`ARG IMAGE=node:24@${DIGEST}\nFROM \${IMAGE}\n`))
      .toEqual([`${path}: \${IMAGE} has no version`, `${path}: \${IMAGE} has no digest`]);
  }

  const service = (text: string) => originProblems(changed(files, COMPOSE, 'services:\n', `services:\n  new:\n${text}`));
  expect(service('    image: new:local\n    build: prueba/src/new\n')).toEqual([]);
  expect(service('    image: new:local\n')).toEqual([`${COMPOSE}: new:local has no version`, `${COMPOSE}: new:local has no digest`]);
  expect(service(`    image: ghcr.io/a/b:1@${DIGEST}\n`)).toEqual([`${COMPOSE}: ghcr.io/a/b:1@${DIGEST} comes from ghcr.io`]);
});
