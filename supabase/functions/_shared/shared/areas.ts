// GENERATED from packages/shared/src/areas.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Area names. Scribe never creates an Area whose name duplicates or nearly duplicates an
// existing one (PRD 6.13), so both the capture function and the pipeline ask here first.

const singular = (word: string) => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
};

/** The comparison form of a name: no case, accents, punctuation, emoji or plural endings. */
export function areaNameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(singular)
    .join(' ');
}

/** Edit distance where swapping two neighbouring letters counts as one slip. Stops caring past 2. */
function slips(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/** Short names differ by one letter all the time (Fun, Fund), so a slip only counts in longer ones. */
const SLIP_MIN_LENGTH = 5;

export function isNearDuplicateAreaName(a: string, b: string): boolean {
  const x = areaNameKey(a);
  const y = areaNameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return Math.min(x.length, y.length) >= SLIP_MIN_LENGTH && slips(x, y) <= 1;
}

export function findSimilarArea<T extends { name: string }>(name: string, areas: readonly T[]): T | undefined {
  return areas.find((area) => isNearDuplicateAreaName(area.name, name));
}

/** The emoji choices of the New Area sheet, in the order the design shows them. */
export const AREA_EMOJI = ['📁', '🍳', '🍲', '📚', '🎧', '🌿', '💡', '🎬', '🧳', '🏡', '💰', '🎨', '🧪', '⭐'] as const;
export const AREA_NAME_MAX = 60;
