import {expect, test} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {join, posix} from 'node:path';
import {
  anchors, commandBlocks, git, headings, images, inlineCode, readme, relativeTargets, ROOT, section, statements,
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

/**
 * Levels 2 and 3 of spec.md. This is about the content of `v1.0`, which is level 1 and never changes: a story that is merged
 * later is still not in it, so this list stays as it is.
 */
const NOT_IN_LEVEL_1 = [
  'S09', 'S10', 'S11', 'S12', 'S17', 'S19',
  'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E13', 'E14', 'E18', 'E19',
];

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

test('S08_AC3 it names every story of levels 2 and 3 as not in v1.0', () => {
  // Only what follows these words counts: an ID in another part does not say that the story is not in v1.0.
  const [, ...after] = readme().split(/\bnot (?:in|part of) `?v1\.0\b/i);
  expect(after.length, 'a part "Not in v1.0"').toBeGreaterThan(0);
  const part = after.join(' ');
  expect(NOT_IN_LEVEL_1.filter((story) => !new RegExp(`\\b${story}\\b`).test(part)), 'stories that the README does not name').toEqual([]);
});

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
  expect(about(/\baccess token\b/i, /\b(?:5|five) minutes\b/i, /\blog(?:s|ged)?[ -]?out\b/i).length).toBeGreaterThan(0);
  expect(about(/\buntil E04\b/i), 'what is only true until E04').toEqual([]);
});

test('S08_AC3 it says that one internet address shares the request limit, with the limit of Nginx', () => {
  const found = about(/request/i, /limit/i, /(internet|IP) address/i);
  expect(found.length).toBeGreaterThan(0);
  const nginx = readFileSync(join(ROOT, 'prueba/src/frontend/nginx/default.conf'), 'utf8');
  const [, rate] = /limit_req_zone \$binary_remote_addr .*rate=(\d+)r\/s;/.exec(nginx) ?? [];
  expect(rate, 'the limit of Nginx for one address').toMatch(/^\d+$/);
  expect(found.join(' '), 'the number of requests per second').toMatch(new RegExp(`\\b${rate}\\b`));
});
