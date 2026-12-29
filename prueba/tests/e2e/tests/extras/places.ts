import {existsSync, readFileSync} from 'node:fs';
import {join, posix} from 'node:path';
import {anchors, git, relativeTargets, ROOT} from '../readme/readme';

/*
 * `deploy/`, `infra/` and `docs/` are below `extras/` in a checkout (S64), and `deploy/` is in the root of `deployed/dev` and `deployed/prod`. So the
 * same words can be right or wrong. This says which ones a text for people may have.
 */

/** Not in Git: a person or Terraform writes them, and the evidence of AKS comes later. */
const OF_A_PERSON = /(?:^|\/)(?:\.env|terraform\.tfvars|(?:errored|terraform)\.tfstate)$|^extras\/docs\/aks\b/;
/** A path as a person types it in the root, also behind `origin/main:` and behind `$(git rev-parse --show-toplevel)/`. Not the end of a longer one. */
const PATHS = /(?:(?<![\w./<-])|(?<=\)\/))(extras\/)?((?:deploy|infra|docs)\/[\w/-]*(?:\.[\w-]+)*)/g;

export async function repositoryFiles(): Promise<string[]> {
  return (await git('ls-files', '-z')).split('\0').filter(Boolean);
}

export const isIn = (files: string[], path: string): boolean => {
  const name = path.replace(/\/$/, '');
  return files.some((file) => file === name || file.startsWith(`${name}/`));
};

/** Without each link, its name and its address: `linkProblems` looks at the address. */
const withoutLinks = (markdown: string): string => markdown.replace(/!?\[[^\]\n]*\]\([^)\n]*\)/g, '');

/** What is wrong in the paths of a text: `path: why`, each one once. */
export function pathProblems(markdown: string, files: string[]): string[] {
  const problems = withoutLinks(markdown).split('\n').flatMap((line) => [...line.matchAll(PATHS)].flatMap(([, extras, path]) => {
    const place = `extras/${path}`;
    if (!isIn(files, place) && !OF_A_PERSON.test(place)) {
      return [`${extras ?? ''}${path}: ${place} is not in Git`];
    }
    if (extras !== undefined) {
      return [];
    }
    // Only deploy/ is in the branches. A script starts from a checkout, never from there. A file has to stand beside the name of the branch.
    const isOfABranch = path.startsWith('deploy/') && !path.endsWith('.sh') && (!files.includes(place) || /\bdeployed\/(?:dev|prod)\b/.test(line));
    return isOfABranch ? [] : [`${path}: in a checkout it is ${place}`];
  }));
  return [...new Set(problems)];
}

/** Each link of a file that leads nowhere. */
export function linkProblems(file: string, files: string[]): string[] {
  return relativeTargets(readFileSync(join(ROOT, file), 'utf8')).flatMap((target) => {
    const [path, anchor] = decodeURI(target).split('#');
    const place = path === '' ? file : posix.normalize(posix.join(posix.dirname(file), path));
    if (!isIn(files, place)) {
      return [`${file}: ${target}`];
    }
    const hasHeadings = anchor && place.endsWith('.md') && existsSync(join(ROOT, place));
    return hasHeadings && !anchors(readFileSync(join(ROOT, place), 'utf8')).has(anchor) ? [`${file}: ${target} has no such heading`] : [];
  });
}
