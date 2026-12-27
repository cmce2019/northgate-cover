/** For `sort` and `toSorted` of texts. Both sides of a comparison need the same order. */
export const byName = (one: string, other: string): number => one.localeCompare(other);
