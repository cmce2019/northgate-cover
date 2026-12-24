import type { Policy } from '../policies-api';

export type VersionState = 'Reversed' | 'In force' | 'Not in force' | 'Scheduled';

type VersionsOfPolicy = Pick<Policy, 'versions' | 'cancelledFrom' | 'noPremiumReason'>;

/**
 * One state for each version, in their order. It uses no clock: the API says which version is in force, and the dates of
 * the answer are `yyyy-MM-dd`, so their texts compare like the dates.
 */
export function versionStates(policy: VersionsOfPolicy): VersionState[] {
  const inForce = policy.versions.find((version) => version.inForceToday);
  return policy.versions.map((version) => {
    if (version.reversed) {
      return 'Reversed';
    }
    if (version.inForceToday) {
      return 'In force';
    }
    // A cancellation reverses only what starts after its date: a version of that day never starts.
    if (policy.cancelledFrom && version.effectiveFrom >= policy.cancelledFrom) {
      return 'Not in force';
    }
    const replaced = policy.versions.some(
      (other) =>
        !other.reversed &&
        other.number > version.number &&
        other.effectiveFrom === version.effectiveFrom,
    );
    const later =
      policy.noPremiumReason === 'NOT_STARTED' ||
      (inForce !== undefined && version.number > inForce.number);
    return !replaced && later ? 'Scheduled' : 'Not in force';
  });
}
