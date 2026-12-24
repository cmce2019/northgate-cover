import {constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {Checkout, execute, type Result} from '../checkout';

const ROOT = resolve(__dirname, '../../../../..');
export const BACKEND = 'prueba/src/backend';
export const FRONTEND = 'prueba/src/frontend';

/** A copy of the checkout, where the tests put broken examples and run the real tools. */
export class Project extends Checkout {
  /** A copy and not a link: `npm ci` deletes node_modules, and it must never delete the one of the checkout. */
  installFrontend(): void {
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
   * A project that is built before the one with the example can keep its tests: PIT fails without the ones of domain.
   */
  removeJavaTests(...keep: string[]): void {
    const projects = readdirSync(join(this.path, BACKEND)).filter((name) => !keep.includes(name));
    this.remove(...projects.map((name) => `${BACKEND}/${name}/src/test/java`), 'prueba/tests/backend');
    mkdirSync(join(this.path, 'prueba/tests/backend'));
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
