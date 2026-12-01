/**
 * SCRUM-80: persistence integrity for scored workouts. Complements scoring-postgres.test.ts
 * (sequential/concurrent retries of one key, award-insert rollback, fixture totals, edits).
 * Expected points are literals from the approved examples and hand-worked values.
 */
import request from 'supertest';
import { createTestDatabase, describePostgres, register, type App } from './helpers/postgres-app';

const fields = {
  name: 'Session',
  category: 'strength',
  durationMinutes: 50,
  completedAt: '2026-10-20', // fixed past date: results never depend on the day the tests run
};
const bench = [{ name: 'Barbell bench press', sets: 4, reps: 8 }]; // 96

/** Literal expected awards (approved examples and SCRUM-80 rounding regressions). */
const fixtures = [
  { exercises: bench, points: 96 },
  { exercises: [{ name: 'Outdoor run', minutes: 20, metricValue: 3 }], points: 22 },
  {
    exercises: [
      { name: 'Back squat', sets: 3, reps: 10 },
      { name: 'Outdoor run', minutes: 40, metricValue: 6 },
    ],
    points: 160,
  },
  { exercises: [{ name: 'Outdoor run', minutes: 3, metricValue: 11 }], points: 6 }, // 5.5
  { exercises: [{ name: 'Elliptical', minutes: 9, metricValue: 11 }], points: 11 }, // 10.5
  { exercises: [{ name: 'Swimming laps', minutes: 9, metricValue: 164 }], points: 32 }, // 31.5
  { exercises: [{ name: 'Wrist curls', sets: 1, reps: 1 }], points: 1 }, // 1.25
  { exercises: [{ name: 'Brisk walk', minutes: 1, metricValue: 1 }], points: 0 }, // 0.48
];
const FIXTURE_TOTAL = 96 + 22 + 160 + 6 + 11 + 32 + 1 + 0; // 328

function submit(app: App, cookie: string, body: Record<string, unknown>) {
  return request(app)
    .post('/api/workouts')
    .set('Cookie', cookie)
    .set('X-GatorGainz-Request', '1')
    .send({ ...fields, ...body });
}

describePostgres('PostgreSQL scoring integrity (SCRUM-80)', () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: App;

  beforeAll(async () => {
    db = await createTestDatabase('gg_scoring_test');
    app = db.startApi(db.pool);
  }, 30000);
  beforeEach(() => db.reset());
  afterAll(() => db?.close());

  const total = async (cookie: string) =>
    (await request(app).get('/api/me/points').set('Cookie', cookie)).body.total as number;
  const tableCounts = async () =>
    (
      await db.pool.query<{ workouts: number; exercises: number; awards: number }>(
        `SELECT (SELECT COUNT(*)::int FROM workouts) AS workouts,
                (SELECT COUNT(*)::int FROM workout_exercises) AS exercises,
                (SELECT COUNT(*)::int FROM workout_awards) AS awards`,
      )
    ).rows[0];

  /** Installs a trigger that fails one statement type, runs `work`, and always removes it. */
  async function failing(table: string, when: string, work: () => Promise<void>) {
    await db.pool.query(`
      CREATE FUNCTION scrum80_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'simulated failure'; END $$;
      CREATE TRIGGER scrum80_fail BEFORE ${when} ON ${table}
        FOR EACH ROW EXECUTE FUNCTION scrum80_fail();
    `);
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await work();
    } finally {
      quiet.mockRestore();
      await db.pool.query(`DROP TRIGGER scrum80_fail ON ${table}; DROP FUNCTION scrum80_fail();`);
    }
  }

  it('stores each fixture award exactly, including the exact-half rounding cases', async () => {
    const a = await register(app, 'Alpha');
    for (const [i, fixture] of fixtures.entries()) {
      const response = await submit(app, a.cookie, {
        submissionKey: `stored-key-${i}`,
        exercises: fixture.exercises,
      });
      expect(response.status).toBe(201);
      expect(response.body.award).toMatchObject({ points: fixture.points, scoringVersion: 'v1' });
    }
    const { rows } = await db.pool.query<{ points: number }>(
      `SELECT a.points FROM workout_awards a JOIN workouts w ON w.id = a.workout_id
       ORDER BY w.submission_key`,
    );
    expect(rows.map((r) => r.points)).toEqual(fixtures.map((f) => f.points));
    expect(await total(a.cookie)).toBe(FIXTURE_TOTAL);
  });

  it('processes different submissions concurrently without losing or duplicating awards', async () => {
    const a = await register(app, 'Alpha');
    // Every fixture twice, all at once, each with its own key: 16 distinct workouts.
    const responses = await Promise.all(
      [...fixtures, ...fixtures].map((fixture, i) =>
        submit(app, a.cookie, { submissionKey: `parallel-key-${i}`, exercises: fixture.exercises }),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(16).fill(201));
    expect(await tableCounts()).toEqual({ workouts: 16, exercises: 18, awards: 16 });
    expect(await total(a.cookie)).toBe(2 * FIXTURE_TOTAL);
  });

  it('runs concurrent retries for several keys at once: one award per key', async () => {
    const a = await register(app, 'Alpha');
    const attempts = fixtures
      .slice(0, 4)
      .flatMap((fixture, i) =>
        Array.from({ length: 5 }, () =>
          submit(app, a.cookie, { submissionKey: `mixed-key-${i}`, exercises: fixture.exercises }),
        ),
      );
    const statuses = (await Promise.all(attempts)).map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(4);
    expect(statuses.filter((s) => s === 200)).toHaveLength(16);
    expect((await tableCounts()).awards).toBe(4);
    expect(await total(a.cookie)).toBe(96 + 22 + 160 + 6);
  });

  it('rejects a reused key with different data and leaves the total unchanged', async () => {
    const a = await register(app, 'Alpha');
    await submit(app, a.cookie, { submissionKey: 'conflict-key', exercises: bench }).expect(201);
    const conflict = await submit(app, a.cookie, {
      submissionKey: 'conflict-key',
      exercises: [{ name: 'Barbell bench press', sets: 5, reps: 8 }],
    });
    expect(conflict.status).toBe(409);
    expect(await tableCounts()).toEqual({ workouts: 1, exercises: 1, awards: 1 });
    expect(await total(a.cookie)).toBe(96);
  });

  it('scopes submission keys per account: the same key awards each account once', async () => {
    const a = await register(app, 'Alpha');
    const b = await register(app, 'Bravo');
    const [first, second] = await Promise.all([
      submit(app, a.cookie, { submissionKey: 'shared-key-01', exercises: bench }),
      submit(app, b.cookie, { submissionKey: 'shared-key-01', exercises: bench }),
    ]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(await total(a.cookie)).toBe(96);
    expect(await total(b.cookie)).toBe(96);
  });

  it('rolls back the whole submission when an exercise row fails', async () => {
    const a = await register(app, 'Alpha');
    await failing('workout_exercises', 'INSERT', async () => {
      const response = await submit(app, a.cookie, {
        submissionKey: 'exercise-fail-01',
        exercises: fixtures[2].exercises,
      });
      expect(response.status).toBe(500);
    });
    expect(await tableCounts()).toEqual({ workouts: 0, exercises: 0, awards: 0 });
    expect(await total(a.cookie)).toBe(0);
    const retry = await submit(app, a.cookie, {
      submissionKey: 'exercise-fail-01',
      exercises: fixtures[2].exercises,
    });
    expect(retry.status).toBe(201);
    expect(await total(a.cookie)).toBe(160);
  });

  it('rolls back an edit when re-scoring fails, keeping the original exercises and award', async () => {
    const a = await register(app, 'Alpha');
    const saved = await submit(app, a.cookie, { submissionKey: 'edit-fail-01', exercises: bench });
    const id = saved.body.workout.id as string;
    const edit = () =>
      request(app)
        .put(`/api/me/workouts/${id}`)
        .set('Cookie', a.cookie)
        .set('X-GatorGainz-Request', '1')
        .send({ ...fields, durationMinutes: 70, exercises: fixtures[2].exercises });
    await failing('workout_awards', 'UPDATE', async () => {
      expect((await edit()).status).toBe(500);
    });
    const { rows } = await db.pool.query<{ duration: number; sets: number; points: number }>(
      `SELECT w.duration_minutes AS duration, e.sets, a.points
       FROM workouts w JOIN workout_exercises e ON e.workout_id = w.id
       JOIN workout_awards a ON a.workout_id = w.id WHERE w.id = $1`,
      [id],
    );
    expect(rows).toEqual([{ duration: 50, sets: 4, points: 96 }]);
    expect(await total(a.cookie)).toBe(96);
    expect((await edit()).status).toBe(200);
    expect(await total(a.cookie)).toBe(160);
  });

  it('reads totals only from stored awards: identical across repeated reads', async () => {
    const a = await register(app, 'Alpha');
    for (const [i, fixture] of fixtures.entries()) {
      await submit(app, a.cookie, { submissionKey: `read-key-${i}`, exercises: fixture.exercises });
    }
    await submit(app, a.cookie, {}); // an unscored workout adds nothing
    const totals = await Promise.all(Array.from({ length: 10 }, () => total(a.cookie)));
    expect(new Set(totals)).toEqual(new Set([FIXTURE_TOTAL]));
    const points = await request(app).get('/api/me/points').set('Cookie', a.cookie);
    expect(points.body.awardedWorkouts).toBe(fixtures.length);
    expect(
      points.body.breakdown.reduce(
        (sum: number, award: { points: number }) => sum + award.points,
        0,
      ),
    ).toBe(FIXTURE_TOTAL);
  });
});
