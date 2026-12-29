import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {parseAllDocuments} from 'yaml';
import {commandBlocks, inlineCode, part, prose, readme, ROOT, statements} from '../readme/readme';
import {git} from '../terraform/repository';
import {isIn, linkProblems, pathProblems, repositoryFiles} from './places';

/* What we added to the package of the client is below `extras/` (S64). Only files and Git: no Docker and no copy of the application. */
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');
const sorted = (names: Iterable<string>): string[] => [...new Set(names)].sort();

let files: string[];
test.beforeAll(async () => {
  files = await repositoryFiles();
});

test('S64_AC1 extras/ has exactly deploy/, docs/ and infra/, and the root has them no more and everything else as before', () => {
  const inside = files.filter((file) => file.startsWith('extras/')).map((file) => file.split('/'));
  expect(sorted(inside.map(([, name, ...rest]) => (rest.length > 0 ? `${name}/` : name)))).toEqual(['deploy/', 'docs/', 'infra/']);
  expect(sorted(files.map((file) => file.split('/')[0]))).toEqual([
    '.claude', '.githooks', '.github', '.gitignore', 'AGENTS.md', 'README.md', 'compose.yaml', 'cuestionario', 'extras', 'harness.json', 'logs.sh', 'prueba',
    'run.sh', 'sonar-project.properties', 'verify.sh',
  ]);
  expect(sorted(files.filter((file) => file.startsWith('prueba/')).map((file) => file.split('/')[1]))).toEqual(['ENUNCIADO.md', 'especificacion', 'src', 'tests']);
});

/** The only files of the folder that a change of the place may touch. */
const NAME_THE_PLACE = ['README.md', 'aks/README.md', 'aks/aks.sh', 'check-release.sh', 'cluster.sh', 'common.sh', 'environment.sh'].map((name) => `extras/deploy/${name}`);

test('S64_AC4 what Argo CD reads does not name extras/, and each application follows a folder deploy/ of the branch that extras/deploy/ has', () => {
  const all = files.filter((file) => file.startsWith('extras/deploy/'));
  expect(all).toEqual(expect.arrayContaining([...NAME_THE_PLACE, 'extras/deploy/base/kustomization.yaml']));
  expect(all.filter((file) => /\bextras\b/.test(read(file)) && !NAME_THE_PLACE.includes(file)), 'other files that name extras').toEqual([]);

  const applications = ['argocd/dev.yaml', 'argocd/prod.yaml', 'aks/applications.yaml'].flatMap((file) => parseAllDocuments(read(`extras/deploy/${file}`))
    .map((document) => document.toJS() as {kind?: string; spec?: {source: {path: string; targetRevision: string}}} | null)
    .filter((object) => object?.kind === 'Application').map((object) => `${object!.spec!.source.targetRevision}:${object!.spec!.source.path}`));
  expect(applications.sort()).toEqual([
    'deployed/dev:deploy/overlays/dev', 'deployed/prod:deploy/aks/overlays/prod/backend', 'deployed/prod:deploy/aks/overlays/prod/page',
    'deployed/prod:deploy/overlays/prod',
  ]);
  expect(applications.map((one) => `extras/${one.split(':')[1]}/kustomization.yaml`).filter((file) => !files.includes(file)), 'folders that are not there').toEqual([]);
});

/** What Terraform and a person leave in the folders. */
const LOCAL = [
  'aks/terraform.tfvars', 'container-apps/terraform.tfvars', 'bootstrap/terraform.tfvars', 'container-apps/example.auto.tfvars', 'aks/terraform.tfvars.json',
  'bootstrap/terraform.tfstate', 'bootstrap/terraform.tfstate.backup', 'aks/errored.tfstate', 'aks/example.tfplan', 'container-apps/example.tfplan',
  'aks/.terraform/terraform.tfstate', 'container-apps/.terraform/providers/example', 'aks/crash.log', 'page/.env',
];

test('S64_AC6 Git shows no local file of a person in the old infra/ and none in extras/infra/, and still shows a new source file', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-ignore-')));
  const write = (file: string) => {
    mkdirSync(dirname(join(folder, file)), {recursive: true});
    writeFileSync(join(folder, file), 'example\n');
  };
  // Every file that says what Git ignores. The settings of the person do not count.
  const ignores = files.filter((file) => /(^|\/)\.gitignore$/.test(file));
  const untracked = async (): Promise<string[]> => {
    const {code, output} = await git(folder, 'status', '--porcelain', '--untracked-files=all');
    expect(code, output).toBe(0);
    return output.split('\n').filter((line) => line.startsWith('?? ')).map((line) => line.slice(3)).sort();
  };
  try {
    expect((await git(folder, 'init', '--quiet')).code).toBe(0);
    const local = [...LOCAL.flatMap((name) => [`infra/${name}`, `extras/infra/${name}`]), 'infra/aks/tfplan'];
    local.forEach(write);
    // Without a rule Git shows them, so the answer below says something.
    expect(await untracked()).toEqual([...local].sort());

    for (const file of ignores) {
      mkdirSync(dirname(join(folder, file)), {recursive: true});
      cpSync(join(ROOT, file), join(folder, file));
    }
    expect((await git(folder, 'add', '--force', ...ignores)).code).toBe(0);
    const sources = ['extras/infra/aks/new.tf', 'extras/infra/aks/.terraform.lock.hcl', 'extras/deploy/base/new.yaml', 'extras/docs/aks/new.png', 'prueba/infra/new.txt'];
    sources.forEach(write);
    expect(await untracked()).toEqual([...sources].sort());
    // Neither does the command that takes everything.
    expect((await git(folder, 'add', '--all')).code).toBe(0);
    expect((await git(folder, 'ls-files')).output.split('\n').filter(Boolean).sort()).toEqual([...ignores, ...sources].sort());
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
});

/** Every text for people that moved, and the main one. */
const manuals = (): string[] => files.filter((file) => file === 'README.md' || /^extras\/.*\.md$/.test(file));

test('S64_AC7 each path in the READMEs is the one of a checkout, or deploy/ of a branch deployed/*, and a wrong one is found', () => {
  expect(manuals()).toEqual(expect.arrayContaining([
    'README.md', 'extras/deploy/README.md', 'extras/deploy/aks/README.md', 'extras/infra/README.md', 'extras/infra/aks/README.md', 'extras/infra/page/README.md',
  ]));
  for (const [line, found] of [
    ['Run `extras/deploy/cluster.sh create northgate`, `git show origin/deployed/dev:deploy/overlays/dev/images/kustomization.yaml`.', []],
    ['`deployed/prod` has no `deploy/aks/overlays/prod` yet, and the branch has the folder `deploy/`.', []],
    ['git diff --stat origin/main:extras/deploy origin/deployed/dev:deploy', []],
    ['Write `extras/infra/page/.env` and `extras/infra/aks/terraform.tfvars`, see [infra/README.md](../../infra/README.md).', []],
    ['`deploy/environment.sh create dev` runs `deployed/dev`', ['deploy/environment.sh: in a checkout it is extras/deploy/environment.sh']],
    ['docker compose --file infra/page/compose.yaml up', ['infra/page/compose.yaml: in a checkout it is extras/infra/page/compose.yaml']],
    ['(cd infra/container-apps && terraform output)', ['infra/container-apps: in a checkout it is extras/infra/container-apps']],
    ['cd "$(git rev-parse --show-toplevel)/infra/aks"', ['infra/aks: in a checkout it is extras/infra/aks']],
    ['Look at `deploy/argocd/dev.yaml`', ['deploy/argocd/dev.yaml: in a checkout it is extras/deploy/argocd/dev.yaml']],
    ['`extras/deploy/gone.sh`', ['extras/deploy/gone.sh: extras/deploy/gone.sh is not in Git']],
  ] as [string, string[]][]) {
    expect.soft(pathProblems(line, files), line).toEqual(found);
  }
  for (const file of manuals()) {
    expect.soft(pathProblems(read(file), files), file).toEqual([]);
  }
});

test('S64_AC7 each link of the READMEs, and each link of the specification to one of the three folders, leads to a file and its heading', () => {
  expect(manuals().length).toBeGreaterThan(5);
  expect(manuals().flatMap((file) => linkProblems(file, files))).toEqual([]);
  // From prueba/especificacion/ each of them begins with ../. The examples of a text for the README do not.
  const specification = files.filter((file) => /^prueba\/especificacion\/.*\.md$/.test(file));
  const outside = specification.flatMap((file) => [...prose(read(file)).matchAll(/\]\(((?:\.\.\/)+(?:extras\/)?(?:deploy|infra|docs)\/[^)\s]*)\)/g)].map(([, target]) => `${file}: ${target}`));
  expect(outside, 'such links, for example of S53').not.toEqual([]);
  expect(specification.flatMap((file) => linkProblems(file, files)).filter((problem) => outside.some((link) => problem.startsWith(link)))).toEqual([]);
});

test('S64_AC7 "The first delivery" compares extras/deploy of main and of release with deploy of their branches', () => {
  const lines = commandBlocks(part(read('extras/deploy/README.md'), 'The first delivery')).flatMap((block) => block.split('\n').map((line) => line.trim()));
  expect(lines.filter((line) => /^git diff\b.*\borigin\/deployed\//.test(line))).toEqual([
    'git diff --stat origin/main:extras/deploy origin/deployed/dev:deploy', 'git diff --stat origin/release:extras/deploy origin/deployed/prod:deploy',
  ]);
});

test('S64_AC8 each source and test folder of Sonar is there, and extras/infra is a source', () => {
  const settings = Object.fromEntries(read('sonar-project.properties').split('\n').filter((line) => /^sonar\./.test(line)).map((line) => line.split('=', 2) as [string, string]));
  const [sources, tests] = ['sonar.sources', 'sonar.tests'].map((name) => settings[name].split(',').map((path) => path.trim()));
  expect(sources).toContain('extras/infra');
  expect([...sources, ...tests].filter((path) => !isIn(files, path) || !existsSync(join(ROOT, path)))).toEqual([]);
});

test('S64_AC8 the two folders that other tests search for forbidden words have files with text in them', () => {
  // Such a search also passes when it finds no file: S09_AC5, E06_AC6, E13_AC12 and E21_AC2.
  for (const [folder, one] of [['extras/deploy/', 'extras/deploy/base/api.yaml'], ['extras/infra/', 'extras/infra/container-apps/container-apps.tf']]) {
    const found = files.filter((file) => file.startsWith(folder) && read(file).trim() !== '');
    expect(found).toContain(one);
    expect(found.length, folder).toBeGreaterThan(15);
  }
});

/** A script, a README or a template as a message or a comment names it. A path in a branch is a folder or a file .yaml. */
const NAMED = /(?<![\w/.$}-])(extras\/)?((?:deploy|infra)\/[\w/-]+\.(?:sh|md|template))\b/g;

test('S64_AC5 S64_AC7 each script, workflow and Compose file names the scripts and READMEs with extras/, and they are there', () => {
  const texts = files.filter((file) => /^extras\/.*\.(sh|yaml)$|^\.github\/workflows\/|^(logs|run|verify)\.sh$|^compose\.yaml$/.test(file));
  const named = texts.flatMap((file) => [...read(file).matchAll(NAMED)].map(([all, extras, path]) => ({file, all, isWrong: extras === undefined || !files.includes(`extras/${path}`)})));
  for (const [file, name] of [
    ['extras/deploy/cluster.sh', 'extras/deploy/environment.sh'], ['extras/deploy/common.sh', 'extras/deploy/README.md'], ['extras/deploy/aks/aks.sh', 'extras/infra/aks/README.md'],
    ['extras/deploy/check-release.sh', 'extras/deploy/README.md'], ['extras/infra/page/compose.yaml', 'extras/infra/page/README.md'], ['logs.sh', 'extras/deploy/environment.sh'],
    ['.github/workflows/release.yaml', 'extras/deploy/check-release.sh'], ['.github/workflows/verify.yaml', 'extras/deploy/README.md'],
  ]) {
    expect.soft(named.filter((one) => one.file === file).map(({all}) => all), file).toContain(name);
  }
  expect(named.filter(({isWrong}) => isWrong).map(({file, all}) => `${file}: ${all}`)).toEqual([]);
});
