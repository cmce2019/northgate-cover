import {expect, test} from '@playwright/test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join, posix} from 'node:path';
import {
  anchors, commandBlocks, git, headings, images, inlineCode, part, prose, readme, relativeTargets, ROOT, section, statements,
} from './readme';

/** The sections of the template that had `(your answer)`, with the texts that the template itself has there. */
const ANSWERS: Record<string, string[]> = {
  'AI tools used': [
    'List every AI tool you used (name, model or version if known) and for what: specification, code, tests, questionnaire, review.',
  ],
  'Specification summary': [
    'Summarize your specification for the technical exercise: scope, the main requirements, and the assumptions you made.',
  ],
  'Decisions taken': ['The significant decisions you made, and why.'],
  'Options discarded': ['What you considered and rejected, and the reason.'],
  'Corrections made to AI output': [
    'Concrete cases where AI-generated output was wrong, incomplete, or contradicted your specification, what you did about it, '
      + 'and how you detected it.',
  ],
  'How to run the tests': [
    'How to run the backend tests, the frontend tests, and any integration tests.',
    'How to run the backend and the frontend **together**, step by step, from a clean checkout.',
  ],
  Observations: ['Known limits of your solution, what you would do with more time, and anything else the reader should know.'],
};
const TEMPLATE = [
  '# Technical Assessment — Submission', '## Before you start', '## What to deliver and where',
  ...Object.keys(ANSWERS).map((title) => `## ${title}`),
];
const SPECIFICATION = 'prueba/especificacion';

let files: Set<string>;

test.beforeAll(async () => {
  files = new Set((await git('ls-files', '-z')).split('\0').filter(Boolean));
});

/** A file that Git has, with the same capital letters, or a folder with one. A file only on this disk does not count. */
function isInRepository(path: string): boolean {
  const name = posix.normalize(path).replace(/\/$/, '');
  return files.has(name) || [...files].some((file) => file.startsWith(`${name}/`));
}

test('S08_AC1 no section keeps the text of the template instead of an answer', () => {
  expect(readme()).not.toContain('(your answer)');
  for (const [title, texts] of Object.entries(ANSWERS)) {
    const answer = texts.reduce((rest, text) => rest.replace(text, ''), section(readme(), title));
    // A heading without text under it is not an answer. E12 already wrote two parts of "How to run the tests".
    const own = answer.split(/^### /m)[0] + answer.split(/^### /m).slice(1).filter((part) => !/^(Git hooks|Correct the format)\n/.test(part)).join('');
    expect(own.replace(/[\s-]/g, ''), `answer of "${title}"`).not.toBe('');
  }
});

test('S08_AC1 the headings of the template stay in their order', () => {
  const all = headings(readme()).map(({level, text}) => `${'#'.repeat(level)} ${text}`);
  expect(all.filter((heading) => TEMPLATE.includes(heading))).toEqual(TEMPLATE);
});

test('S08_AC2 every relative link and image leads to a file of the repository', () => {
  const targets = relativeTargets(readme());
  expect(targets.length).toBeGreaterThan(0);
  for (const target of targets) {
    const [path, anchor] = decodeURI(target).split('#');
    expect.soft(path === '' || isInRepository(path), `${target} is in the repository`).toBe(true);
    const document = path === '' ? 'README.md' : posix.normalize(path);
    if (anchor && document.endsWith('.md') && files.has(document)) {
      expect.soft([...anchors(readFileSync(join(ROOT, document), 'utf8'))], `heading of ${target}`).toContain(anchor);
    }
  }
});

test('S08_AC2 every path of the repository that the text names exists', () => {
  const paths = inlineCode(readme())
    .filter((code) => /^(prueba|docs|cuestionario|reference|\.githooks|\.claude)\/[\w./-]*$/.test(code))
    // Made by the tools, so never in the repository.
    .filter((path) => !/\/(target|dist|node_modules|test-results|playwright-report)(\/|$)/.test(path));
  expect(paths.length).toBeGreaterThan(0);
  expect(paths.filter((path) => !isInRepository(path))).toEqual([]);
});

test('S08_AC2 it links to the specification, the design and every ADR', () => {
  const linked = relativeTargets(readme()).map((target) => posix.normalize(target.split('#')[0]).replace(/\/$/, ''));
  expect(linked).toContain(`${SPECIFICATION}/spec.md`);
  expect(linked).toContain(`${SPECIFICATION}/hld.md`);
  // A link to the folder shows them all.
  if (!linked.includes(`${SPECIFICATION}/adr`)) {
    const decisions = [...files].filter((file) => file.startsWith(`${SPECIFICATION}/adr/`));
    expect(decisions.length).toBeGreaterThan(0);
    expect(decisions.filter((file) => !linked.includes(file)), 'ADRs without a link').toEqual([]);
  }
});

test('S08_AC2 the section about the tests has the commands and says where all tests are', () => {
  const text = section(readme(), 'How to run the tests');
  const lines = commandBlocks(text).flatMap((block) => block.split('\n')).map((line) => line.replace(/\s+#.*$/, '').trim());
  expect(lines).toContain('./run.sh');
  expect(lines).toContain('./verify.sh');

  const named = [...inlineCode(text), ...relativeTargets(text)].map((path) => path.replace(/\/$/, ''))
    // `prueba` alone would lead nobody to the tests.
    .filter((path) => path.split('/').length >= 2 && isInRepository(path));
  const tests = [...files].filter((file) => /(Test\.java|\.spec\.ts)$/.test(file));
  expect(tests.length).toBeGreaterThan(0);
  expect(tests.filter((file) => !named.some((path) => file === path || file.startsWith(`${path}/`))), 'tests in a folder that is not named')
    .toEqual([]);
});

test('S08_AC2 the section about the tests has the required programs with their versions', () => {
  const version = (path: string, pattern: RegExp) => {
    const [, found] = pattern.exec(readFileSync(join(ROOT, path), 'utf8')) ?? [];
    expect(found, `version in ${path}`).toMatch(/^\d+$/);
    return found;
  };
  const required = [
    // The first one that knows `start_interval`, which compose.yaml uses.
    {program: 'Docker', name: 'Docker', number: '25'},
    {program: 'JDK', name: 'JDK|Java', number: version('prueba/src/backend/pom.xml', /<java\.version>(\d+)<\/java\.version>/)},
    {program: 'Node', name: 'Node(?:\\.js)?', number: version('prueba/src/frontend/Dockerfile', /^FROM \S*\/node:(\d+)/m)},
  ];
  const texts = statements(section(readme(), 'How to run the tests'));
  for (const {program, name, number} of required) {
    // The number of this program: Docker and Java both have 25, so another program may not be between them.
    const pattern = new RegExp(`\\b(?:${name})\\b(?:(?!\\b(?:Docker|JDK|Java|Node|Maven)\\b).)*?(?<![\\d.])${number}(?!\\d)`, 'i');
    expect.soft(texts.filter((text) => pattern.test(text)).length, `${program} ${number}`).toBeGreaterThan(0);
  }
});

for (const name of ['quote', 'policy']) {
  test(`S08_AC2 the README shows the ${name} in an image of 1280 px, with a text that describes it`, () => {
    const file = `docs/screenshots/${name}.png`;
    const found = images(readme()).filter(({target}) => posix.normalize(target) === file);
    expect(found, `one image ${file}`).toHaveLength(1);
    // For somebody who cannot see it. The name of the file is not a description.
    expect(found[0].alt).toMatch(/\w+\W+\w+\W+\w+/);
    expect(isInRepository(file), `${file} is in the repository`).toBe(true);
    const image = readFileSync(join(ROOT, file));
    expect(image.subarray(0, 8).toString('hex'), 'signature of a PNG').toBe('89504e470d0a1a0a');
    expect(image.readUInt32BE(16), 'width').toBe(1280);
  });
}

/** Statements that have all these texts. */
const about = (...patterns: RegExp[]) => statements(readme()).filter((text) => patterns.every((pattern) => pattern.test(text)));

test('S08_AC3 it says that endorsements above the thresholds are not reviewed', () => {
  // commands.spec.ts proves with the application that this is true.
  expect(about(/endorse/i, /threshold/i, /review/i).length).toBeGreaterThan(0);
});

test('E19_AC1 the commands that start it also show the passwords of the two agents, in one block', () => {
  const blocks = commandBlocks(readme()).map((block) => block.split('\n').map((line) => line.replace(/\s+#.*$/, '').trim()).filter(Boolean));
  expect(blocks).toContainEqual(['./run.sh', './run.sh agents']);
  // It needs a copy that runs, and a reader may run only one block (S08_AC2).
  for (const block of blocks.filter((lines) => lines.includes('./run.sh agents'))) {
    expect(block.slice(0, block.indexOf('./run.sh agents')), 'before ./run.sh agents in its block').toContain('./run.sh');
  }
});

test('S08_AC3 NFR1_AC3 it says how long a copied access token works after a logout, and not that the author is not verified', () => {
  expect(about(/\baccess token\b/i, /\b(?:6|six) minutes\b/i, /\blog(?:s|ged)?[ -]?out\b/i).length).toBeGreaterThan(0);
  expect(about(/\buntil E04\b/i), 'what is only true until E04').toEqual([]);
});

test('S09_AC6 it says how to add the demo data, what it shows, what removes it and that it gets older', () => {
  // The block is run by commands.spec.ts.
  const part = section(readme(), 'How to run the tests').split(/^### /m).find((text) => commandBlocks(text).includes('./run.sh demo')) ?? '';
  expect(part, 'a part with a block that is only ./run.sh demo').not.toBe('');
  const text = statements(part).join(' ');
  expect.soft(text, 'what it adds').toMatch(/\b23 policies\b.*\b31 quotes\b/);
  expect.soft(text, 'the names are not of real businesses').toMatch(/\binvented\b/i);
  expect.soft(text, 'where to look first').toContain('`Pebble Bay Outfitters`');
  expect.soft(text, 'where it works').toMatch(/\bonly in a copy without quotes\b/i);
  expect.soft(text, 'what removes it').toMatch(/\bonly `\.\/run\.sh reset` (?:removes|deletes)\b/i);
  expect.soft(text, 'the dates do not move').toMatch(/\bdates count from today\b.*\bstay\b/i);
  expect.soft(text, 'what happens later').toMatch(/\bquotes (?:have expired|expire)\b/i);
});

test('S09_AC6 the path of 10 minutes uses the demo data', () => {
  const [before] = readme().split(/^## Before you start$/m);
  const start = before.search(/^## /m);
  expect(start, 'the section with the path').toBeGreaterThan(-1);
  expect(inlineCode(before.slice(start))).toContain('./run.sh demo');
});

test('S31_AC6 S08_AC2 the steps to review a quote are the ones of the page: the creator has no comment to write', () => {
  const steps = (readme().split(/^### Review a quote as another agent$/m)[1] ?? '').split(/^#{2,3} /m)[0].split(/\n(?=\d+\. )/).slice(1)
    .map((step) => step.replace(/\s+/g, ' ').trim());
  const logout = steps.findIndex((step) => step.includes('`Log out`') && step.includes('`agent-b`'));
  expect(logout, 'the step where another agent logs in').toBeGreaterThan(0);
  const [creator, reviewer] = [steps.slice(0, logout).join(' '), steps.slice(logout).join(' ')];
  expect(creator).toContain('`agent-a`');
  expect(creator).toContain('`600000.00`');
  expect(creator).toContain('`You created this quote, so another agent must review it.`');
  expect(creator).not.toMatch(/comment|approve|reject/i);
  expect(reviewer).toMatch(/comment.*`Approve`/);
  expect(readme()).not.toContain('Another agent must review a quote that you created.');
});

test('S08_AC3 it says that one internet address shares the request limit, with the limit of Nginx', () => {
  const found = about(/request/i, /limit/i, /(internet|IP) address/i);
  expect(found.length).toBeGreaterThan(0);
  const nginx = readFileSync(join(ROOT, 'prueba/src/frontend/nginx/default.conf'), 'utf8');
  const [, rate] = /limit_req_zone \$binary_remote_addr .*rate=(\d+)r\/s;/.exec(nginx) ?? [];
  expect(rate, 'the limit of Nginx for one address').toMatch(/^\d+$/);
  expect(found.join(' '), 'the number of requests per second').toMatch(new RegExp(`\\b${rate}\\b`));
});

/** The files that may name the class that S40 deleted: the story, the log of what happened, and this test. */
const MAY_NAME_THE_REFERENCE = [`${SPECIFICATION}/stories/S40.md`, `${SPECIFICATION}/ai-log.md`, 'prueba/tests/e2e/tests/readme/document.spec.ts'];

test('S40_AC3 there is no second calculation of the premium, and no file names it', async () => {
  expect(files.has('README.md'), 'the list of the files of Git').toBe(true);
  expect.soft([...files].filter((file) => file.startsWith('reference/')), 'files below reference/').toEqual([]);
  // The story has the word, so an answer without it would mean that the search does not work.
  const found = (await git('grep', '--files-with-matches', '-z', '--fixed-strings', 'DomainReference')).split('\0').filter(Boolean);
  expect(found).toContain(MAY_NAME_THE_REFERENCE[0]);
  expect(found.filter((file) => !MAY_NAME_THE_REFERENCE.includes(file)), 'files that name it').toEqual([]);
});

test('S40_AC4 one paragraph says how to see what is done, and where the rest is', () => {
  expect.soft(headings(readme()).map(({text}) => text).filter((text) => /\bnot in `?v1\.0\b/i.test(text)), 'headings').toEqual([]);
  expect(about(/\bmain\b/, /\bcommits?\b/i, /\]\(prueba\/especificacion\/spec\.md#priorities\)/).length,
    'paragraphs with main, commit and the link to the priorities').toBeGreaterThan(0);
});

test('S40_AC4 no table lists stories', () => {
  const tables = prose(readme()).split(/\n(?!\s*\|)/).map((text) => text.split('\n').filter((line) => /^\s*\|/.test(line)));
  expect(tables.filter((rows) => rows.length > 0).length, 'tables of the README').toBeGreaterThan(1);
  // An ID inside a text is allowed, and so is one row.
  const isStory = (cell: string) => /^[SE]\d{2}$/.test(cell.replace(/\]\([^)]*\)/, '').replace(/[`*[\]\s]/g, ''));
  const stories = tables.map((rows) => rows.filter((row) => row.split('|').some(isStory)));
  expect(stories.filter((rows) => rows.length > 1), 'tables with a story in each row').toEqual([]);
});

test('S40_AC4 it starts with a path of 10 minutes to the application and three files', () => {
  const [before] = readme().split(/^## Before you start$/m);
  const start = before.search(/^## /m);
  expect(start, 'a section of its own before "Before you start"').toBeGreaterThan(-1);
  const path = before.slice(start);
  expect(path).toMatch(/\b10 minutes\b/i);
  // As text: commands.spec.ts runs every block, and the same one is below.
  expect(commandBlocks(path), 'blocks of commands').toEqual([]);
  const commands = inlineCode(path);
  expect(commands).toContain('./run.sh agents');
  expect(commands.filter((command) => ['./run.sh', './run.sh demo'].includes(command)), 'the command that starts it').not.toEqual([]);
  const names = relativeTargets(path).map((target) => target.split('#')[0]).filter(isInRepository).map((target) => posix.basename(target));
  expect(names).toEqual(expect.arrayContaining(['spec.md', 'Policy.java', 'ai-log.md']));
});

test('S40_AC4 it does not say that there is no CI, and links to its workflow', () => {
  expect.soft(statements(readme()).filter((text) => /\bthere is no CI\b/i.test(text))).toEqual([]);
  expect(relativeTargets(readme()).map((target) => posix.normalize(target))).toContain('.github/workflows/verify.yaml');
});

test('S40_AC4 the table of the tests names the folders that Git has', () => {
  const rows = section(readme(), 'How to run the tests').split('\n').filter((line) => /^\|\s*`prueba\//.test(line)).map(inlineCode);
  expect.soft(rows.map(([folder]) => folder).filter((folder) => folder.startsWith('prueba/src/backend')), 'it has no tests any more').toEqual([]);
  // In rows of their own, or in the text of one row: `prueba/tests/unit/` or `unit/`.
  const named = rows.filter(([folder]) => folder.startsWith('prueba/tests/')).flat()
    .map((code) => /^([\w-]+)\//.exec(code.replace(/^prueba\/tests\//, ''))?.[1]).filter(Boolean);
  const inGit = [...files].map((file) => /^prueba\/tests\/([^/]+)\//.exec(file)?.[1]).filter(Boolean);
  expect([...new Set(named)].sort(), 'folders below prueba/tests/').toEqual([...new Set(inGit)].sort());
});

/** Statements as a reader sees them: the address of a link and a comment do not say anything. */
const visible = (markdown: string) => statements(markdown.replace(/<!--[\s\S]*?-->/g, '').replace(/\]\([^)]*\)/g, ']'));
const normalTargets = (markdown: string) => relativeTargets(markdown).map((target) => posix.normalize(target));
const NOT_DELIVERED = 'What is not in this delivery';

test('S51_AC1 "Observations" has a part about what is not in this delivery, with the link to the reasons in spec.md', () => {
  expect(headings(section(readme(), 'Observations'))).toContainEqual({level: 3, text: NOT_DELIVERED});
  expect(normalTargets(part(readme(), NOT_DELIVERED))).toContain(`${SPECIFICATION}/spec.md#what-stays-out`);
});

// Only that each one is named. If what it says is true and complete is read in the review.
for (const {stories, what, words} of [
  {stories: 'S12', what: 'undoing a scheduled endorsement', words: [/\bscheduled\b/i, /\bund(?:o|one)\b/i]},
  {stories: 'S30', what: 'a second agent for an endorsement', words: [/\bendorsements?\b/i, /\b(?:second|another)\b/i, /\b(?:agent|person)\b/i]},
  {stories: 'S32', what: 'the number and the search of quotes', words: [/\bquotes?\b/i, /\bnumber/i, /\bsearch/i]},
  {stories: 'S38', what: 'the preview that gets 503', words: [/\bpreviews?\b/i, /\b503\b/]},
  {stories: 'S33, S34, S35', what: 'the gaps of Log out', words: [/\blog out\b/i]},
  {stories: 'E07', what: 'vulnerable versions and metrics', words: [/\bvulnerable\b/i, /\bmetrics\b/i]},
  {stories: 'E11, E24', what: 'the application on AKS', words: [/\bAKS\b/i, /\bapplications?\b/i]},
]) {
  test(`S51_AC1 the list of what is not in this delivery names ${what} (${stories})`, () => {
    const items = visible(part(readme(), NOT_DELIVERED)).filter((text) => /^(?:[-*]|\d+\.) /.test(text));
    expect(items.filter((item) => words.every((word) => word.test(item))).length,
      `points with ${words.join(' and ')} in:\n${items.join('\n')}`).toBeGreaterThan(0);
  });
}

test('S51_AC2 "Known limits" says in one statement that a scheduled endorsement cannot be undone', () => {
  const limits = visible(part(readme(), 'Known limits'));
  expect(limits.filter((text) => /\bscheduled endorsements?\b/i.test(text) && /\bundone\b/i.test(text)).length,
    `statements with "scheduled endorsement" and "undone" in:\n${limits.join('\n')}`).toBeGreaterThan(0);
});

test('S51_AC3 "How to run the tests" has a part about Azure after Kubernetes, with links to both folders and no block', () => {
  const parts = headings(section(readme(), 'How to run the tests')).filter(({level}) => level === 3).map(({text}) => text);
  expect(parts).toContain('Azure');
  expect(parts).toContain('Run on Kubernetes');
  expect(parts.indexOf('Azure'), 'after "Run on Kubernetes"').toBeGreaterThan(parts.indexOf('Run on Kubernetes'));
  const text = part(readme(), 'Azure');
  expect(normalTargets(text)).toEqual(expect.arrayContaining(['infra/README.md', 'deploy/aks/README.md']));
  // A reader would run it, and what it creates costs money.
  expect(text).not.toMatch(/^[\s>*-]*(?:```|~~~)|<pre\b/m);
});

/** The types of the blocks of a PNG, in their order. Text, the place and the time of a picture have blocks of their own. */
function pngBlocks(image: Buffer): string[] {
  const types: string[] = [];
  let place = 8;
  while (place + 12 <= image.length) {
    types.push(image.toString('latin1', place + 4, place + 8));
    place += 12 + image.readUInt32BE(place);
  }
  expect(place, 'the last block ends where the file ends').toBe(image.length);
  return types;
}

test('S51_AC4 the picture of the policy is a new one of 1280 px, and its file holds nothing but the picture', () => {
  const image = readFileSync(join(ROOT, 'docs/screenshots/policy.png'));
  expect(createHash('sha256').update(image).digest('hex'), 'the picture from before the thousands separators')
    .not.toBe('959fc97d7694153644ba9e8ff0109ad5e822b592802cd75ec2abd911699e18ec');
  expect(image.subarray(0, 8).toString('hex'), 'signature of a PNG').toBe('89504e470d0a1a0a');
  expect(image.readUInt32BE(16), 'width').toBe(1280);
  const types = pngBlocks(image);
  expect([types[0], types.at(-1)], 'first and last block').toEqual(['IHDR', 'IEND']);
  expect([...new Set(types)], 'types of its blocks').toEqual(['IHDR', 'IDAT', 'IEND']);
});
