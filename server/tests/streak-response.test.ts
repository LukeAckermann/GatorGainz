import { readSummary } from '../../client/src/account-summary-api';

const summary = {
  account: { id: 'a', fullName: 'Athlete', email: 'a@example.test', joinedAt: '2026-01-01' },
  totals: { workouts: 0, activeMinutes: 0, points: 0, scoredWorkouts: 0 },
  progression: { level: 1, xpIntoLevel: 0, xpRequiredForNextLevel: 100 },
  recentWorkouts: [], goals: [], generatedAt: '2026-12-01T12:00:00Z',
};

describe('streak response validation', () => {
  test('keeps real zero values and accepts an older server with no streak field', () => {
    expect(readSummary(summary).streaks).toBeUndefined();
    expect(readSummary({ ...summary, streaks: { current: 0, longest: 0 } }).streaks).toEqual({ current: 0, longest: 0 });
  });

  test('reads weekly activity and streaks from the same response', () => {
    const weeklyActivity = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03',
      '2026-12-04', '2026-12-05', '2026-12-06'].map((date, index) => ({
      date,
      workouts: index < 2 ? 1 : 0,
      activeMinutes: index < 2 ? 30 : 0,
    }));
    const streaks = { current: 2, longest: 3 };

    expect(readSummary({ ...summary, weeklyActivity, streaks })).toMatchObject({
      weeklyActivity,
      streaks,
    });
  });

  test.each([
    null,
    { current: -1, longest: 2 },
    { current: 1.5, longest: 2 },
    { current: 3, longest: 2 },
    { current: 1, longest: '2' },
    { current: 1 },
  ])('rejects malformed streak data: %j', (streaks) => {
    expect(() => readSummary({ ...summary, streaks })).toThrow();
  });
});
