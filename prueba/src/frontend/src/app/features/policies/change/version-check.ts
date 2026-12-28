import { DestroyRef, inject } from '@angular/core';
import { PoliciesApi, type VersionedPolicy } from '../policies-api';
import { ChangeFlow } from './change-flow';

/** The agent can go from tab to tab quickly, and one look is enough for a while. */
const PAUSE_MS = 10_000;

/**
 * When the agent comes back to the tab, asks whether the policy still has the version that the page shows. It changes
 * nothing of the page, and a failure is not shown: the next action of the agent says so. To be called while the
 * component of one policy is created.
 */
export function checkOnReturn(current: () => VersionedPolicy): void {
  const api = inject(PoliciesApi);
  const flow = inject(ChangeFlow);
  let askedAt = -PAUSE_MS;

  const returned = () => {
    const busy = flow.saving() || flow.question() || flow.reloadOffered() || flow.updated();
    if (document.visibilityState !== 'visible' || busy || performance.now() - askedAt < PAUSE_MS) {
      return;
    }
    askedAt = performance.now();
    flow.unlessPressed(api.get(current().policy.id)).subscribe({
      next: ({ etag }) => flow.updated.set(etag !== current().etag),
      error: () => undefined,
    });
  };

  document.addEventListener('visibilitychange', returned);
  inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', returned));
}
