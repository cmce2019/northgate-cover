import {expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {execute} from '../checkout';

export const ROOT = resolve(__dirname, '../../../../..');
export const FILE = join(ROOT, 'README.md');
const FENCE = /^[ \t]*```([^\n]*)\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;

export type Heading = {level: number; text: string};

export const readme = (): string => readFileSync(FILE, 'utf8');

/** Without the blocks of code, where `#` is a comment and not a heading. */
export const prose = (markdown: string): string => markdown.replace(FENCE, '');

export function headings(markdown: string): Heading[] {
  return [...prose(markdown).matchAll(/^(#{1,6})[ \t]+(.+?)[ \t#]*$/gm)].map(([, marks, text]) => ({level: marks.length, text}));
}

/** What is under a heading of level 2, with its lower headings and its blocks of code. */
export function section(markdown: string, title: string): string {
  let inside = false;
  let code = false;
  const lines: string[] = [];
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) {
      code = !code;
    }
    if (!code && /^##? /.test(line)) {
      inside = line.trim() === `## ${title}`;
    } else if (inside) {
      lines.push(line);
    }
  }
  return lines.join('\n');
}

/** A title without the marks of code. */
export const plain = (title: string) => title.replaceAll('`', '');

/** The text below a heading, with its lower headings. `If the job deploy fails` is the same with or without marks around `deploy`. */
export function part(markdown: string, title: string): string {
  const lines: string[] = [];
  let level = 0;
  let found = 0;
  let code = false;
  for (const line of markdown.split('\n')) {
    code = /^\s*```/.test(line) ? !code : code;
    const heading = code ? null : /^(#{1,6}) (.+?)\s*$/.exec(line);
    if (heading && level > 0 && heading[1].length <= level) {
      level = 0;
    }
    if (heading && plain(heading[2]) === title) {
      level = heading[1].length;
      found++;
    } else if (level > 0) {
      lines.push(line);
    }
  }
  expect(found, `headings "${title}"`).toBe(1);
  return lines.join('\n');
}

/** The blocks that a reader copies to a terminal, in their order. The ones with output or a file say so: `text`, `json`. */
export function commandBlocks(markdown: string): string[] {
  return [...markdown.matchAll(FENCE)].filter(([, language]) => ['', 'sh', 'bash', 'shell', 'zsh', 'console'].includes(language.trim()))
    .map(([, , code]) => code.trim());
}

/** Paragraphs, items of a list and rows of a table: what a reader takes as one statement. */
export function statements(markdown: string): string[] {
  return prose(markdown).split(/\n\s*\n|\n(?=\s*(?:[-*|]|\d+\.)\s*)/).map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** Sentences that say that the application was never tried in Azure. That one part of it, such as a rollback, was not tried can be true. */
export function neverTriedInAzure(markdown: string): string[] {
  const text = prose(markdown).replace(/[*`]/g, '');
  return [
    ...text.split(/(?<=[.!?:])\s+|\n\s*\n|\n(?=\s*[-|] )/).map((one) => one.replace(/\s+/g, ' ').replace(/^ ?- /, '').trim())
      .filter((one) => /^(?:the|our) application was not tried (?:in Azure|on AKS)\b/i.test(one)),
    ...statements(text).filter((one) => /\bour application on AKS\b/i.test(one) && /\bnot tried\b/i.test(one)),
  ];
}

/** Statements that say that our application, or a part of it, ran on AKS on 2026-12-28. The cluster was also there without it. */
export const ranOnAks = (markdown: string): string[] => statements(markdown).filter((text) => /\b2026-12-28\b/.test(text) && /\bAKS\b/.test(text)
  && /\b(?:application|backend|API|development|halves)\b/i.test(text) && /\b(?:ran|healthy|answered|worked|started|tried)\b/i.test(text)
  && !/\bwithout (?:this|the) application\b/i.test(text));

export function images(markdown: string): {alt: string; target: string}[] {
  const text = prose(markdown);
  return [
    ...[...text.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)/g)].map(([, alt, target]) => ({alt, target})),
    ...[...text.matchAll(/<img\b[^>]*>/g)].map(([tag]) => ({
      alt: /\balt="([^"]*)"/.exec(tag)?.[1] ?? '', target: /\bsrc="([^"]*)"/.exec(tag)?.[1] ?? '',
    })),
  ];
}

/** Every address of a link or an image that is not on another server. */
export function relativeTargets(markdown: string): string[] {
  // Each code from its first to its last mark. The name of a link stays, also when one line has several.
  const text = prose(markdown).replace(/`[^`\n]*`/g, (code, place: number, all: string) => all[place + code.length] === ']' ? code : '');
  return [/\]\(\s*<?([^)\s>]+)/g, /^\s*\[[^\]]+\]:\s*<?([^\s>]+)/gm, /\b(?:href|src)="([^"]*)"/g]
    .flatMap((pattern) => [...text.matchAll(pattern)].map(([, target]) => target))
    .filter((target) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target));
}

/** Texts written as code outside the blocks, such as `prueba/tests/`. */
export function inlineCode(markdown: string): string[] {
  return [...prose(markdown).matchAll(/`([^`\n]+)`/g)].map(([, code]) => code.trim());
}

/** The names that GitHub gives to the headings of a document, for `#observations`. */
export function anchors(markdown: string): Set<string> {
  const names = new Set<string>();
  for (const {text} of headings(markdown)) {
    const name = text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    let unique = name;
    for (let copy = 1; names.has(unique); copy++) {
      unique = `${name}-${copy}`;
    }
    names.add(unique);
  }
  return names;
}

/** Without the variables that a Git hook sets, which would name another repository. */
export function gitEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
}

export async function git(...args: string[]): Promise<string> {
  const result = await execute('git', args, {cwd: ROOT, env: gitEnvironment()});
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.output}`);
  }
  return result.stdout;
}
