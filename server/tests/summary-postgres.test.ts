import request from 'supertest';
import type { AccountSummaryResponse } from '@gatorgainz/types';
import {
  ACCOUNT_A,
  ACCOUNT_A_EXPECTED,
  ACCOUNT_B,
  ACCOUNT_NEW,
  FIXTURE_PASSWORD,
  FIXTURE_TODAY,
  seedDashboardFixtures,
} from '../scripts/dashboard-fixture';
import { createTestDatabase, describePostgres, logout, type App } from './helpers/postgres-app';

const fixedNow = () => new Date(`${FIXTURE_TODAY}T15:00:00Z`);

async function signIn(app: App, email: string) {
  const response = await request(app)
    .post('/api/auth/login')
    .set('X-GatorGainz-Request', '1')
    .send({ email, password: FIXTURE_PASSWORD });
  expect(response.status).toBe(200);
  const cookies = response.headers['set-cookie'] as unknown as string[];
  return cookies.find((c) => c.startsWith('gatorgainz_session='))!.split(';')[0];
}

async function summaryFor(app: App, cookie: string): Promise<AccountSummaryResponse> {
  const response = await request(app).get('/api/me/summary').set('Cookie', cookie);
  expect(response.status).toBe(200);
  return response.body;
}

describePostgres('PostgreSQL account summary (dashboard and profile)', () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: App;
  let ids: Record<string, string>;

  beforeAll(async () => {
    db = await createTestDatabase('gg_summary_test');
    app = db.startApi(undefined, { now: fixedNow });
  });
  beforeEach(async () => {
    await db.reset();
    ids = await seedDashboardFixtures(db.pool);
  });
  afterAll(async () => {
    await db?.close();
  });

  it('matches every hand-calculated value for seeded account A', async () => {
    const body = await summaryFor(app, await signIn(app, ACCOUNT_A.email));
    expect(body.account).toMatchObject({
      id: ids[ACCOUNT_A.email],
      fullName: ACCOUNT_A.fullName,
      email: ACCOUNT_A.email,
    });
    expect(body.totals).toEqual(ACCOUNT_A_EXPECTED.totals);
    expect(body.progression).toEqual(ACCOUNT_A_EXPECTED.progression);
    expect(
      body.recentWorkouts.map((w) => [w.name, w.completedAt, w.durationMinutes, w.points]),
    ).toEqual(ACCOUNT_A_EXPECTED.recentWorkouts);
    expect(
      body.goals.map((g) => [
        g.title,
        g.completedWorkouts,
        g.targetWorkouts,
        g.percentComplete,
        g.status,
      ]),
    ).toEqual(ACCOUNT_A_EXPECTED.goals);
    expect(body.generatedAt).toBe(fixedNow().toISOString());
    expect(body.weeklyActivity).toEqual([
      { date: '2026-11-23', workouts: 0, activeMinutes: 0 },
      { date: '2026-11-24', workouts: 1, activeMinutes: 45 },
      { date: '2026-11-25', workouts: 1, activeMinutes: 25 },
      { date: '2026-11-26', workouts: 1, activeMinutes: 20 },
      { date: '2026-11-27', workouts: 0, activeMinutes: 0 },
      { date: '2026-11-28', workouts: 0, activeMinutes: 0 },
      { date: '2026-11-29', workouts: 0, activeMinutes: 0 },
    ]);
    expect(body.streaks).toEqual({ current: 0, longest: 3 });
  });

  it('agrees with independent SQL over the stored rows', async () => {
    const body = await summaryFor(app, await signIn(app, ACCOUNT_A.email));
    const { rows } = await db.pool.query(
      `SELECT (SELECT COUNT(*) FROM workouts WHERE user_id = $1)::int AS workouts,
              (SELECT SUM(duration_minutes) FROM workouts WHERE user_id = $1)::int AS minutes,
              (SELECT SUM(a.points) FROM workout_awards a JOIN workouts w ON w.id = a.workout_id
                 WHERE w.user_id = $1)::int AS points`,
      [ids[ACCOUNT_A.email]],
    );
    expect(body.totals).toMatchObject({
      workouts: rows[0].workouts,
      activeMinutes: rows[0].minutes,
      points: rows[0].points,
    });
    const points = await request(app)
      .get('/api/me/points')
      .set('Cookie', await signIn(app, ACCOUNT_A.email));
    expect(body.totals.points).toBe(points.body.total);
    expect(body.progression).toEqual(points.body.progression);
    // Goal counts must match the SCRUM-77 goals API exactly.
    const goals = await request(app)
      .get('/api/me/goals')
      .set('Cookie', await signIn(app, ACCOUNT_A.email));
    for (const goal of goals.body) {
      expect(body.goals.find((g) => g.id === goal.id)?.completedWorkouts).toBe(
        goal.completedWorkouts,
      );
    }
    expect(body.goals).toHaveLength(goals.body.length);
  });

  it('shows real zeros and empty lists for an account with no data', async () => {
    const body = await summaryFor(app, await signIn(app, ACCOUNT_NEW.email));
    expect(body.totals).toEqual({ workouts: 0, activeMinutes: 0, points: 0, scoredWorkouts: 0 });
    expect(body.recentWorkouts).toEqual([]);
    expect(body.goals).toEqual([]);
  });

  it('keeps A and B separate across logout and login on one client', async () => {
    const aCookie = await signIn(app, ACCOUNT_A.email);
    const a = await summaryFor(app, aCookie);
    await logout(app, aCookie);
    expect((await request(app).get('/api/me/summary').set('Cookie', aCookie)).status).toBe(401);
    const b = await summaryFor(app, await signIn(app, ACCOUNT_B.email));
    expect(b.account.email).toBe(ACCOUNT_B.email);
    expect(b.recentWorkouts.map((w) => w.name)).toEqual(['B only workout']);
    expect(b.goals.map((g) => g.title)).toEqual(['B only goal']);
    expect(b.totals).toEqual({ workouts: 1, activeMinutes: 15, points: 22, scoredWorkouts: 1 });
    expect(a.recentWorkouts.some((w) => w.name.startsWith('B only'))).toBe(false);
    expect(a.goals.some((g) => g.title.startsWith('B only'))).toBe(false);
  });

  it('updates totals, weekly activity, streaks, and goal progress after a new workout is saved', async () => {
    const cookie = await signIn(app, ACCOUNT_A.email);
    const saved = await request(app)
      .post('/api/workouts')
      .set('Cookie', cookie)
      .set('X-GatorGainz-Request', '1')
      .send({
        name: 'Fourth this week',
        category: 'strength',
        durationMinutes: 40,
        completedAt: '2026-11-27',
        submissionKey: 'summary-pg-fourth',
        exercises: [{ name: 'Barbell bench press', sets: 4, reps: 8 }],
      });
    expect(saved.status).toBe(201);
    const body = await summaryFor(app, cookie);
    expect(body.totals).toEqual({
      workouts: 7,
      activeMinutes: 280,
      points: 492,
      scoredWorkouts: 6,
    });
    expect(body.recentWorkouts[0].name).toBe('Fourth this week');
    expect(body.weeklyActivity).toContainEqual({
      date: '2026-11-27',
      workouts: 1,
      activeMinutes: 40,
    });
    expect(body.streaks).toEqual({ current: 4, longest: 4 });
    expect(body.goals.find((g) => g.title === 'Four this week')).toMatchObject({
      completedWorkouts: 4,
      percentComplete: 100,
      status: 'completed',
    });
  });

  it('reflects goal and account changes made through their own APIs', async () => {
    const cookie = await signIn(app, ACCOUNT_A.email);
    const write = (method: 'post' | 'patch' | 'delete', path: string) =>
      request(app)[method](path).set('Cookie', cookie).set('X-GatorGainz-Request', '1');
    const created = await write('post', '/api/me/goals').send({
      title: 'New this week',
      targetWorkouts: 2,
      startDate: '2026-11-23',
      targetDate: '2026-11-29',
    });
    expect(created.status).toBe(201);
    let body = await summaryFor(app, cookie);
    expect(body.goals.find((g) => g.id === created.body.id)).toMatchObject({
      completedWorkouts: 3,
      percentComplete: 100,
      status: 'completed',
    });
    expect((await write('delete', `/api/me/goals/${created.body.id}`)).status).toBe(204);
    body = await summaryFor(app, cookie);
    expect(body.goals.some((g) => g.id === created.body.id)).toBe(false);

    const renamed = await write('patch', '/api/me/account').send({ fullName: 'Renamed A' });
    expect(renamed.status).toBe(200);
    expect((await summaryFor(app, cookie)).account.fullName).toBe('Renamed A');
  });

  it('rejects an expired session', async () => {
    const cookie = await signIn(app, ACCOUNT_A.email);
    await db.pool.query(
      `UPDATE auth_sessions SET created_at = now() - interval '8 days',
         expires_at = now() - interval '1 day' WHERE user_id = $1`,
      [ids[ACCOUNT_A.email]],
    );
    const expired = await request(app).get('/api/me/summary').set('Cookie', cookie);
    expect(expired.status).toBe(401);
  });
});
