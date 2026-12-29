import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {parse} from 'yaml';

/*
 * Where the images come from that we build on, and which steps of a build have a network. It only reads files: no container and no
 * network, so a registry that refuses a download cannot make it fail. Each check is also proven with the real files and one thing broken
 * in them.
 */
const ROOT = resolve(__dirname, '../../../../..');
const COMPOSE = 'compose.yaml';
const BACKEND = 'prueba/src/backend/Dockerfile';
const FRONTEND = 'prueba/src/frontend/Dockerfile';
const KEYCLOAK = 'prueba/src/keycloak/Dockerfile';
const INFRA = 'extras/infra/Dockerfile';
const TESTS = 'prueba/tests/';
const BROWSER_TESTS = `${TESTS}e2e/tests/`;
/** This file: its examples are wrong on purpose. */
const EXAMPLES = `${BROWSER_TESTS}quality/${basename(__filename)}`;

const MAVEN = 'docker.io/library/maven:3.9-eclipse-temurin-25@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976';
const JAVA = 'docker.io/library/eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89';
const NODE = 'docker.io/library/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
const NGINX = 'docker.io/nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03';
const BASE_IMAGES = {[BACKEND]: [MAVEN, JAVA], [FRONTEND]: [NODE, NGINX]};

const REFUSES_GITHUB = 'public.ecr.aws';
/** The names of that registry. The chart of Argo CD has the second one. */
const NAMES_OF_AMAZON = [REFUSES_GITHUB, 'ecr-public.aws.com'];
/** Docker Hub is `docker.io`, also for a name without a registry. Another one is a decision: a story that needs it adds it here. */
const REGISTRIES = ['docker.io', 'quay.io'];
const DIGEST = `sha256:${'0123456789abcdef'.repeat(4)}`;

/** The text of each file, by its path in the repository. */
type Files = Record<string, string>;

const isDockerfile = (path: string) => /^(Docker|Container)file(\..+)?$|\.(Docker|Container)file$/i.test(basename(path));
const isCompose = (path: string) => /^(docker-)?compose.*\.ya?ml$/i.test(basename(path));

/** Every Dockerfile and Compose file of the repository, or the files that are asked for. Also a new one that is not committed. */
function filesOfTheRepository(wanted = (path: string) => isDockerfile(path) || isCompose(path)): Files {
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {cwd: ROOT, encoding: 'utf8'}).split('\0');
  return Object.fromEntries(paths.filter((path) => wanted(path) && existsSync(join(ROOT, path)))
    .map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]));
}

/** Each instruction in one line, without comments. Docker also ignores an empty line inside an instruction. */
function instructionsOf(dockerfile: string): string[] {
  return dockerfile.split(/\r?\n/).filter((line) => !/^\s*(#|$)/.test(line)).join('\n').replace(/\\[ \t]*\n/g, ' ').split('\n')
    .map((line) => line.trim().replace(/\s+/g, ' '));
}

/** What each `FROM` downloads, in its order. The name of a stage above it in the same file is not an image. */
function imagesOf(dockerfile: string): string[] {
  const stages = new Set<string>();
  return instructionsOf(dockerfile).map((line) => line.split(' ')).filter(([instruction]) => instruction.toUpperCase() === 'FROM').flatMap((words) => {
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

/** A browser test can start an image without a Dockerfile, and a cluster or a workflow names its images in YAML. */
const namesImages = (path: string) => /\.ya?ml$/i.test(path) || (path.startsWith(BROWSER_TESTS) && path.endsWith('.ts') && path !== EXAMPLES);

/** E30_AC1 */
const amazonProblems = (files: Files): string[] => Object.entries(files)
  .flatMap(([path, text]) => NAMES_OF_AMAZON.filter((name) => text.toLowerCase().includes(name)).map((name) => `${path} names ${name}`));

/** E30_AC2 */
function originProblems(files: Files): string[] {
  const images = Object.entries(files).flatMap(([path, text]) => {
    if (isDockerfile(path) && /^(prueba\/src|extras\/infra)\//.test(path)) {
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

const isRun = (instruction: string) => /^RUN\s/i.test(instruction);

/** The options of Docker are before the command: `RUN echo --network=none` has a network. */
function hasNetwork(run: string): boolean {
  const words = run.split(' ').slice(1);
  const command = words.findIndex((word) => !word.startsWith('--'));
  return !words.slice(0, command < 0 ? words.length : command).includes('--network=none');
}

/** Only `terraform init`, once or for some folders. Any other command, sign of the shell or option of Docker makes it false. */
const onlyInit = (run: string) => run.replace(/^RUN /i, '').split(' && ')
  .every((command) => /^terraform( -chdir=[\w-]+)? init( -[\w-]+(=[\w-]+)?)*$/.test(command));

/**
 * The `RUN` in the texts of a test that writes a Dockerfile: at the start of a text or of a line in it. In small letters, "run" is also a
 * word, as in `npm run lint`. So there it is only a step if the same statement of the test, up to a `;` at the end of a line, has a `FROM`.
 */
function runsInTexts(code: string): string[] {
  return code.split(/;[ \t]*(?:\/\/.*)?\r?$/m).flatMap((statement) => {
    const text = statement.replace(/\\(\r?\n|.)/g, (_, sign: string) => (sign === 'n' ? '\n' : sign.trim()))
      .replace(/['"`](?=\s*(FROM|RUN)\s)/gi, '\n');
    const instructions = instructionsOf(text);
    const hasFrom = instructions.some((line) => /^FROM\s/i.test(line));
    return instructions.filter((line) => (hasFrom ? isRun(line) : /^RUN\s/.test(line)));
  });
}

/** E30_AC3 */
function networkProblems(files: Files): string[] {
  const problems = Object.entries(files).flatMap(([path, text]) => {
    const isTest = path.startsWith(BROWSER_TESTS) && path.endsWith('.ts') && path !== EXAMPLES;
    if (path !== INFRA && !isTest && !(path.startsWith(TESTS) && isDockerfile(path))) {
      return [];
    }
    const runs = isTest ? runsInTexts(text) : instructionsOf(text).filter(isRun);
    return runs.filter((run) => hasNetwork(run) && !(path === INFRA && onlyInit(run))).map((run) => `${path}: "${run}" has a network. ${ADVICE}`);
  });
  const downloads = instructionsOf(files[INFRA]).filter((line) => isRun(line) && hasNetwork(line) && onlyInit(line));
  return downloads.length === 1 ? problems : [...problems, `${INFRA}: ${downloads.length} steps download the providers with terraform init, not 1`];
}

const ADVICE = 'Write RUN --network=none and then the command: on Linux a step with a network can leave a page empty that a browser loads (E30)';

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
  for (const path of ['Dockerfile', 'prueba/tests/new.Dockerfile', 'extras/infra/new/Dockerfile.checks', 'extras/infra/compose.override.yml',
    'docker-compose.yaml']) {
    expect(isDockerfile(path) || isCompose(path), path).toBe(true);
    expect(nameProblems({...files, [path]: `COPY --from=public.ecr.aws/a/b:1 /c /c\n`})).toEqual([`${path} names public.ecr.aws`]);
  }
});

test('E30_AC1 no browser test and no YAML file names public.ecr.aws', () => {
  const files = filesOfTheRepository(namesImages);
  const some = [COMPOSE, '.github/workflows/verify.yaml', `${BROWSER_TESTS}checkout.ts`];
  expect(Object.keys(files)).toEqual(expect.arrayContaining(some));
  expect(amazonProblems(files)).toEqual([]);

  for (const path of [...some, 'extras/deploy/new/values.yml', `${BROWSER_TESTS}new/new.spec.ts`]) {
    expect(namesImages(path), path).toBe(true);
    for (const [text, name] of [
      ['FROM public.ecr.aws/docker/library/alpine:3.22', 'public.ecr.aws'],
      ["docker('run', 'public.ecr.aws/docker/library/alpine:3.22')", 'public.ecr.aws'],
      ['image: {repository: ecr-public.aws.com/docker/library/redis}', 'ecr-public.aws.com'],
      ['# Not Public.ECR.aws', 'public.ecr.aws'],
    ]) {
      expect(amazonProblems({...files, [path]: `${files[path] ?? ''}\n${text}\n`})).toEqual([`${path} names ${name}`]);
    }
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
  for (const path of ['prueba/src/new/Dockerfile', 'extras/infra/new/checks.Dockerfile']) {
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

const filesOfTheBuilds = () => filesOfTheRepository((path) => isDockerfile(path) || (path.startsWith(BROWSER_TESTS) && path.endsWith('.ts')));

test('E30_AC3 in extras/infra/Dockerfile only the step that downloads the providers has a network', () => {
  const files = filesOfTheBuilds();
  expect(networkProblems(files)).toEqual([]);

  const network = (run: string) => `${INFRA}: "${run}" has a network. Write RUN --network=none and then the command: `
    + 'on Linux a step with a network can leave a page empty that a browser loads (E30)';
  // The option removed from each step, or with another value.
  for (const command of ['mkdir /plugins', 'terraform fmt -check -diff -recursive',
    ...['bootstrap', 'container-apps', 'aks'].map((folder) => `terraform -chdir=${folder} validate && terraform -chdir=${folder} test`)]) {
    for (const wrong of [`RUN ${command}`, `RUN --network=default ${command}`]) {
      expect(networkProblems(changed(files, INFRA, `RUN --network=none ${command}\n`, `${wrong}\n`))).toEqual([network(wrong)]);
    }
  }

  const added = (text: string) => networkProblems({...files, [INFRA]: `${files[INFRA]}\n${text}\n`});
  for (const right of ['RUN --network=none ls', 'run --network=none ls', 'RUN --mount=type=tmpfs,target=/a --network=none ls',
    'RUN \\\n  # Why.\n\n  --network=none \\\n  ls', '# RUN ls']) {
    expect(added(right), right).toEqual([]);
  }
  for (const [wrong, run] of [
    ['RUN ls', 'RUN ls'],
    ['run ls', 'run ls'],
    ['RUN \\\n  ls', 'RUN ls'],
    ['RUN ls \\\n  --network=none', 'RUN ls --network=none'],
    ['# RUN --network=none ls\nRUN ls', 'RUN ls'],
    ['RUN --mount=type=tmpfs,target=/a ls', 'RUN --mount=type=tmpfs,target=/a ls'],
    ['RUN --network=host ls', 'RUN --network=host ls'],
    ['RUN <<EOF\nls\nEOF', 'RUN <<EOF'],
    // More than init.
    ['RUN terraform init && terraform fmt', 'RUN terraform init && terraform fmt'],
    ['RUN terraform init \\\n\n && terraform fmt', 'RUN terraform init && terraform fmt'],
    ['RUN terraform init; ls', 'RUN terraform init; ls'],
    ['RUN echo terraform init', 'RUN echo terraform init'],
  ]) {
    expect(added(wrong), wrong).toEqual([network(run)]);
  }

  // The step of init itself: with another command, twice, and without the network that it needs.
  const init = instructionsOf(files[INFRA]).find((line) => isRun(line) && onlyInit(line))!;
  const last = 'terraform -chdir=aks init -backend=false -input=false -lockfile=readonly\n';
  expect(networkProblems(changed(files, INFRA, last, `${last.trim()} && terraform fmt\n`)))
    .toEqual([network(`${init} && terraform fmt`), `${INFRA}: 0 steps download the providers with terraform init, not 1`]);
  expect(added('RUN terraform -chdir=aks init')).toEqual([`${INFRA}: 2 steps download the providers with terraform init, not 1`]);
  expect(networkProblems(changed(files, INFRA, 'RUN terraform -chdir=bootstrap init', 'RUN --network=none terraform -chdir=bootstrap init')))
    .toEqual([`${INFRA}: 0 steps download the providers with terraform init, not 1`]);
});

test('E30_AC3 no step has a network in a Dockerfile of the tests or in one that a browser test writes', () => {
  const files = filesOfTheBuilds();
  const inTests = (problems: string[]) => problems.filter((problem) => problem.startsWith(TESTS))
    .map((problem) => problem.split(' has a network. ')[0]);
  expect(inTests(networkProblems(files))).toEqual([]);

  const terraform = `${BROWSER_TESTS}terraform/`;
  for (const path of ['steps.Dockerfile', 'aks-steps.Dockerfile'].map((file) => terraform + file)) {
    expect(inTests(networkProblems(changed(files, path, 'RUN --network=none sh', 'RUN sh')))).toEqual([`${path}: "RUN sh /work/cases.sh "$CASE""`]);
  }
  const written = networkProblems(changed(files, `${terraform}files.spec.ts`, 'RUN --network=none echo', 'RUN echo'));
  expect(inTests(written)).toEqual([expect.stringContaining(`${terraform}files.spec.ts: "RUN echo $`)]);

  // Here init has no exception.
  for (const path of [`${TESTS}new/Dockerfile`, `${TESTS}e2e/new.Dockerfile`]) {
    const problems = (text: string) => inTests(networkProblems({...files, [path]: text}));
    expect(problems('FROM a\nRUN --network=none ls\n')).toEqual([]);
    expect(problems('FROM a\nrun ls\nRUN terraform init\n')).toEqual([`${path}: "run ls"`, `${path}: "RUN terraform init"`]);
  }

  const path = `${BROWSER_TESTS}new/new.spec.ts`;
  const problems = (code: string) => inTests(networkProblems({...files, [path]: code}));
  // The code of a test, where \\n is the sign for a new line.
  for (const right of [String.raw`write('FROM a\nRUN --network=none ls\n')`, String.raw`write('FROM a\nRUN \\\n --network=none ls\n')`,
    "import {run} from 'a';\nrun ('ls');\n// RUN ls\nexpect('run ls');"]) {
    expect(problems(right), right).toEqual([]);
  }
  for (const wrong of [String.raw`write('FROM a\nRUN ls\n')`, String.raw`write("FROM a\nRUN \\\n ls\n")`, 'write(`\n  FROM a\n  RUN ls\n`)',
    "['FROM a', 'RUN ls'].join(end)", String.raw`add('RUN ls\n')`]) {
    expect(problems(wrong), wrong).toEqual([expect.stringMatching(/^prueba\/tests\/e2e\/tests\/new\/new\.spec\.ts: "RUN ls/)]);
  }
  for (const wrong of [String.raw`write('from a\nrun ls\n')`, 'write(`\n  FROM a\n  run ls\n`);', "[\n  'from a',\n  'run ls',\n].join(end);"]) {
    expect(problems(wrong), wrong).toEqual([expect.stringMatching(/^prueba\/tests\/e2e\/tests\/new\/new\.spec\.ts: "run ls/)]);
  }
  // A call of npm in a test that also writes a Dockerfile, before and after it (E08).
  const npm = "answer({npm: 'run lint'});";
  const dockerfile = (run: string) => String.raw`write('FROM a\n${run} ls\n'); // Why.`;
  expect(problems(`${npm}\n${dockerfile('RUN --network=none')}\n${npm}\n`)).toEqual([]);
  for (const run of ['RUN', 'run']) {
    expect(problems(`${npm}\n${dockerfile(run)}\n${npm}\n`)).toEqual([`${path}: "${run} ls"`]);
  }
});
