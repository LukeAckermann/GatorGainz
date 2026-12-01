import request from 'supertest';
import type { AccountSummaryResponse } from '@gatorgainz/types';
import { createApp } from '../src/app';
import { createDemoStore } from '../src/data/demo-store';
import { goalProgress, orderGoals } from '../src/me/summary';
import { SessionOnlyAuthStore } from './helpers/session-auth-store';

type App = ReturnType<typeof createApp>;

function setup() {
  const store = createDemoStore();
  const authStore = new SessionOnlyAuthStore();
  return { app: createApp(store, { authStore }), authStore };
}

let keyCounter = 0;
function submit(app: App, cookie: string, overrides: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/workouts')
    .set('Cookie', cookie)
    .set('X-GatorGainz-Request', '1')
    .send({
      name: 'Bench day',
      category: 'strength',
      durationMinutes: 45,
      completedAt: '2026-10-20',
      submissionKey: `summary-key-${++keyCounter}`,
      exercises: [{ name: 'Barbell bench press', sets: 4, reps: 8 }],
      ...overrides,
    });
}

const summary = (app: App, cookie: string) =>
  request(app).get('/api/me/summary').set('Cookie', cookie);

describe('GET /api/me/summary', () => {
  it('returns real zeros and empty lists for a new account', async () => {
    const { app, authStore } = setup();
    const { user, cookie } = authStore.signIn('New Gator');
    const response = await summary(app, cookie);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body: AccountSummaryResponse = response.body;
    expect(body.account).toEqual(user);
    expect(body.totals).toEqual({ workouts: 0, activeMinutes: 0, points: 0, scoredWorkouts: 0 });
    expect(body.progression).toEqual({ level: 1, xpIntoLevel: 0, xpRequiredForNextLevel: 100 });
    expect(body.recentWorkouts).toEqual([]);
    expect(body.goals).toEqual([]);
    expect(Number.isNaN(Date.parse(body.generatedAt))).toBe(false);
  });

  it('totals workouts, minutes, and server-awarded points; unscored workouts add 0 points', async () => {
    const { app, authStore } = setup();
    const { cookie } = authStore.signIn('A');
    const scored = await submit(app, cookie);
    expect(scored.status).toBe(201);
    await submit(app, cookie, {
      name: 'Walk',
      category: 'cardio',
      durationMinutes: 30,
      completedAt: '2026-10-21',
      submissionKey: undefined,
      exercises: undefined,
    });
    const body: AccountSummaryResponse = (await summary(app, cookie)).body;
    expect(body.totals).toEqual({
      workouts: 2,
      activeMinutes: 75,
      points: scored.body.award.points,
      scoredWorkouts: 1,
    });
    expect(body.totals.points).toBe(96);
    expect(body.recentWorkouts.map((w) => [w.name, w.points])).toEqual([
      ['Walk', null],
      ['Bench day', 96],
    ]);
  });

  it('matches GET /api/me/points and the first page of GET /api/me/workouts', async () => {
    const { app, authStore } = setup();
    const { cookie } = authStore.signIn('A');
    for (let day = 1; day <= 7; day++) {
      await submit(app, cookie, { completedAt: `2026-10-0${day}`, name: `Day ${day}` });
    }
    const body: AccountSummaryResponse = (await summary(app, cookie)).body;
    const points = (await request(app).get('/api/me/points').set('Cookie', cookie)).body;
    const history = (await request(app).get('/api/me/workouts?limit=5').set('Cookie', cookie)).body;
    expect(body.totals.points).toBe(points.total);
    expect(body.progression).toEqual(points.progression);
    expect(body.totals.scoredWorkouts).toBe(points.awardedWorkouts);
    expect(body.recentWorkouts).toEqual(history.items);
    expect(body.recentWorkouts).toHaveLength(5);
  });

  it('never includes another account’s data', async () => {
    const { app, authStore } = setup();
    const a = authStore.signIn('A');
    const b = authStore.signIn('B');
    await submit(app, a.cookie);
    const forB: AccountSummaryResponse = (await summary(app, b.cookie)).body;
    expect(forB.account.id).toBe(b.user.id);
    expect(forB.totals.workouts).toBe(0);
    expect(forB.recentWorkouts).toEqual([]);
  });

  it('reflects edits and deletes immediately', async () => {
    const { app, authStore } = setup();
    const { cookie } = authStore.signIn('A');
    const saved = await submit(app, cookie);
    const id = saved.body.workout.id;
    await request(app)
      .put(`/api/me/workouts/${id}`)
      .set('Cookie', cookie)
      .set('X-GatorGainz-Request', '1')
      .send({
        name: 'Bench day',
        category: 'strength',
        durationMinutes: 60,
        completedAt: '2026-10-20',
      });
    let body: AccountSummaryResponse = (await summary(app, cookie)).body;
    expect(body.totals).toMatchObject({ workouts: 1, activeMinutes: 60, points: 0 });
    await request(app)
      .delete(`/api/me/workouts/${id}`)
      .set('Cookie', cookie)
      .set('X-GatorGainz-Request', '1');
    body = (await summary(app, cookie)).body;
    expect(body.totals).toEqual({ workouts: 0, activeMinutes: 0, points: 0, scoredWorkouts: 0 });
  });

  it('returns 401 for missing, expired, and revoked sessions', async () => {
    const { app, authStore } = setup();
    expect((await request(app).get('/api/me/summary')).status).toBe(401);
    const expired = authStore.signIn('Old', -1);
    expect((await summary(app, expired.cookie)).status).toBe(401);
    const revoked = authStore.signIn('Gone');
    authStore.revoke(revoked.token);
    expect((await summary(app, revoked.cookie)).status).toBe(401);
  });

  it('returns 503 instead of demo data when accounts are unavailable', async () => {
    const app = createApp(createDemoStore());
    const response = await request(app).get('/api/me/summary');
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: expect.any(String) });
  });
});

describe('goal progress', () => {
  const goal = {
    id: 'g1',
    userId: 'u1',
    title: 'Four this week',
    targetWorkouts: 4,
    completedWorkouts: 3,
    startDate: '2026-11-23',
    targetDate: '2026-11-29',
  };

  it('calculates a floored, capped percentage', () => {
    expect(goalProgress(goal, '2026-11-25').percentComplete).toBe(75);
    expect(
      goalProgress({ ...goal, targetWorkouts: 3, completedWorkouts: 1 }, '2026-11-25')
        .percentComplete,
    ).toBe(33);
    expect(goalProgress({ ...goal, completedWorkouts: 9 }, '2026-11-25').percentComplete).toBe(100);
    expect(goalProgress({ ...goal, completedWorkouts: 0 }, '2026-11-25').percentComplete).toBe(0);
  });

  it('derives status from the date range and target, inclusive of both dates', () => {
    expect(goalProgress(goal, '2026-11-22').status).toBe('upcoming');
    expect(goalProgress(goal, '2026-11-23').status).toBe('active');
    expect(goalProgress(goal, '2026-11-29').status).toBe('active');
    expect(goalProgress(goal, '2026-11-30').status).toBe('expired');
    expect(goalProgress({ ...goal, completedWorkouts: 4 }, '2026-11-30').status).toBe('completed');
  });

  it('orders active, upcoming, completed, then expired', () => {
    const ordered = orderGoals([
      { ...goalProgress(goal, '2026-11-25'), id: 'a', status: 'expired' },
      { ...goalProgress(goal, '2026-11-25'), id: 'b', status: 'completed' },
      { ...goalProgress(goal, '2026-11-25'), id: 'c', status: 'upcoming' },
      { ...goalProgress(goal, '2026-11-25'), id: 'd', status: 'active' },
    ]);
    expect(ordered.map((g) => g.id)).toEqual(['d', 'c', 'b', 'a']);
  });
});
