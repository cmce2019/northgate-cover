import {execFile} from 'node:child_process';
import {constants as system} from 'node:os';

export type Result = {code: number; stdout: string; output: string};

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
