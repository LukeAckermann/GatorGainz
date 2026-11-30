import type { LevelProgress } from '@gatorgainz/types';

export const BASE_XP = 100;
export const XP_EXPONENT = 1.5;

/** Cost to advance from this level, rounded up to a whole XP point. */
function xpRequired(level: number) {
  return Math.ceil(BASE_XP * level ** XP_EXPONENT);
}

/** Derive progression from the current sum of saved workout awards. */
export function getLevelProgress(totalXp: number): LevelProgress {
  let level = 1;
  let xpIntoLevel = totalXp;
  let xpRequiredForNextLevel = xpRequired(level);
  while (xpIntoLevel >= xpRequiredForNextLevel) {
    xpIntoLevel -= xpRequiredForNextLevel;
    level += 1;
    xpRequiredForNextLevel = xpRequired(level);
  }
  return { level, xpIntoLevel, xpRequiredForNextLevel };
}
