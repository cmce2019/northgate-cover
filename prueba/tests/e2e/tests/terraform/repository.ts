import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {execute} from '../checkout';

/** Git in a folder, without the configuration of the person and without the variables that a hook gives. */
export async function git(folder: string, ...args: string[]): Promise<{code: number; output: string}> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return execute('git', args, {cwd: folder, env: {...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'}});
}

export async function filesInGit(folder: string, ...paths: string[]): Promise<string[]> {
  const result = await git(folder, 'ls-files', '-z', '--', ...paths);
  if (result.code !== 0) {
    throw new Error(result.output);
  }
  return result.output.split('\0').filter((file) => file !== '');
}

/** Files that Terraform writes, or with the values of a person: their names are enough. */
export async function forbiddenNames(folder: string): Promise<string[]> {
  return (await filesInGit(folder)).filter((file) =>
    /(^|\/)\.terraform\/|\.tfstate($|\.)|\.tfvars(\.json)?$|(^|[/.])tfplan$/.test(file));
}

const ZEROS = '00000000-0000-0000-0000-000000000000';

/** Everything in extras/infra/ that says who, where or with which password, as `file: value`. */
export async function forbiddenValues(folder: string): Promise<string[]> {
  return (await filesInGit(folder, 'extras/infra')).flatMap((file) =>
    valuesIn(readFileSync(join(folder, file), 'utf8')).map((value) => `${file}: ${value}`));
}

function valuesIn(text: string): string[] {
  const all = (pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[0]);
  return [
    ...all(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi).filter((id) => id !== ZEROS),
    ...all(/[\w.-]+\.onmicrosoft\.com\b/gi),
    ...all(/[\w.+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+/gi).filter((email) => !/@(.+\.)?example\.com$/i.test(email)),
    ...all(/(?<![\w.])\d{1,3}(\.\d{1,3}){3}(?!\w|\.\d)/g).filter((address) => !isAllowed(address)),
    // The addresses of IPv6 that a person can have start with 2 or 3. 2001:db8 is for documentation.
    ...all(/(?<![\w:])[23][0-9a-f]{3}:[0-9a-f:]*[0-9a-f:]/gi).filter((address) => !/^2001:0?db8:/i.test(address)),
    // A text without ${...}, given to a password. The name of a secret, such as in secret_name, is not one.
    ...all(/"?\b(\w*_)?(password|passwd|client_secret|access_key|account_key|sas_token)(_wo)?"?\s*[=:]\s*"[^"$]+"/gi),
    ...all(/\b(password|AccountKey|SharedAccessKey|sig)=[^\s"'&;$<{]+/gi),
    ...all(/\/\/[^\s/:"'@]+:[^\s/"'@$<]+@/g),
    ...all(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g),
  ];
}

/** Of documentation, private, of the own machine, or the limits that the story rejects. No person has one of them. */
function isAllowed(address: string): boolean {
  return /^(192\.0\.2\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(address) || ['0.0.0.0', '128.0.0.0'].includes(address);
}
