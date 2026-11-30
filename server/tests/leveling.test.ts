import { getLevelProgress } from '../src/scoring/leveling';

describe('XP leveling', () => {
  it.each([
    [0, 1, 0, 100],
    [99, 1, 99, 100],
    [100, 2, 0, 283],
    [101, 2, 1, 283],
    [382, 2, 282, 283],
    [383, 3, 0, 520],
    [902, 3, 519, 520],
    [903, 4, 0, 800],
    [1704, 5, 1, 1119],
  ])('turns %i total XP into level %i and %i of %i XP', (total, level, earned, required) => {
    expect(getLevelProgress(total)).toEqual({
      level,
      xpIntoLevel: earned,
      xpRequiredForNextLevel: required,
    });
  });
});
