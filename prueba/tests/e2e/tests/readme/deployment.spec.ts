import {expect, test} from '@playwright/test';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join, posix} from 'node:path';
import {execute} from '../checkout';
import {pathProblems} from '../extras/places';
import {anchors, commandBlocks, git, headings, inlineCode, part, plain, prose, readme, relativeTargets, ROOT, statements} from './readme';
import {digest, GITHUB_REFUSES, PASSWORD, shellErrors, SHELLS, Terminal, type Call, type Environment} from './terminal';

/*
 * What a person needs from the two READMEs to deliver (E27). The commands are pasted into real shells, with false programs in place of the
 * ones that start a cluster (terminal.ts), so another text that works passes. If a text is clear and complete is read in the review.
 */
const DEPLOYMENT = 'extras/deploy/README.md';
const deployment = (): string => readFileSync(join(ROOT, DEPLOYMENT), 'utf8');
const inOneLine = (text: string) => text.replace(/\s+/g, ' ');

/** Without the spaces that a block has inside a list: the page does not show them. */
function blocks(markdown: string): string[] {
  return commandBlocks(markdown).map((block) => {
    const lines = block.split('\n');
    // The first line has lost its own.
    const spaces = Math.min(...lines.slice(1).filter((line) => line.trim()).map((line) => line.search(/\S/)));
    return [lines[0], ...lines.slice(1).map((line) => line.slice(Math.min(spaces, 4)))].join('\n');
  });
}

/** `git config --get` answers 1 for a setting that nobody made, which is no error. */
const failed = (calls: Call[]) => calls.filter(({program, args, code}) =>
  code !== 0 && !(code === 1 && `${program} ${args}`.startsWith('git config --get ')));
/** What a person reads as one sentence, without marks for bold text. */
const sentences = (markdown: string) => prose(markdown).replaceAll('**', '').split(/(?<=[.!?:])\s+|\n\s*\n|\n(?=\s*- )/).map(inOneLine);
/** Whether a part of the sentence forbids it: "never merge it", but not "if there is not one, merge it". */
const forbids = (sentence: string, what: RegExp) =>
  sentence.split(/[,;:]/).some((clause) => new RegExp(`(\\b(not|never|no|avoid|instead of|in place of)\\b|n't\\b).*${what.source}`, 'i').test(clause));
/** The text of each step, with its blocks. The first one is what comes before the steps. */
const stepsOf = (markdown: string) => markdown.split(/^(?=\d+\. )/m);

/** Makes the branch `release` on a GitHub that does not have it. */
const FIRST_PUSH = /^git push origin .*origin\/\S+:refs\/heads\/release\b/;
const texts = (calls: Call[]) => calls.map(({program, args}) => `${program} ${args}`);
/** A command that takes minutes or keeps running. */
const isLong = (call: string) => /\bport-forward\b|^(environment|cluster)\.sh create\b/.test(call);

/** What each block has to keep: a long command only at its end, and always the access of the cluster that it names. */
function expectOneCluster(block: string, calls: Call[]): void {
  const asked = texts(calls);
  expect(asked.length, `calls of: ${block}`).toBeGreaterThan(0);
  expect(asked.slice(0, -1).filter(isLong), `not the last command of: ${block}`).toEqual([]);
  for (const call of asked.filter((text) => text.startsWith('kubectl '))) {
    // Else it asks the cluster that is active on the machine of the person.
    const [, access] = /--kubeconfig \.local\/kind-(\S+)\.kubeconfig /.exec(call) ?? [];
    expect(access, call).toBeDefined();
    expect(call).toContain(`--context kind-${access} `);
  }
}

let terminal: Terminal;
test.beforeEach(async () => {
  terminal = await new Terminal().create();
});
test.afterEach(() => terminal.delete());

/** Two versions in each environment, and one in development that is not released. */
async function afterTheDelivery(): Promise<void> {
  await terminal.mergeIntoMain(2);
  await terminal.mergeIntoRelease();
  await terminal.mergeIntoMain(3);
  await terminal.mergeIntoRelease();
  await terminal.mergeIntoMain(4);
  terminal.start('dev', 'prod');
}

test('E27_AC1 the README has a short section about Kubernetes without a block, which names the commands and leads to extras/deploy/README.md', () => {
  const all = headings(readme());
  const titles = all.map(({text}) => text);
  expect(titles).toContain('Run on Kubernetes');
  expect(all[titles.indexOf('Run on Kubernetes')].level).toBe(3);
  expect(titles.indexOf('Run on Kubernetes'), 'after "Stop or delete"').toBeGreaterThan(titles.indexOf('Stop or delete'));
  const text = part(readme(), 'Run on Kubernetes');
  expect(text.split(/\s+/).filter((word) => /\w/.test(word)).length, 'words').toBeLessThanOrEqual(250);
  // commands.spec.ts executes each block of the README, so one here would create a cluster.
  expect(text).not.toMatch(/^\s*(```|~~~)/m);
  expect(commandBlocks(readme()).filter((block) => /\bdeploy\/|verify\.sh cluster/.test(block))).toEqual([]);

  const targets = relativeTargets(text).map((target) => posix.normalize(target.split('#')[0]));
  expect(targets).toEqual(expect.arrayContaining([DEPLOYMENT, 'prueba/especificacion/adr/007-gitops.md']));
  const codes = inlineCode(text).join('\n');
  for (const command of ['cluster.sh create ', 'cluster.sh agents ', 'cluster.sh delete ', 'environment.sh create ']) {
    expect.soft(codes).toContain(`extras/deploy/${command}`);
  }
  // The script can stand only in front of the first one.
  for (const command of ['create dev', 'create prod', 'agents dev', 'agents prod']) {
    expect.soft(codes).toContain(command);
  }
});

test('E27_AC3 the README says what a check needs on Linux and for a cluster, and asks nobody for the first run, which was seen', () => {
  const needed = part(readme(), 'Required programs');
  const workflow = readFileSync(join(ROOT, '.github/workflows/verify.yaml'), 'utf8');
  const [font] = /\bfonts-[a-z-]+/.exec(workflow) ?? [];
  expect(font, 'the font that CI installs').toBeDefined();
  expect.soft(needed).toContain(font);
  expect.soft(inOneLine(needed)).toMatch(/playwright install-deps chromium/);
  expect.soft(inlineCode(needed)).toContain('./verify.sh cluster');
  for (const program of ['kind', 'kubectl', 'helm']) {
    expect.soft(needed).toMatch(new RegExp(`\\b${program}\\b`));
  }
  expect.soft(part(readme(), 'Known limits')).not.toMatch(/to complete by the person/i);
});

test('E27_AC2 extras/deploy/README.md has each heading that a person is sent to, once and in the order of the work', () => {
  const all = headings(deployment()).map(({level, text}) => `${'#'.repeat(level)} ${plain(text)}`);
  const order = [
    '## Environments', '### Both at once', '### The page of Argo CD', '## The first delivery', '## A release', '## Roll back',
    '## When something goes wrong', '### If the job deploy fails', '### Why a version failed', '### A migration that fails', '## Folders',
  ];
  const rest = ['### Both at once', '### The page of Argo CD'];
  // These two are both inside "Environments", in any order.
  expect(all.filter((heading) => order.includes(heading) && !rest.includes(heading))).toEqual(order.filter((heading) => !rest.includes(heading)));
  for (const heading of rest) {
    expect(all.filter((other) => other === heading), heading).toHaveLength(1);
    expect(all.indexOf(heading)).toBeGreaterThan(all.indexOf('## Environments'));
    expect(all.indexOf(heading)).toBeLessThan(all.indexOf('## The first delivery'));
  }

  // The messages of the scripts and of the jobs send there.
  const sources = [
    ...readdirSync(join(ROOT, 'extras/deploy')).filter((name) => name.endsWith('.sh')).map((name) => `extras/deploy/${name}`),
    ...readdirSync(join(ROOT, '.github/workflows')).map((name) => `.github/workflows/${name}`),
  ].map((file) => readFileSync(join(ROOT, file), 'utf8'));
  const named = new Set(sources.flatMap((text) => [...text.matchAll(/"([^"\\]+)\\?" in (?:extras\/)?deploy\/README\.md/g)].map(([, title]) => title)));
  expect(named).toContain('Roll back');
  for (const title of [...named, 'When something goes wrong']) {
    expect(all.filter((heading) => heading.replace(/^#+ /, '') === title), `"${title}" of a message`).toHaveLength(1);
  }

  const start = deployment().split(/^## /m)[0];
  expect(start).toContain('extras/deploy/environment.sh create dev');
  expect(relativeTargets(start)).toContain('#the-first-delivery');
});

test('E27_AC2 the first delivery is one list, and each step comes after what it needs', () => {
  const text = part(deployment(), 'The first delivery');
  const numbers = [...prose(text).matchAll(/^(\d+)\. /gm)].map(([, number]) => Number(number));
  expect(numbers.length).toBeGreaterThan(4);
  expect(numbers, 'the numbers of one list').toEqual(numbers.map((_, index) => index + 1));

  // The next place of each one, so a word can also be in an earlier step.
  let place = 0;
  for (const next of [
    /verify-cluster/, /environment\.sh create dev\b/, /check-release\.sh/, /Create a merge commit/, /environment\.sh create prod\b/, /Roll back/,
    /git push origin \S*v3\.0/,
  ]) {
    const found = text.slice(place).search(next);
    expect(found, `${next} after the steps before it`).toBeGreaterThanOrEqual(0);
    place += found;
  }
  // The rules come before anything runs, and the approval before production.
  expect(text.search(/verify-cluster/)).toBeLessThan(text.search(/environment\.sh create dev\b/));
  expect(text.search(/Create a merge commit/)).toBeLessThan(text.search(/environment\.sh create prod\b/));
});

test('E27_AC2 before the first step a person asks the right Docker, and only then makes a new clone, which they never do when production exists', async () => {
  const [before] = stepsOf(part(deployment(), 'The first delivery'));
  const asks: string[] = [];
  let end = -1;
  for (const block of blocks(before)) {
    const calls = texts((await terminal.paste(block)).calls).filter((call) => /^docker (info|ps|container ls)\b/.test(call));
    if (calls.length > 0) {
      asks.push(...calls);
      // Behind the marks that close it, which would else open a block of the text after it.
      end = before.indexOf('```', before.indexOf(block.split('\n').at(-1)!)) + 3;
    }
  }
  expect(asks.filter((call) => /^docker info\b/.test(call)).length, `the machine and its memory: ${asks.join('\n')}`).toBeGreaterThan(0);
  const lists = asks.filter((call) => /^docker (ps|container ls)\b/.test(call));
  expect(lists.length, 'the clusters that are there').toBeGreaterThan(0);
  for (const list of lists) {
    // Docker shows a node that is stopped only then.
    expect(list).toMatch(/ (--all|-a)\b/);
    const [, name = ''] = /name=(\S+)/.exec(list) ?? [];
    expect('northgate-prod-control-plane', list).toMatch(new RegExp(name));
  }
  const docker = before.indexOf('DOCKER_HOST');
  expect(docker, 'which Docker, before the question').toBeGreaterThanOrEqual(0);
  expect(docker).toBeLessThan(before.indexOf('docker info'));

  const clone = /\b((new|fresh) clone|git clone)\b/i;
  const [first, after] = [before.slice(0, end), before.slice(end)].map(sentences);
  const makes = (all: string[]) => all.filter((text) => clone.test(text) && !forbids(text, clone));
  expect(makes(first), 'a new clone before the question').toEqual([]);
  expect(makes(after).length, 'a new clone after it').toBeGreaterThan(0);
  // In another folder every command about that cluster fails, and the way out of that message deletes its data.
  expect(after.filter((text) => forbids(text, clone)).length, 'no new clone when production exists').toBeGreaterThan(0);
  expect(after.filter((text) => forbids(text, /\b(delet|remov)\w*/)).length, 'no delete of that cluster').toBeGreaterThan(0);
});

test('E27_AC2 the warnings of the first delivery stand before what cannot be taken back, and it says where a person can stop', () => {
  const steps = stepsOf(part(deployment(), 'The first delivery'));
  /** The step with this command, in two: what a person has read before it, and the rest. */
  const around = (command: RegExp): [string, string] => {
    const found = steps.filter((step) => blocks(step).some((block) => command.test(block)));
    expect(found.length, `a step with ${command}`).toBeGreaterThan(0);
    const place = found[0].search(command);
    return [found[0].slice(0, place), found[0].slice(place)];
  };

  const [, started] = around(/environment\.sh create prod\b/);
  expect(sentences(started).filter((text) => /\b(can|may)\b.*\b(stop|pause|rest|later|another day|tomorrow)\b/i.test(text)).length,
    'after the start of production: a person can stop').toBeGreaterThan(0);

  // If the rules are wrong, GitHub accepts this push, and production gets a version that nobody approved.
  const [refused, afterwards] = around(/git push origin "\$\{commit\}:refs\/heads\/release"/);
  const warning = sentences(refused).join(' ');
  expect(warning, 'look at the rules before the push').toMatch(/\brule/i);
  expect(warning, 'what happens if they are wrong').toMatch(/\b(cannot|can't|can not|never|undone?|production)\b/i);
  expect(sentences(refused + afterwards).filter((text) => forbids(text, /\bmerg/)).length, 'never merge the pull request of the trial').toBeGreaterThan(0);

  const [tag] = around(/git push origin \S*v3\.0/);
  expect(sentences(tag).filter((text) => /\b(cannot|can't|can not|never|nobody|no one)\b.*\b(undo|undone|move|delete|remove|change|taken? back)\b/i.test(text)).length,
    'before the push of the tag: it stays').toBeGreaterThan(0);
});

for (const shell of SHELLS) {
  test(`E27_AC2 E27_AC3 the blocks of the first delivery, pasted in their order into ${shell}, start both environments and set the tag`, async () => {
    test.setTimeout(120_000);
    const version = await terminal.mergeIntoMain(2);
    let release = '';
    const calls: Call[] = [];
    const seen: Record<Environment, string> = {dev: '', prod: ''};
    // This GitHub has a branch release. A test below is about one without it.
    for (const block of blocks(part(deployment(), 'The first delivery')).filter((text) => !FIRST_PUSH.test(text))) {
      if (/\bgit commit /.test(block)) {
        terminal.edit();
      }
      const result = await terminal.paste(block, shell);
      expect(shellErrors(result.output), `${block}\n${result.output}`).toEqual([]);
      // Only the push that has to be refused, by the rule and with nothing in it.
      const wrong = failed(result.calls);
      if (/^git push .*:refs\/heads\/release$/.test(texts(wrong)[0] ?? '')) {
        expect(wrong).toHaveLength(1);
        expect(result.output).toContain(GITHUB_REFUSES);
      } else {
        expect(wrong, `${block}\n${result.output}`).toEqual([]);
      }
      expectOneCluster(block, result.calls);
      // Only a look at the history may have both.
      const environments = texts(result.calls).filter((call) => !/^git log /.test(call)).flatMap((call) => call.match(/\b(dev|prod)\b/g) ?? []);
      expect(new Set(environments).size, `one environment in: ${block}`).toBeLessThanOrEqual(1);
      const started = texts(calls);
      for (const environment of ['dev', 'prod'] as const) {
        if (!started.includes(`environment.sh create ${environment}`)) {
          seen[environment] += result.output;
        }
      }
      calls.push(...result.calls);
      if (block.includes('check-release.sh')) {
        if (release === '') {
          expect(result.output).toContain(`Commits of this release:\n${version.slice(0, 7)} S02: Version 2`);
          // The person merges the pull request. Before this there is no branch deployed/prod, so create prod would be refused.
          release = await terminal.mergeIntoRelease();
          // Later main goes on, so a command with main in place of release does something else.
          await terminal.mergeIntoMain(3);
        }
      }
    }

    const scripts = texts(calls).filter((call) => /^\S+\.sh /.test(call));
    expect(scripts.filter((call) => /^environment\.sh/.test(call))).toEqual(
      ['environment.sh create dev', 'environment.sh agents dev', 'environment.sh create prod', 'environment.sh agents prod']);
    expect(release, 'a block with check-release.sh').not.toBe('');
    // Before each start: the commit, and that only the images are different.
    expect(seen.dev).toContain(`Deploy ${version}`);
    expect(seen.prod).toContain(`Deploy ${release}`);
    for (const environment of ['dev', 'prod'] as const) {
      expect(seen[environment]).toContain(`overlays/${environment}/images/kustomization.yaml`);
      expect(seen[environment]).not.toMatch(/app\.txt|api\.yaml/);
    }
    // What runs in development, and what Git says that has to run.
    expect(texts(calls).filter((call) => /^kubectl .*northgate-dev .*\bget pods?\b/.test(call)).length, 'the images of the pods').toBeGreaterThan(0);

    expect(await terminal.onServer('rev-parse', 'v3.0^{commit}')).toBe(release);
    expect(await terminal.onServer('cat-file', '-t', 'v3.0'), 'a tag with an author and a date').toBe('tag');
    expect(await terminal.onServer('rev-parse', 'release')).toBe(release);
    expect(terminal.refused(), 'the push that has to be refused changes no file').toEqual(['same']);
    // Nothing takes a version or a branch of the environments away.
    expect(texts(calls).filter((call) => /^git push (.* )?(--force|-f\b|\+|:|--delete (.* )?(main|release|v3\.0|deployed\/\w+)( |$))/.test(call))).toEqual([]);
  });
}

for (const environment of ['dev', 'prod'] as const) {
  const source = environment === 'dev' ? 'main' : 'release';

  test(`E27_AC2 the look at deployed/${environment} before its first start shows a file too many, and one that ${source} does not have`, async () => {
    const text = part(deployment(), 'The first delivery');
    const [before] = text.split(`environment.sh create ${environment}`);
    const looks = blocks(`${before}\n\`\`\``).filter((block) => block.includes(`origin/deployed/${environment}`));
    expect(looks.length, `blocks that look at deployed/${environment}`).toBeGreaterThan(0);

    let version = await terminal.mergeIntoMain(2);
    if (environment === 'prod') {
      version = await terminal.mergeIntoRelease();
      // So a comparison with main shows more than the images.
      await terminal.mergeIntoMain(3);
    }
    const look = async () => {
      let output = '';
      for (const block of looks) {
        output += (await terminal.paste(block)).output;
      }
      return output;
    };
    const good = await look();
    expect(good).toContain(`Deploy ${version}`);
    expect(good).toContain(`overlays/${environment}/images/kustomization.yaml`);
    expect(good).not.toMatch(/stranger|api\.yaml/);

    // The clone knows the good one, so this also needs the question to the server.
    await terminal.deploy(environment, version, {'stranger.txt': 'x\n', 'deploy/base/api.yaml': 'version: wrong\n'});
    const wrong = await look();
    expect(wrong).toContain('stranger.txt');
    expect(wrong).toContain('api.yaml');
  });
}

test('E27_AC2 after the start of development a block shows the images of its pods and the digest in deployed/dev, and none mixes two environments', async () => {
  const version = {dev: await terminal.mergeIntoMain(2), prod: await terminal.mergeIntoRelease()};
  await terminal.paste('git fetch origin');
  const compare = blocks(part(deployment(), 'The first delivery')).filter((block) => /\bget pods?\b/.test(block));
  const compared: string[] = [];
  for (const block of compare) {
    const {output, calls} = await terminal.paste(block);
    const asked = texts(calls).filter((call) => /^kubectl .* -n northgate .*\bimage/i.test(call));
    expect(asked, block).toHaveLength(1);
    const environment = asked[0].includes('--context kind-northgate-dev ') ? 'dev' : 'prod';
    expect(output, block).toContain(digest(environment === 'dev' ? 'main' : 'release', version[environment]));
    compared.push(environment);
  }
  // For production the text can say what to change in the block.
  expect(compared).toContain('dev');
});

test('E27_AC2 without a branch release on GitHub, the push of the text makes it from main, and then the check finds nothing to release', async () => {
  await terminal.mergeIntoMain(2);
  const text = part(deployment(), 'The first delivery');
  const push = [...inlineCode(text), ...blocks(text)].filter((code) => FIRST_PUSH.test(code));
  expect(push).toHaveLength(1);
  await terminal.onServer('update-ref', '-d', 'refs/heads/release');
  const result = await terminal.paste(`git fetch --prune origin\n${push[0]}`);
  expect(failed(result.calls), result.output).toEqual([]);
  expect(await terminal.onServer('rev-parse', 'release')).toBe(await terminal.onServer('rev-parse', 'main'));
  expect((await terminal.paste('git fetch origin\nextras/deploy/check-release.sh')).output).toContain('Nothing to release');
});

test('E27_AC2 "If the job deploy fails" starts with a repetition, and its command says whether a commit is still in release', async () => {
  const text = part(deployment(), 'If the job deploy fails');
  const [repeat, back] = ['Re-run failed jobs', 'Roll back'].map((words) => inOneLine(text).indexOf(words));
  expect(repeat).toBeGreaterThanOrEqual(0);
  expect(back, '"Roll back" after the repetition').toBeGreaterThan(repeat);
  // For both environments.
  expect(text).toMatch(/deployed\/dev/);
  expect(text).toMatch(/deployed\/prod/);

  const command = [...inlineCode(text), ...blocks(text)].filter((code) => /^git branch\b.*--contains\b/.test(code));
  expect(command).toHaveLength(1);
  expect(command[0]).toMatch(/<commit>/);
  await afterTheDelivery();
  await terminal.paste('git fetch origin');
  const ask = async (branch: string) =>
    (await terminal.paste(command[0].replace(/['"]?<commit>['"]?/, await terminal.onServer('rev-parse', branch)))).output;
  expect(await ask('release~1')).toMatch(/\borigin\/release\b/);
  // The last commit of main is not released.
  const other = await ask('main');
  expect(other).toMatch(/\borigin\/main\b/);
  expect(other).not.toMatch(/\borigin\/release\b/);
});

test('E27_AC2 each block of "Roll back" is followed by the way for a person whom the job deploy sent there', () => {
  const [, ...after] = part(deployment(), 'Roll back').split(/^```\w+\n[\s\S]*?^```$/m).map((text) => plain(inOneLine(text)));
  expect(after).toHaveLength(2);
  for (const text of after) {
    expect(text).toMatch(/if the job deploy fails/i);
  }
});

test('E27_AC2 before each block of "Roll back" a person reads to take the short commit, because the long one brings every file of the repository', async () => {
  const text = part(deployment(), 'Roll back');
  const before = text.split(/^```\w+\n[\s\S]*?^```$/m).slice(0, 2);
  const commands = blocks(text);
  expect(commands).toHaveLength(2);
  await afterTheDelivery();
  const goBack = terminal.remember();
  for (const [index, environment] of (['prod', 'dev'] as const).entries()) {
    const all = sentences(before[index]);
    const short = /\b(short|first word)\b/i;
    expect(all.some((sentence) => sentence.split(/[,;:]/).some((clause) => short.test(clause) && !forbids(clause, short))),
      `the short word, before the block of ${environment}`).toBe(true);
    expect(all.some((sentence) => /\b(long|longer|full|complete|40)\b/i.test(sentence) && /\b(not|never|no)\b|n't\b/i.test(sentence)),
      `never the long commit, before the block of ${environment}`).toBe(true);

    // Both words of a line that the block itself shows. The push of a forgotten <commit> changes nothing.
    const {output} = await terminal.paste(commands[index], '/bin/bash');
    const [, line = ''] = output.split('\n').filter((row) => /\bDeploy [0-9a-f]{40}$/.test(row));
    const [word, long] = [line.split(' ')[0], line.split(' ').at(-1)!];
    const files = async (commit: string) => {
      const result = await terminal.paste(commands[index].replaceAll('<commit>', commit), '/bin/bash');
      expect(failed(result.calls), result.output).toEqual([]);
      const found = await terminal.onServer('ls-tree', '--name-only', `deployed/${environment}`);
      goBack();
      return found.split('\n');
    };
    expect(await files(word), `the first word of: ${line}`).toEqual(['deploy']);
    expect(await files(long), `the long commit of: ${line}`).toContain('app.txt');
  }
});

test('E27_AC2 "A release" asks the check before the merge, and warns of a squash', () => {
  const text = inOneLine(part(deployment(), 'A release'));
  const [check, merge] = ['extras/deploy/check-release.sh', 'Create a merge commit'].map((words) => text.indexOf(words));
  expect(check).toBeGreaterThanOrEqual(0);
  expect(merge).toBeGreaterThan(check);
  expect(text).toMatch(/\bsquash\b/i);
});

test('E27_AC2 after a failed migration only development is deleted and created again', () => {
  const text = inOneLine(part(deployment(), 'A migration that fails'));
  const [remove, create] = ['delete dev', 'create dev'].map((words) => text.indexOf(words));
  expect(remove).toBeGreaterThanOrEqual(0);
  expect(create).toBeGreaterThan(remove);
  expect(text).not.toMatch(/\bdelete prod\b/);
});

for (const [environment, port] of [['dev', 8444], ['prod', 8443]] as const) {
  test(`E27_AC2 the page of Argo CD of ${environment}: one block shows the password, and then keeps port ${port} open`, async () => {
    const text = part(deployment(), 'The page of Argo CD');
    const pages = blocks(text).filter((block) => block.includes(`northgate-${environment}`));
    expect(pages).toHaveLength(1);
    for (const shell of SHELLS) {
      const {output, calls} = await terminal.paste(pages[0], shell);
      expect(shellErrors(output)).toEqual([]);
      expect(output).toContain(PASSWORD);
      expect(texts(calls).at(-1)).toMatch(new RegExp(`^kubectl .*kind-northgate-${environment} .*port-forward \\S*argocd-server ${port}:443$`));
      expect(calls.every(({args}) => args.includes(`--context kind-northgate-${environment} `))).toBe(true);
    }
    expect(text).toContain(`https://localhost:${port}`);
  });
}

test('E27_AC2 "Why a version failed" has a block for each environment with the state, the pods and the log of the migrations', async () => {
  const all = blocks(part(deployment(), 'Why a version failed'));
  for (const environment of ['prod', 'dev']) {
    const reasons = all.filter((block) => block.includes(`northgate-${environment}`));
    expect(reasons, `blocks for ${environment}`).toHaveLength(1);
    const {output, calls} = await terminal.paste(reasons[0]);
    expect(shellErrors(output)).toEqual([]);
    for (const question of [/ -n argocd get app\S* northgate\b/, / -n northgate get pods?\b/, / -n northgate logs job\/migrations\b/]) {
      expect(calls.filter(({args}) => question.test(args) && args.includes(`--context kind-northgate-${environment} `)), `${question}`).toHaveLength(1);
    }
  }
});

test('E27_AC2 "Environments" has development with its cluster, port and branch, and how one environment stops and starts without losing data', () => {
  const text = part(deployment(), 'Environments');
  for (const word of ['northgate-dev', '28180', 'deployed/dev', 'environment.sh create dev']) {
    expect.soft(text).toContain(word);
  }
  const codes = [...inlineCode(text), ...blocks(text).flatMap((block) => block.split('\n'))];
  // The name of the node: common.sh.
  const names = ['stop', 'start'].map((word) =>
    codes.map((code) => new RegExp(`^docker ${word} (northgate-(?:dev|prod)-control-plane)$`).exec(code)?.[1]).filter(Boolean));
  expect(names[0].length).toBeGreaterThan(0);
  expect(names[1]).toEqual(names[0]);
});

test('E27_AC2 "Folders" names each overlay and each script of extras/deploy/', async () => {
  const text = part(deployment(), 'Folders');
  const files = (await git('ls-files', '-z', 'extras/deploy')).split('\0');
  const wanted = [...new Set(files.map((file) => /^extras\/deploy\/(overlays\/[^/]+\/|[\w-]+\.sh$)/.exec(file)?.[1]).filter(Boolean))] as string[];
  expect(wanted).toEqual(expect.arrayContaining(['overlays/prod/', 'cluster.sh']));
  expect(wanted.filter((name) => !text.includes(name))).toEqual([]);
});

test('E27_AC3 each command of the scripts in both files is one that the script knows', async () => {
  const known = async (script: string) => {
    // A word that no script has, so it only answers how it is used.
    const {code, output} = await execute('/bin/bash', [join(ROOT, script), 'help', 'help', 'help'], {cwd: terminal.folder});
    expect(code, output).toBe(2);
    return (/\.sh \[?([a-z|]+)/.exec(output)?.[1] ?? '').split('|');
  };
  const words = {
    'cluster.sh': await known('extras/deploy/cluster.sh'), 'environment.sh': await known('extras/deploy/environment.sh'), 'verify.sh': await known('verify.sh'),
  };
  expect(words['environment.sh']).toContain('create');
  expect(words['verify.sh']).toContain('cluster');

  const named = [['README.md', readme()], [DEPLOYMENT, deployment()]].flatMap(([file, text]) =>
    [...inlineCode(text), ...blocks(text).flatMap((block) => block.split('\n'))].flatMap((code) =>
      [...code.matchAll(/(?:^|[\s;&|(])((?:[\w.-]+\/)*)(cluster|environment|verify)\.sh +([a-z][\w-]*)(?: +([\w<>-]+))?/g)]
        .map(([, folder = '', name, word, target = '']) => ({file, script: `${name}.sh` as keyof typeof words, folder, word, target}))));
  const wrong = named.filter(({script, folder, word, target}) => !words[script].includes(word)
    || (script === 'verify.sh' ? folder !== './' : folder !== 'extras/deploy/')
    || (script === 'environment.sh' && !['dev', 'prod'].includes(target))
    // The two names that cluster.sh refuses.
    || (script === 'cluster.sh' && (target === '' || /^northgate-(dev|prod)$/.test(target))));
  expect(wrong).toEqual([]);
  for (const [file, script] of [[DEPLOYMENT, 'cluster.sh'], ['README.md', 'cluster.sh'], ['README.md', 'environment.sh']]) {
    expect(named.filter((command) => command.file === file && command.script === script).length, `${script} in ${file}`).toBeGreaterThan(0);
  }
});

test('E27_AC3 each link of extras/deploy/README.md and each path extras/deploy/... of both files leads to a file of the repository', async () => {
  const files = new Set((await git('ls-files', '-z')).split('\0').filter(Boolean));
  const isInRepository = (path: string) => files.has(path) || [...files].some((file) => file.startsWith(`${path.replace(/\/$/, '')}/`));
  const targets = relativeTargets(deployment());
  expect(targets.length).toBeGreaterThan(0);
  for (const target of targets) {
    const [path, anchor] = decodeURI(target).split('#');
    const file = path === '' ? DEPLOYMENT : posix.normalize(posix.join('extras/deploy', path));
    expect.soft(isInRepository(file), target).toBe(true);
    if (anchor && files.has(file) && file.endsWith('.md')) {
      expect.soft([...anchors(readFileSync(join(ROOT, file), 'utf8'))], `heading of ${target}`).toContain(anchor);
    }
  }
  // Also behind a commit, as in origin/main:extras/deploy/base. Without extras/ it has to be the folder of a branch deployed/*.
  const paths = [readme(), deployment()].flatMap((text) => [...text.matchAll(/(?<![\w/.-])(?:extras\/)?deploy\/[\w/-]+(?:\.[\w-]+)*/g)].map(([path]) => path));
  expect(paths).toContain('extras/deploy/cluster.sh');
  expect(paths.filter((path) => !isInRepository(`extras/${path.replace(/^extras\//, '')}`))).toEqual([]);
  expect([readme(), deployment()].flatMap((text) => pathProblems(text, [...files]))).toEqual([]);
});

test('E27_AC3 no block of extras/deploy/README.md has a comment, and each shell can read it', async () => {
  const all = blocks(deployment());
  expect(all.length).toBeGreaterThan(0);
  // An interactive zsh takes the words behind # as arguments.
  expect(all.flatMap((block) => block.split('\n')).filter((line) => /(^|\s)#/.test(line))).toEqual([]);
  for (const block of all) {
    for (const shell of SHELLS) {
      const {code, output} = await execute(shell, ['-n'], {input: `${block.replace(/<[^<>\n]+>/g, 'name')}\n`});
      expect(output, `${shell}: ${block}`).toBe('');
      expect(code).toBe(0);
    }
  }
});

for (const shell of SHELLS) {
  test(`E27_AC3 each block of extras/deploy/README.md outside the first delivery works alone in a new ${shell}, for one environment, and its long command is the last one`, async () => {
    test.setTimeout(180_000);
    await afterTheDelivery();
    // A new terminal and not a new clone. The steps of the delivery need the ones before them, so they have a test of their own.
    await terminal.paste('git fetch origin');
    const goBack = terminal.remember();
    const steps = new Set(deployment().includes('\n## The first delivery\n') ? blocks(part(deployment(), 'The first delivery')) : []);
    for (const block of blocks(deployment()).filter((text) => !steps.has(text))) {
      const environments = new Set([...block.matchAll(/\b(dev|prod)\b/g)].map(([name]) => name));
      expect(environments.size, `one environment in: ${block}`).toBeLessThanOrEqual(1);

      if (block.includes('<commit>')) {
        // Forgotten, it changes nothing.
        const before = await terminal.branches();
        const forgotten = await terminal.paste(block, shell);
        expect(forgotten.output, block).toContain('fatal:');
        expect(await terminal.branches(), block).toBe(before);
      }
      const [environment = 'prod'] = environments;
      const commit = await terminal.onServer('rev-parse', `deployed/${environment}~1`);
      const {output, calls} = await terminal.paste(block.replaceAll('<commit>', commit).replace(/<[^<>\n]+>/g, 'name'), shell);
      expect(shellErrors(output), `${block}\n${output}`).toEqual([]);
      expect(failed(calls), `${block}\n${output}`).toEqual([]);
      expectOneCluster(block, calls);
      goBack();
    }
  });
}

/** Also with marks for bold text around the number. */
const says = (markdown: string, ...words: RegExp[]) => statements(markdown.replaceAll('**', '')).filter((text) => words.every((word) => word.test(text)));

test('S53_AC1 "What is needed" asks for 3 processors', () => {
  const needed = part(deployment(), 'What is needed');
  expect(says(needed, /\b3 processors\b/).length, `statements with "3 processors" in:\n${needed}`).toBeGreaterThan(0);
});

test('S53_AC1 before the first step a block shows the processors and the memory of Docker, and the text after it says 3 processors', async () => {
  const [before] = stepsOf(part(deployment(), 'The first delivery'));
  const looks: {block: string; asked: string}[] = [];
  for (const block of blocks(before)) {
    const asked = texts((await terminal.paste(block)).calls).filter((call) => /^docker info\b/.test(call)).join('\n');
    if (asked) {
      looks.push({block, asked});
    }
  }
  expect(looks, 'blocks with docker info').toHaveLength(1);
  const [{block, asked}] = looks;
  expect.soft(asked).toContain('.NCPU');
  expect.soft(asked).toContain('.MemTotal');
  // Behind the marks that close the block.
  const end = before.indexOf('```', before.indexOf(block.split('\n').at(-1)!)) + 3;
  expect(says(before.slice(end), /\b3 processors\b/).length, 'statements after it with "3 processors"').toBeGreaterThan(0);
});

test('S53_AC2 "When something goes wrong" says what to do when a new version does not start for lack of processors', () => {
  const found = says(part(deployment(), 'When something goes wrong'), /\bInsufficient cpu\b/, /\bprocessors\b/, /--cpus[ =]3(?![\d.])/, /\bcreate\b/);
  expect(found.length, 'statements with "Insufficient cpu", "processors", "--cpus 3" and "create"').toBeGreaterThan(0);
});

test('S53_AC8 the table of commands in "Environments" has create, delete and agents for development and for production', () => {
  const cells = part(deployment(), 'Environments').split('\n').filter((line) => /^\s*\|/.test(line)).map((line) => line.trim().split(/(?<!\\)\|/)[1]);
  const wanted = ['create', 'delete', 'agents'].flatMap((command) => ['dev', 'prod'].map((environment) => `extras/deploy/environment.sh ${command} ${environment}`));
  const named = cells.flatMap(inlineCode);
  expect(wanted.filter((command) => !named.includes(command)), `missing in the first cells: ${named.join(', ')}`).toEqual([]);
});

test('S53_AC8 "Environments" says that create takes 5 minutes', () => {
  const text = part(deployment(), 'Environments');
  expect(says(text, /\b5 minutes\b/).length, `statements with "5 minutes" in:\n${text}`).toBeGreaterThan(0);
});
