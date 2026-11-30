import { randomUUID } from 'node:crypto';
import type { CreateGoalRequest, Goal, Workout } from '@gatorgainz/types';
import request from 'supertest';
import { initializeDatabase } from '../src/database/setup';
import {
  createTestDatabase,
  describePostgres,
  login,
  logout,
  register,
  type App,
} from './helpers/postgres-app';

const collection = '/api/me/goals';
const fields: CreateGoalRequest = {
  title: 'November workout goal',
  targetWorkouts: 5,
  startDate: '2026-11-01',
  targetDate: '2026-11-07',
};
const writeHeaders = { 'X-GatorGainz-Request': '1' };
const goalUrl = (id: string) => `${collection}/${id}`;

function postGoal(app: App, cookie: string, body: object = fields) {
  return request(app).post(collection).set(writeHeaders).set('Cookie', cookie).send(body);
}

function patchGoal(app: App, cookie: string, id: string, body: object) {
  return request(app).patch(goalUrl(id)).set(writeHeaders).set('Cookie', cookie).send(body);
}

async function createGoal(
  app: App,
  cookie: string,
  body: CreateGoalRequest = fields,
): Promise<Goal> {
  const response = await postGoal(app, cookie, body).expect(201);
  expect(response.headers['cache-control']).toBe('no-store');
  return response.body;
}

const workout = { name: 'Goal progress workout', category: 'strength', durationMinutes: 25 };

async function saveWorkout(app: App, cookie: string, completedAt: string): Promise<Workout> {
  const response = await request(app)
    .post('/api/workouts')
    .set(writeHeaders)
    .set('Cookie', cookie)
    .send({ ...workout, completedAt })
    .expect(201);
  expect(response.body.workout).toMatchObject({ ...workout, completedAt });
  return response.body.workout;
}

describePostgres('PostgreSQL personal goal API (SCRUM-77)', () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: App;

  beforeAll(async () => {
    db = await createTestDatabase('gg_goals_test');
    app = db.startApi(db.pool);
  }, 30000);
  beforeEach(() => db.reset());
  afterAll(() => db?.close());

  async function workoutIds() {
    const { rows } = await db.pool.query<{ id: string }>('SELECT id FROM workouts ORDER BY id');
    return rows.map(({ id }) => id);
  }

  async function storedGoals() {
    const { rows } = await db.pool.query('SELECT * FROM goals ORDER BY id');
    return rows;
  }

  it('supports all five operations, persists values across fresh pools, and preserves workout IDs on delete', async () => {
    const a = await register(app, 'Alpha');
    const savedWorkout = await saveWorkout(app, a.cookie, '2026-11-01');
    const goal = await createGoal(app, a.cookie, { ...fields, title: `  ${fields.title}  ` });
    expect(goal).toEqual({
      id: expect.any(String),
      userId: a.id,
      ...fields,
      completedWorkouts: 1,
    });
    await request(app).get(collection).set('Cookie', a.cookie).expect(200, [goal]);

    const restarted = db.startApi();
    const session = await login(restarted, a.email);
    await request(restarted).get(goalUrl(goal.id)).set('Cookie', session).expect(200, goal);
    const updated = await patchGoal(restarted, session, goal.id, {
      title: '  New title  ',
      targetWorkouts: 2_147_483_647,
    }).expect(200);
    const expected = { ...goal, title: 'New title', targetWorkouts: 2_147_483_647 };
    expect(updated.body).toEqual(expected);

    const afterUpdate = db.startApi();
    await request(afterUpdate).get(goalUrl(goal.id)).set('Cookie', session).expect(200, expected);
    const beforeDelete = await workoutIds();
    expect(beforeDelete).toEqual([savedWorkout.id]);
    const deleted = await request(afterUpdate)
      .delete(goalUrl(goal.id))
      .set(writeHeaders)
      .set('Cookie', session)
      .expect(204);
    expect(deleted.text).toBe('');

    const afterDelete = db.startApi();
    await request(afterDelete).get(goalUrl(goal.id)).set('Cookie', session).expect(404);
    await request(afterDelete).get(collection).set('Cookie', session).expect(200, []);
    expect(await workoutIds()).toEqual(beforeDelete);
    await request(afterDelete)
      .get('/api/workouts/mine')
      .set('Cookie', session)
      .expect(200, [savedWorkout]);
  });

  it('scopes goal lists and all ID operations to the session owner, and keeps personal goals out of the demo preview', async () => {
    await initializeDatabase(db.pool, { seedDemo: true });
    const preview = await request(app).get('/api/goals').expect(200);
    expect(preview.body).toHaveLength(4);
    const a = await register(app, 'Alpha');
    const b = await register(app, 'Bravo');
    const aGoal = await createGoal(app, a.cookie);
    await request(app).get(collection).set('Cookie', b.cookie).expect(200, []);
    const bGoal = await createGoal(app, b.cookie, { ...fields, title: 'Bravo goal' });
    await request(app).get(collection).set('Cookie', a.cookie).expect(200, [aGoal]);
    await request(app).get(collection).set('Cookie', b.cookie).expect(200, [bGoal]);

    const before = await storedGoals();
    for (const id of [aGoal.id, randomUUID()]) {
      const notFound = { error: 'Goal not found.' };
      await request(app).get(goalUrl(id)).set('Cookie', b.cookie).expect(404, notFound);
      await patchGoal(app, b.cookie, id, { title: 'Wrong owner' }).expect(404, notFound);
      await request(app)
        .delete(goalUrl(id))
        .set(writeHeaders)
        .set('Cookie', b.cookie)
        .expect(404, notFound);
    }
    expect(await storedGoals()).toEqual(before);
    await request(app).get('/api/goals').expect(200, preview.body);
  });

  it('requires valid sessions for all operations and verifies the write header and origin', async () => {
    const a = await register(app, 'Alpha');
    const goal = await createGoal(app, a.cookie);
    const before = await storedGoals();
    for (const method of ['post', 'patch', 'delete'] as const) {
      const url = method === 'post' ? collection : goalUrl(goal.id);
      await request(app)[method](url).set('Cookie', a.cookie).send(fields).expect(403);
      await request(app)
        [method](url)
        .set(writeHeaders)
        .set('Cookie', a.cookie)
        .set('Origin', 'https://foreign.example.test')
        .send(fields)
        .expect(403);
    }
    await logout(app, a.cookie);
    for (const cookie of ['', 'gatorgainz_session=invalid', a.cookie]) {
      const signedOut = { error: 'Please sign in to continue.' };
      await request(app).get(collection).set('Cookie', cookie).expect(401, signedOut);
      await request(app).get(goalUrl(goal.id)).set('Cookie', cookie).expect(401, signedOut);
      await postGoal(app, cookie).expect(401, signedOut);
      await patchGoal(app, cookie, goal.id, { title: 'Signed out' }).expect(401, signedOut);
      await request(app)
        .delete(goalUrl(goal.id))
        .set(writeHeaders)
        .set('Cookie', cookie)
        .expect(401, signedOut);
    }
    expect(await storedGoals()).toEqual(before);
  });

  it('rejects invalid JSON fields, partial date ranges, and IDs without persisting any change', async () => {
    const a = await register(app, 'Alpha');
    const goal = await createGoal(app, a.cookie);
    const before = await storedGoals();
    const invalidFields = [
      { title: '   ' },
      { title: 'a'.repeat(161) },
      { title: 123 },
      { title: 'null\0byte' },
      { targetWorkouts: 0 },
      { targetWorkouts: -1 },
      { targetWorkouts: 1.5 },
      { targetWorkouts: '5' },
      { targetWorkouts: 2_147_483_648 },
      { startDate: null },
      { startDate: '2026-11-31' },
      { targetDate: '2026-02-29' },
      { targetDate: '11/07/2026' },
      { startDate: '0000-11-01' },
      { extra: true },
      { id: goal.id },
      { userId: a.id },
      { completedWorkouts: 10 },
      { startDate: '2026-11-08' },
      { targetDate: '2026-10-31' },
    ];
    for (const input of invalidFields) {
      const invalidCreate = await postGoal(app, a.cookie, { ...fields, ...input }).expect(400);
      expect(invalidCreate.body).toEqual({ error: expect.any(String) });
      // Sending a valid title alongside an invalid change must not partially update the row.
      const invalidPatch = await patchGoal(app, a.cookie, goal.id, {
        title: 'Would replace the original title',
        ...input,
      }).expect(400);
      expect(invalidPatch.body).toEqual({ error: expect.any(String) });
      expect(await storedGoals()).toEqual(before);
    }
    for (const input of [{}, []]) {
      await postGoal(app, a.cookie, input).expect(400);
      await patchGoal(app, a.cookie, goal.id, input).expect(400);
    }
    await postGoal(app, a.cookie, { title: 'Missing required fields' }).expect(400);
    await request(app)
      .patch(goalUrl(goal.id))
      .set(writeHeaders)
      .set('Cookie', a.cookie)
      .type('text')
      .send('title=Not JSON')
      .expect(415);
    const badId = { error: 'goalId must be a UUID.' };
    await request(app).get(goalUrl('invalid')).set('Cookie', a.cookie).expect(400, badId);
    await patchGoal(app, a.cookie, 'invalid', { title: 'New title' }).expect(400, badId);
    await request(app)
      .delete(goalUrl('invalid'))
      .set(writeHeaders)
      .set('Cookie', a.cookie)
      .expect(400, badId);
    expect(await storedGoals()).toEqual(before);
    await request(app).get(goalUrl(goal.id)).set('Cookie', a.cookie).expect(200, goal);
  }, 15000);

  it('counts inclusive owner progress from saved workouts and refreshes it after date changes, edits, and deletion', async () => {
    const a = await register(app, 'Alpha');
    const b = await register(app, 'Bravo');
    const dates = [
      '2026-10-31',
      '2026-11-01',
      '2026-11-04',
      '2026-11-04',
      '2026-11-07',
      '2026-11-08',
    ];
    const saved = await Promise.all(dates.map((date) => saveWorkout(app, a.cookie, date)));
    await saveWorkout(app, b.cookie, '2026-11-04');
    expect(new Set(saved.map(({ id }) => id)).size).toBe(6);
    const goal = await createGoal(app, a.cookie);
    expect(goal.completedWorkouts).toBe(4);
    const narrow = await patchGoal(app, a.cookie, goal.id, {
      startDate: '2026-11-04',
      targetDate: '2026-11-04',
    }).expect(200);
    expect(narrow.body).toEqual({
      ...goal,
      startDate: '2026-11-04',
      targetDate: '2026-11-04',
      completedWorkouts: 2,
    });

    const overlap = await createGoal(app, a.cookie, { ...fields, title: 'Overlapping goal' });
    expect(overlap.completedWorkouts).toBe(4);
    const progress = async (id: string) => {
      const result = await request(app).get(goalUrl(id)).set('Cookie', a.cookie).expect(200);
      return result.body.completedWorkouts;
    };
    await request(app)
      .put(`/api/me/workouts/${saved[2].id}`)
      .set(writeHeaders)
      .set('Cookie', a.cookie)
      .send({ ...workout, completedAt: '2026-11-08' })
      .expect(200);
    expect(await progress(goal.id)).toBe(1);
    expect(await progress(overlap.id)).toBe(3);
    await request(app)
      .delete(`/api/me/workouts/${saved[3].id}`)
      .set(writeHeaders)
      .set('Cookie', a.cookie)
      .expect(204);
    expect(await progress(goal.id)).toBe(0);
    expect(await progress(overlap.id)).toBe(2);
    await request(app)
      .get(collection)
      .set('Cookie', a.cookie)
      .expect(200, [
        { ...narrow.body, completedWorkouts: 0 },
        { ...overlap, completedWorkouts: 2 },
      ]);
  });

  it('serializes competing partial date updates so the invalid merged range is rejected', async () => {
    const a = await register(app, 'Alpha');
    const goal = await createGoal(app, a.cookie);
    const changes = [{ startDate: '2026-11-06' }, { targetDate: '2026-11-03' }];
    const results = await Promise.all(
      changes.map((change) => patchGoal(app, a.cookie, goal.id, change)),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 400]);
    const winner = results.findIndex(({ status }) => status === 200);
    const expected = { ...goal, ...changes[winner] };
    expect(results[winner].body).toEqual(expected);
    expect(results[1 - winner].body).toEqual({
      error: 'startDate must be on or before targetDate.',
    });
    await request(app).get(goalUrl(goal.id)).set('Cookie', a.cookie).expect(200, expected);
  });
});
