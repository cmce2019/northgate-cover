import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execute} from '../checkout';
import {fixture, Infra} from './infra';

export type Values = Record<string, unknown>;
export type Change = {address: string; actions: string[]; before: Values; after: Values};
/** What terraform test did: the plan or the state of each run, by its name, and the errors. */
export type Outcome = {plans: Record<string, Change[]>; states: Record<string, Record<string, Values>>; errors: string[]};

type Resource = {address: string; mode: string; values: Values};
type Line = {
  type: string;
  '@testrun'?: string;
  test_plan?: {resource_changes?: {address: string; change: {actions: string[]; before: Values | null; after: Values | null}}[]};
  test_state?: {root_module?: {resources?: Resource[]}};
  diagnostic?: {severity: string; summary: string; detail: string};
};

/**
 * terraform test in extras/infra/aks of a copy of the checkout, for each of these files of runs on its own, and what it planned as JSON. Azure
 * is simulated. The image of extras/infra/check.sh is used until it has the files of aks, so its providers are not downloaded again.
 */
export async function planned(files: Record<string, string>): Promise<Record<string, Outcome>> {
  const infra = new Infra();
  const out = mkdtempSync(join(tmpdir(), 'northgate-plans-'));
  try {
    const steps = readFileSync(join(infra.path, 'extras/infra/Dockerfile'), 'utf8').match(/^[\s\S]*?^COPY aks aks\/?\n/m)?.[0];
    if (steps === undefined) {
      throw new Error('extras/infra/Dockerfile has no step COPY aks aks');
    }
    const names = Object.keys(files);
    for (const name of names) {
      const parts = [fixture('mocks-aks.tftest.hcl'), fixture('variables-aks.tftest.hcl'), files[name]];
      infra.write(`aks/verifier_${name}.tftest.hcl`, parts.join('\n'));
    }
    // terraform test ends with an error when a run fails. The errors are in the JSON.
    const runs = names.map((name) => `RUN --network=none terraform -chdir=aks test -json -verbose -filter=verifier_${name}.tftest.hcl > /${name}.jsonl || true\n`);
    const results = names.map((name) => `COPY --from=runs /${name}.jsonl /\n`);
    const file = join(infra.path, 'extras/infra/verifier.Dockerfile');
    writeFileSync(file, `${steps.replace(/^(FROM \S+)$/m, '$1 AS runs')}${runs.join('')}FROM scratch\n${results.join('')}`);
    const result = await execute('docker', ['build', '--progress=plain', '--output', `type=local,dest=${out}`, '--file', file, join(infra.path, 'extras/infra')]);
    if (result.code !== 0) {
      throw new Error(result.output);
    }
    return Object.fromEntries(readdirSync(out).map((name) => [name.replace('.jsonl', ''), outcome(readFileSync(join(out, name), 'utf8'))]));
  } finally {
    rmSync(out, {recursive: true, force: true});
    infra.delete();
  }
}

function outcome(text: string): Outcome {
  const found: Outcome = {plans: {}, states: {}, errors: []};
  for (const line of text.split('\n').filter((one) => one !== '').map((one) => JSON.parse(one) as Line)) {
    const run = line['@testrun'] ?? '';
    if (line.type === 'test_plan') {
      found.plans[run] = (line.test_plan?.resource_changes ?? []).map(({address, change}) =>
        ({address, actions: change.actions, before: given(change.before ?? {}), after: given(change.after ?? {})}));
    }
    if (line.type === 'test_state') {
      const resources = line.test_state?.root_module?.resources ?? [];
      found.states[run] = Object.fromEntries(resources.filter(({mode}) => mode === 'managed').map(({address, values}) => [address, given(values)]));
    }
    if (line.type === 'diagnostic' && line.diagnostic?.severity === 'error') {
      found.errors.push(`${line.diagnostic.summary}: ${line.diagnostic.detail}`);
    }
  }
  return found;
}

/** Without what nobody gave: null, and an empty list of blocks. */
function given<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(given) as T;
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).filter(([, one]) => one !== null && !(Array.isArray(one) && one.length === 0))
    .map(([name, one]) => [name, given(one)])) as T;
}
