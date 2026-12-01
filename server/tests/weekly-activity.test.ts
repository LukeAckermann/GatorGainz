import { createDemoStore } from '../src/data/demo-store';
import { weekDates } from '../src/me/summary';

describe('weekly activity', () => {
  test('uses Monday–Sunday across year boundaries and UTC offsets', () => {
    expect(weekDates(new Date('2027-01-03T23:00:00Z'))).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
      '2027-01-01', '2027-01-02', '2027-01-03',
    ]);
    expect(weekDates(new Date('2027-01-03T23:00:00-05:00'))[0]).toBe('2027-01-04');
  });

  test('sums all saved workouts, fills empty days, and excludes other accounts and weeks', async () => {
    const store = createDemoStore();
    const now = new Date('2026-12-01T12:00:00Z');
    const save = (userId: string, date: string, minutes: number) => store.createWorkout(userId, {
      name: 'Training', category: 'strength', completedAt: date, durationMinutes: minutes,
    });
    const first = await save('weekly-a', '2026-11-30', 20);
    await save('weekly-a', '2026-11-30', 40);
    for (let i = 0; i < 6; i++) await save('weekly-a', '2026-12-01', 10);
    await save('weekly-a', '2026-11-29', 100);
    await save('weekly-b', '2026-11-30', 200);
    const days = (await store.getAccountSummary('weekly-a', now)).weeklyActivity!;
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ date: '2026-11-30', workouts: 2, activeMinutes: 60 });
    expect(days[1]).toEqual({ date: '2026-12-01', workouts: 6, activeMinutes: 60 });
    expect(days.slice(2).every((day) => day.workouts === 0 && day.activeMinutes === 0)).toBe(true);
    await store.deleteUserWorkout('weekly-a', first.id);
    expect((await store.getAccountSummary('weekly-a', now)).weeklyActivity![0].activeMinutes).toBe(40);
    expect((await store.getAccountSummary('weekly-empty', now)).weeklyActivity!.every((day) => day.workouts === 0)).toBe(true);
  });
});
