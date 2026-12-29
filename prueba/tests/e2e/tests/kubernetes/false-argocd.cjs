/*
 * The Application of Argo CD in the false cluster of false-program.cjs, and the way in which kubectl shows its fields. Argo CD works
 * after an answer and not at once: argocd.json has what it does after the Application is created, and after an operation is started.
 */

const clock = require('./false-state.cjs');

/** The one of the scripts, which goes on when they sleep: see false-clock.sh. */
const now = () => clock.now(process.env.FAKE_STATE);
/** As in extras/deploy/argocd/prod.yaml, but with one value that is not there: it shows that a script copies it. */
const syncPolicy = {
  automated: {prune: true, selfHeal: true}, syncOptions: ['PruneLast=true', 'ServerSideApply=true'],
  retry: {limit: 1, refresh: true, backoff: {duration: '10s', maxDuration: '59s'}},
};
const REFRESHED = 'argocd.argoproj.io/refresh';

/** What the last step that has begun says. A step has the milliseconds from the start. */
function statusNow({status, since, steps = []}) {
  return steps.filter(({after}) => now() - since >= after).at(-1)?.status ?? status;
}

/**
 * The object as Kubernetes gives it, with the fields that say how it goes. Argo CD needs `refreshSeconds` to look at Git again, and takes the
 * annotation away when its status is the new one.
 */
function shownApplication(application) {
  const {name, operation, refreshedAt = 0, refreshSeconds = 1} = application;
  const status = statusNow(application);
  const isRefreshing = now() - refreshedAt < refreshSeconds * 1000;
  // An operation is in the object until its last try has ended. Before the first step, Argo CD has not seen it.
  const isThere = status?.phase === 'Running' || (operation !== undefined && status === application.status);
  const time = new Date(Math.max(application.since, refreshedAt)).toISOString();
  return {
    apiVersion: 'argoproj.io/v1alpha1', kind: 'Application',
    metadata: {name, namespace: 'argocd', ...(isRefreshing ? {annotations: {[REFRESHED]: 'normal'}} : {})},
    spec: {project: 'northgate', syncPolicy},
    ...(isThere ? {operation: operation ?? {initiatedBy: {automated: true}, sync: {}}} : {}),
    ...(status === undefined ? {} : {status: {
      reconciledAt: time, sync: {status: status.sync, revision: 'c0'.repeat(20)}, health: {status: status.health},
      ...(status.phase === undefined ? {} : {operationState: {
        phase: status.phase, message: status.message ?? '', startedAt: time, ...(status.phase === 'Running' ? {} : {finishedAt: time}), operation: {sync: {}},
        ...(status.resources === undefined ? {} : {syncResult: {revision: 'c0'.repeat(20), resources: status.resources}}),
      }}),
      ...(status.condition === undefined ? {} : {conditions: [{type: 'ComparisonError', message: status.condition}]}),
    }}),
  };
}

const textOf = (value) => (value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));

/** The values at one path, such as `.status.conditions[?(@.type=="Synced")].message`. Nothing if a part of it is not there. */
function valuesAt(path, from) {
  let [values, rest] = [[from], path];
  while (rest !== '') {
    const [all, name, quoted, filter, index] = /^(?:\.((?:[\w/-]|\\\.)+)|\['([^']+)'\]|\[\?\(@(.+?)\)\]|\[(\*|\d+)\])/.exec(rest)
      ?? (() => { throw new Error(`The false kubectl does not know the path ${path}`); })();
    rest = rest.slice(all.length);
    const key = (quoted ?? name)?.replaceAll('\\.', '.');
    if (key !== undefined) {
      values = values.map((value) => value?.[key]);
    } else if (filter !== undefined) {
      const [, field, sign, wanted] = /^(.+?)\s*(==|!=)\s*["']?(.*?)["']?$/.exec(filter);
      values = values.flatMap((value) => value ?? []).filter((value) => {
        const [found] = valuesAt(field, value);
        return found !== undefined && (textOf(found) === wanted) === (sign === '==');
      });
    } else {
      values = values.flatMap((value) => (index === '*' ? value ?? [] : value?.[Number(index)]));
    }
    values = values.filter((value) => value !== undefined);
  }
  return values;
}

/** The answer to `--output jsonpath=...`. */
function jsonpath(template, object) {
  const range = /{range\s+([^}]+)}(.*?){end}/s.exec(template);
  if (range) {
    const [all, path, body] = range;
    const middle = valuesAt(path.replace(/^\$/, ''), object).map((value) => jsonpath(body, value)).join('');
    return jsonpath(template.slice(0, range.index), object) + middle + jsonpath(template.slice(range.index + all.length), object);
  }
  return template.replace(/{([^}]*)}/g, (_, path) => (/^["']/.test(path) ? path.slice(1, -1).replaceAll('\\n', '\n').replaceAll('\\t', '\t')
    : valuesAt(path.trim().replace(/^[$@]/, ''), object).map(textOf).join(' ')));
}

module.exports = {jsonpath, REFRESHED, shownApplication, statusNow};
