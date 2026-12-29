import {
  constants, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {Checkout, execute, type Result} from '../checkout';

const ROOT = resolve(__dirname, '../../../../..');
export const BACKEND = 'prueba/src/backend';
export const FRONTEND = 'prueba/src/frontend';
export const TESTS = 'prueba/tests';
/** The unit tests of the page (S63). */
export const PAGE_TESTS = `${TESTS}/frontend`;
const LINK = `${PAGE_TESTS}/node_modules`;

/** Every file of the unit tests of the page. `node_modules` is a link to the packages, whose own tests are not ours. */
export function filesOfPageTests(tree: string, folder = PAGE_TESTS): string[] {
  if (!existsSync(join(tree, folder))) {
    return [];
  }
  return readdirSync(join(tree, folder), {withFileTypes: true}).filter(({name}) => name !== 'node_modules')
    .flatMap((entry) => entry.isDirectory() ? filesOfPageTests(tree, `${folder}/${entry.name}`) : [`${folder}/${entry.name}`]);
}

/** The unit tests of the page, their setup and their helpers that are still beside the code. Git does not know an empty folder. */
export const pageTestsBesideTheCode = (tree: string): string[] => readdirSync(join(tree, FRONTEND, 'src'), {recursive: true, encoding: 'utf8'})
  .filter((file) => /\.spec\.ts$|^test-setup\.ts$|^testing\/.*\./.test(file)).map((file) => `${FRONTEND}/src/${file}`);

/** A copy of the checkout, where the tests put broken examples and run the real tools. */
export class Project extends Checkout {
  /** A copy and not a link: `npm ci` deletes node_modules, and it must never delete the one of the checkout. */
  installFrontend(): void {
    // The link of the checkout as it is, so that a wrong or a missing one is not corrected here.
    if (lstatSync(join(ROOT, LINK), {throwIfNoEntry: false})?.isSymbolicLink()) {
      symlinkSync(readlinkSync(join(ROOT, LINK)), join(this.path, LINK));
    }
    const installed = join(ROOT, FRONTEND, 'node_modules');
    if (!existsSync(installed)) {
      return; // verify.sh installs it.
    }
    const copy = join(this.path, FRONTEND, 'node_modules');
    cpSync(installed, copy, {recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE});
    // verify.sh installs again when the lock file is newer than this file.
    const later = new Date(Date.now() + 1000);
    utimesSync(join(copy, '.package-lock.json'), later, later);
  }

  /**
   * The broken examples must fail before any test. Without tests, a missing check is found in seconds and without Docker.
   * Their project stays and is the last one, so every other project is checked before it.
   */
  removeJavaTests(): void {
    for (const folder of ['unit', 'integration', 'architecture'].map((name) => `${TESTS}/${name}`)) {
      this.remove(folder);
      mkdirSync(join(this.path, folder), {recursive: true});
    }
  }

  write(file: string, text: string): void {
    mkdirSync(dirname(join(this.path, file)), {recursive: true});
    writeFileSync(join(this.path, file), text);
  }

  read(file: string): string {
    return readFileSync(join(this.path, file), 'utf8');
  }

  remove(...files: string[]): void {
    for (const file of files) {
      rmSync(join(this.path, file), {recursive: true, force: true});
    }
  }

  verify(part: string): Promise<Result> {
    return this.run('verify.sh', [part], {});
  }

  /** A command in a folder of the copy. */
  in(folder: string, command: string, ...args: string[]): Promise<Result> {
    return execute(command, args, {cwd: join(this.path, folder)});
  }
}

/** Number of the only line that contains the text. */
export function lineOf(source: string, text: string): number {
  const found = source.split('\n').flatMap((line, index) => (line.includes(text) ? [index + 1] : []));
  if (found.length !== 1) {
    throw new Error(`${found.length} lines contain "${text}"`);
  }
  return found[0];
}

export function repeat(times: number, line: (index: number) => string): string {
  return Array.from({length: times}, (_, index) => line(index)).join('');
}
