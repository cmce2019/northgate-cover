import {expect, test} from '@playwright/test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execute} from '../checkout';
import {commandBlocks, inlineCode, part, prose, readme, ROOT, statements} from './readme';

/** What the two READMEs say about logs.sh (S61). The examples run on a file with known lines. */
const FILE = 'logs/applog.txt';
const deployment = () => readFileSync(join(ROOT, 'extras/deploy/README.md'), 'utf8');
const logs = () => part(readme(), 'Search and logs');
const inOneLine = (markdown: string) => prose(markdown).replace(/\s+/g, ' ');

/** The examples as a person copies them. The page shows `\|` of a table as `|`. */
const examples = (): string[] => prose(logs()).split('\n')
  .flatMap((line) => inlineCode(line).map((code) => /^\s*\|/.test(line) ? code.replaceAll(String.raw`\|`, '|') : code))
  .filter((code) => /^(?:grep|sed|sort|head)\b/.test(code) && code.includes(FILE));

const ID = '11111111-2222-4333-8444-555555555555';
/** With 403 in it, so a search for only the number finds too much. */
const OTHER = '66666666-7777-4888-8999-403403403403';
type Values = {event?: string; status?: number; durationMs: number; id?: string};
const entry = ({event = 'request', status = 200, durationMs, id = OTHER}: Values) => JSON.stringify({
  '@timestamp': '2026-12-28T10:00:00.403Z', log: {level: 'INFO', logger: 'com.northgate.app.filter.RequestLog'}, message: 'Request', correlationId: id,
  event, ...(event === 'request' ? {method: 'GET', route: '/api/v1/quotes', status} : {outcome: 'COMMITTED'}), durationMs, ecs: {version: '8.11'},
});

const [slowest, second, third, fourth, fifth] = [1000, 250, 101, 20, 15].map((durationMs) => entry({durationMs, ...(durationMs === 101 ? {status: 403} : {})}));
const forbidden = entry({durationMs: 9, status: 403, id: ID});
const ofTheId = [forbidden, entry({event: 'transaction', durationMs: 88_888, id: ID})];
// Not in the order of any answer. A transaction has a time too, and is no request.
const LINES = [
  second, 'OpenJDK 64-Bit Server VM warning: 403 is not JSON', fifth, forbidden, slowest, entry({durationMs: 4}), ofTheId[1], third,
  entry({event: 'transaction', durationMs: 99_999}), fourth, entry({durationMs: 3}),
];

/** The output of an example, with only the four programs that a person needs. */
async function output(example: string): Promise<string[]> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-logs-')));
  try {
    mkdirSync(join(folder, 'logs'));
    mkdirSync(join(folder, 'tools'));
    writeFileSync(join(folder, FILE), LINES.map((line) => `${line}\n`).join(''));
    for (const name of ['grep', 'sed', 'sort', 'head']) {
      symlinkSync([`/usr/bin/${name}`, `/bin/${name}`].find((file) => existsSync(file))!, join(folder, 'tools', name));
    }
    // A placeholder such as <correlationId>, or an ID as an example.
    const command = example.replace(/<[\w -]+>|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, ID);
    const result = await execute('/bin/bash', ['-c', command], {cwd: folder, env: {PATH: join(folder, 'tools')}});
    expect(result.output, command).toBe(result.stdout);
    return result.stdout.split('\n').filter(Boolean);
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

/** One of the examples gives exactly these lines. Text before a line, such as its time, is allowed. */
async function expectExample(what: string, wanted: string[]): Promise<void> {
  const all = examples();
  const given = await Promise.all(all.map(output));
  const right = given.filter((lines) => lines.length === wanted.length && lines.every((line, index) => line.endsWith(wanted[index])));
  expect(right.length, `examples that give ${what}, of:\n${all.join('\n')}`).toBeGreaterThan(0);
}

test('S61_AC5 "Search and logs" names both commands, and says that a replaced container takes its log with it', () => {
  const commands = [...inlineCode(logs()), ...commandBlocks(logs()).flatMap((block) => block.split('\n').map((line) => line.trim()))];
  expect(commands).toEqual(expect.arrayContaining(['./logs.sh', './logs.sh dev']));
  expect(statements(logs()).filter((text) => /\breplace[sd]?\b/i.test(text) && /\bcontainers?\b/i.test(text) && /\blogs?\b/i.test(text))).not.toEqual([]);
});

test('S61_AC5 one example gives the lines of one correlationId', () => expectExample('the lines of one correlationId', ofTheId));

test('S61_AC5 one example gives all requests with 403', () => expectExample('the requests with 403', [forbidden, third]));

test('S61_AC5 one example gives the 5 slowest requests, the slowest first', () =>
  expectExample('the 5 slowest requests', [slowest, second, third, fourth, fifth]));

test('S61_AC5 "When something goes wrong" names logs.sh dev, and how to see what it does not give', () => {
  const text = part(deployment(), 'When something goes wrong');
  const commands = [...inlineCode(text), ...commandBlocks(text)];
  expect.soft(commands.some((code) => /(?:^|\s)\.\/logs\.sh dev$/m.test(code)), './logs.sh dev').toBe(true);
  expect.soft(commands.some((code) => /^kubectl\b.*\blogs\b.*\s--previous\b/m.test(code)), 'kubectl logs with --previous').toBe(true);
  expect(statements(text).filter((one) => /\b10 MiB\b/.test(one) && /\blogs?\b/i.test(one)), 'the limit of the newest log file').not.toEqual([]);
});

for (const {file, title, text, right, wrong} of [
  {
    file: 'extras/deploy/README.md', title: 'The first delivery', text: deployment,
    right: 'Not done yet: a rollback of production, the refused pushes and the tag.', wrong: 'Not done yet: a rollback, the refused pushes and the tag.',
  },
  {
    file: 'README.md', title: 'Production with its backend on AKS', text: readme,
    right: 'The last release must have the folder `extras/deploy/aks/overlays/prod`.', wrong: 'The last release must have the folder `extras/deploy/aks/`.',
  },
]) {
  test(`S61_AC6 "${title}" of ${file} has the right sentence, and not the old one`, () => {
    expect(inOneLine(part(text(), title))).toContain(right);
    expect(inOneLine(text())).not.toContain(wrong);
  });
}
