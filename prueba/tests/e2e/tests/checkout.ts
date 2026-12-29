import {execFile, spawn} from 'node:child_process';
import {accessSync, chmodSync, constants, cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {constants as system, tmpdir} from 'node:os';
import {basename, delimiter, join, resolve} from 'node:path';

const ROOT = resolve(__dirname, '../../../..');
const NOT_IN_A_CLEAN_CHECKOUT = new Set([
  '.git', '.harness', '.worktrees', '.local', 'node_modules', 'target', 'dist', '.angular', 'test-results', 'playwright-report',
  // What logs.sh writes.
  'logs',
]);

export type Result = {code: number; stdout: string; output: string};
/** `interrupt` is Ctrl-C: the terminal sends it to every program that the command started. `terminate` is `kill`: only the command gets it. */
export type Running = {ended: Promise<Result>; interrupt: () => void; terminate: () => void};

/** A clean copy of the checkout in a temporary folder. Its path is new, so its Compose projects are too. */
export class Checkout {
  private readonly parent = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-')));
  readonly path = join(this.parent, 'checkout');
  readonly tools = join(this.parent, 'tools');

  constructor() {
    cpSync(ROOT, this.path, {recursive: true, filter: (source) => !NOT_IN_A_CLEAN_CHECKOUT.has(basename(source))});
    mkdirSync(this.tools);
  }

  /** Makes the tool available when the PATH is only `tools` and the system folders. */
  link(name: RegExp): void {
    const linked = new Set<string>();
    for (const folder of (process.env.PATH ?? '').split(delimiter)) {
      for (const file of list(folder)) {
        if (name.test(file) && !linked.has(file)) {
          linked.add(file);
          symlinkSync(join(folder, file), join(this.tools, file));
        }
      }
    }
  }

  /** Puts a script in the place of a tool. */
  replaceTool(name: string, script: string): void {
    this.writeScript(join(this.tools, name), script);
  }

  writeScript(path: string, script: string): void {
    writeFileSync(path, `#!/bin/bash\n${script}\n`);
    chmodSync(path, 0o755);
  }

  run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<Result> {
    return execute(join(this.path, command), args, {cwd: this.path, env: {...process.env, BASE_URL: undefined, ...env}});
  }

  /** Like a command that a person starts in a terminal, so that the test can send it a signal. */
  start(command: string, args: string[], env: NodeJS.ProcessEnv): Running {
    const program = spawn(join(this.path, command), args, {
      cwd: this.path, env: {...process.env, BASE_URL: undefined, ...env}, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const texts = {stdout: '', output: ''};
    program.stdout.setEncoding('utf8').on('data', (text: string) => {
      texts.stdout += text;
      texts.output += text;
    });
    program.stderr.setEncoding('utf8').on('data', (text: string) => {
      texts.output += text;
    });
    const ended = new Promise<Result>((done, fail) => {
      program.once('error', fail);
      // A shell shows the end by a signal as 128 and its number.
      program.once('close', (code, signal) => done({code: code ?? 128 + system.signals[signal!], ...texts}));
    });
    return {ended, interrupt: () => process.kill(-program.pid!, 'SIGINT'), terminate: () => process.kill(program.pid!, 'SIGTERM')};
  }

  delete(): void {
    rmSync(this.parent, {recursive: true, force: true});
  }
}

/** @param canBeStopped the end by a signal is a result, as 128 and its number like in a shell. Without it that is an error of the test */
export function execute(file: string, args: string[], {input, canBeStopped = false, ...options}: {
  cwd?: string; env?: NodeJS.ProcessEnv; input?: string; canBeStopped?: boolean;
} = {}): Promise<Result> {
  return new Promise((done, fail) => {
    const program = execFile(file, args, {...options, maxBuffer: 256 * 1024 * 1024}, (error, stdout, stderr) => {
      // A text in `code` is an error of Node, such as too much output.
      if (canBeStopped && error?.signal && typeof error.code !== 'string') {
        done({code: 128 + system.signals[error.signal], stdout, output: stdout + stderr});
      } else if (error && typeof error.code !== 'number') {
        fail(error);
      } else {
        done({code: error ? Number(error.code) : 0, stdout, output: stdout + stderr});
      }
    });
    if (input !== undefined) {
      program.stdin!.end(input);
    }
  });
}

export async function docker(...args: string[]): Promise<string> {
  const result = await execute('docker', args);
  if (result.code !== 0) {
    throw new Error(`docker ${args.join(' ')}: ${result.output}`);
  }
  return result.stdout.trim();
}

export async function dockerLines(...args: string[]): Promise<string[]> {
  return (await docker(...args)).split('\n').filter((line) => line !== '');
}

/** Slot and project name that the harness gave to this checkout. */
export const ownSlot = Number(process.env.HARNESS_SLOT || 0);
export const projectPrefix = process.env.COMPOSE_PROJECT_NAME || 'northgate';

function list(folder: string): string[] {
  try {
    accessSync(folder, constants.R_OK);
    return readdirSync(folder);
  } catch {
    return [];
  }
}
