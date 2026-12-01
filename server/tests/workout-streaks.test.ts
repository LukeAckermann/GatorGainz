import request from 'supertest';
import { createApp } from '../src/app';
import { createDemoStore } from '../src/data/demo-store';
import { streaks } from '../src/community/stats';
import { SessionOnlyAuthStore } from './helpers/session-auth-store';

describe('workout streaks in the account summary', () => {
  const now = new Date('2026-12-01T12:00:00Z');

  test.each([
    [[], '2026-12-01', { current: 0, longest: 0 }],
    [['2026-12-01'], '2026-12-01', { current: 1, longest: 1 }],
    [['2026-11-30'], '2026-12-01', { current: 1, longest: 1 }],
    [['2026-11-29'], '2026-12-01', { current: 0, longest: 1 }],
    [['2026-12-01', '2026-11-30', '2026-11-30', '2026-11-29'], '2026-12-01', { current: 3, longest: 3 }],
    [['2026-11-25', '2026-11-26', '2026-11-27', '2026-12-01'], '2026-12-01', { current: 1, longest: 3 }],
    [['2026-12-02'], '2026-12-01', { current: 0, longest: 0 }],
    [['2026-12-31', '2027-01-01'], '2027-01-01', { current: 2, longest: 2 }],
    [['2028-02-28', '2028-02-29', '2028-03-01'], '2028-03-01', { current: 3, longest: 3 }],
  ])('counts distinct consecutive calendar days: %j', (dates, today, expected) => {
    expect(streaks(dates as string[], today as string)).toEqual(expected);
  });

  test('uses all saved dates, isolates accounts, and reflects edits and deletes', async () => {
    const store = createDemoStore();
    const save = (userId: string, completedAt: string) => store.createWorkout(userId, {
      name: 'Training', category: 'strength', durationMinutes: 20, completedAt,
    });
    const saved = [];
    for (const date of ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']) {
      saved.push(await save('streak-a', date));
    }
    await save('streak-b', '2026-11-25');
    const duplicate = await save('streak-a', '2026-12-01');
    expect((await store.getAccountSummary('streak-a', now)).streaks).toEqual({ current: 6, longest: 6 });
    expect((await store.getAccountSummary('streak-empty', now)).streaks).toEqual({ current: 0, longest: 0 });
    await store.deleteUserWorkout('streak-a', duplicate.id);
    expect((await store.getAccountSummary('streak-a', now)).streaks?.current).toBe(6);
    await store.deleteUserWorkout('streak-a', saved[2].id);
    expect((await store.getAccountSummary('streak-a', now)).streaks).toEqual({ current: 3, longest: 3 });
    await store.updateUserWorkout('streak-a', saved[4].id, {
      name: 'Moved workout', category: 'strength', durationMinutes: 20, completedAt: '2026-11-28',
    }, [], () => null);
    expect((await store.getAccountSummary('streak-a', now)).streaks).toEqual({ current: 1, longest: 4 });
    const offsetNow = new Date('2026-12-01T23:30:00-05:00');
    expect((await store.getAccountSummary('streak-a', offsetNow)).streaks?.current).toBe(1);
  });

  test('exposes only the session owner’s streak and requires authentication', async () => {
    const store = createDemoStore();
    const authStore = new SessionOnlyAuthStore();
    const app = createApp(store, { authStore, now: () => now });
    const a = authStore.signIn('A');
    const b = authStore.signIn('B');
    await store.createWorkout(a.user.id, { name: 'Run', category: 'cardio', durationMinutes: 20, completedAt: '2026-12-01' });
    expect((await request(app).get('/api/me/summary').set('Cookie', a.cookie)).body.streaks).toEqual({ current: 1, longest: 1 });
    expect((await request(app).get('/api/me/summary').set('Cookie', b.cookie)).body.streaks).toEqual({ current: 0, longest: 0 });
    expect((await request(app).get('/api/me/summary')).status).toBe(401);
  });
});
