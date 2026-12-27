import {readdirSync, readFileSync} from 'node:fs';
import {basename, join, posix, relative, resolve} from 'node:path';
import {expect, test} from '@playwright/test';

/*
 * On Linux a container with a network adds an interface to the machine, and Chromium then gives up the requests of a page that loads (E05).
 * So a file of the project `tests` starts none. It only reads files, without Docker: `RUN` in a build is in base-images.spec.ts, and what a
 * script of the shell starts is not seen here.
 */
const TESTS = resolve(__dirname, '..');
/** This file: its examples are wrong on purpose. */
const EXAMPLES = `quality/${basename(__filename)}`;
const ADVICE = "starts a container with a network. Write '--network', 'none' before every option with a value, or put the file in ONE_FILE_AT_A_TIME";

/** The text of each file, by its path in `tests/`. */
type Files = Record<string, string>;

const filesOfTheTests = (): Files => Object.fromEntries(readdirSync(TESTS, {withFileTypes: true, recursive: true})
  .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
  .map((entry) => join(entry.parentPath, entry.name)).map((path) => [relative(TESTS, path), readFileSync(path, 'utf8')]));

/** The test files that do not wait for the pages, and every file that they import, also through another one. */
function besideThePages(files: Files, waiting: string[]): string[] {
  const found = new Set(Object.keys(files).filter((path) => path.endsWith('.spec.ts') && !waiting.includes(path)));
  for (const path of found) {
    for (const [, name] of files[path].matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) {
      const imported = `${posix.join(posix.dirname(path), name).replace(/\.ts$/, '')}.ts`;
      if (imported in files) {
        found.add(imported);
      }
    }
  }
  return [...found].filter((path) => path !== EXAMPLES);
}

/** A call of Docker, up to its first argument. One that starts behind a quote is the example of another test. */
const CALL = /(?<!["'`\w.])docker(?:Lines)?\(\s*|'docker',\s*\[?\s*/g;
const STARTS = [
  // The option counts only before the image: behind it, it is an argument of the program inside.
  /^(?:'container',\s*)?'(?:run|create)'(?!,\s*(?:'-[^']*',\s*)*'--network(?:=none'|',\s*'none'))/,
  /^'compose',[^;]*'(?:up|run|create|start|restart)'/,
  /^'network',\s*'connect'/,
];

function networkProblems(files: Files, waiting: string[]): string[] {
  return besideThePages(files, waiting).flatMap((path) => [...files[path].matchAll(CALL)].filter(({0: call, index}) => {
    const rest = files[path].slice(index + call.length);
    return STARTS.some((start) => start.test(rest));
  }).map(({index}) => `${path}:${files[path].slice(0, index).split('\n').length} ${ADVICE}`));
}

/** The files that wait for the pages, as playwright.config.ts names them. */
const waitingFiles = (): string[] => [test.info().project.testIgnore].flat().map((pattern) => String(pattern).replace(/^\*\*\//, ''));

test('E05_AC2 no file that runs beside the tests of the pages starts a container with a network', () => {
  const files = filesOfTheTests();
  const waiting = waitingFiles();
  expect(waiting).toContain('ci/registry.spec.ts');
  expect(networkProblems(files, waiting)).toEqual([]);

  // Each real call without its option.
  const option = "'--network', 'none', ";
  const withOption = besideThePages(files, waiting).filter((path) => files[path].includes(option));
  expect(withOption).toEqual(expect.arrayContaining(['ci/workflows.ts', 'kubernetes/manifests.ts', 'kubernetes/nginx.ts']));
  for (const path of withOption) {
    const line = files[path].slice(0, files[path].indexOf(option)).split('\n').length;
    expect(networkProblems({...files, [path]: files[path].replace(option, '')}, waiting)).toEqual([`${path}:${line} ${ADVICE}`]);
  }
});

test('E05_AC2 a container with a network is found in each way to start it, also in a file that is imported', () => {
  const problems = (code: string) => networkProblems({'new/new.spec.ts': `\n${code}`}, []);
  for (const right of ["docker('create', '--network', 'none', IMAGE);", "docker('run', '--rm', '--network=none', IMAGE);",
    "execute('docker', ['run', '--rm', '-i', '--network', 'none', IMAGE], {input});", "docker('start', id);",
    "execute('docker', ['compose', '--file', file, 'config']);\nmachine.run('create');", `const example = "docker('run', 'a')";`]) {
    expect(problems(right), right).toEqual([]);
  }
  for (const wrong of ["docker('create', IMAGE);", "docker('run', '--rm', IMAGE);", "dockerLines('container', 'run', IMAGE);",
    "docker('run', '--network', 'kind', IMAGE);", "docker('run', '--network=host', IMAGE);", "docker('run', IMAGE, '--network', 'none');",
    "docker(\n  'run', IMAGE);", "execute('docker', ['run', '--rm', IMAGE]);", "spawn('docker', [\n  'create', IMAGE]);",
    "docker('compose', '--file', file, 'up');", "execute('docker', ['compose', 'run', 'web']);", "docker('network', 'connect', 'kind', id);"]) {
    expect(problems(wrong), wrong).toEqual([`new/new.spec.ts:2 ${ADVICE}`]);
  }

  const files = {
    'new/new.spec.ts': "import {first} from './first';", 'new/first.ts': "import {second} from '../second';",
    'second.ts': "docker('run', IMAGE);", 'nobody.ts': "docker('run', IMAGE);",
  };
  expect(networkProblems(files, [])).toEqual([`second.ts:1 ${ADVICE}`]);
  expect(networkProblems(files, ['new/new.spec.ts'])).toEqual([]);
});
