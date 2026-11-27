import request from 'supertest';
import type { Workout } from '@gatorgainz/types';
import { demoWorkouts } from '../src/data/demo';
import { initializeDatabase } from '../src/database/setup';
import { createTestDatabase, describePostgres, register, type App } from './helpers/postgres-app';

describePostgres('PostgreSQL public workout preview (SCRUM-81)', () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: App;
  let owner: Awaited<ReturnType<typeof register>>;
  let realWorkout: Workout;
  const demoWorkout = demoWorkouts[0];

  beforeAll(async () => {
    db = await createTestDatabase('gg_preview_test');
    app = db.startApi(db.pool);
  }, 30000);
  beforeEach(async () => {
    await db.reset();
    // Use the real seeds: demo profiles have NULL password_hash, unlike registered accounts.
    await initializeDatabase(db.pool, { seedDemo: true });
    await db.pool.query('DELETE FROM workouts WHERE id <> $1', [demoWorkout.id]);
    owner = await register(app, 'PreviewOwner');
    const fields = {
      name: 'SCRUM-81 account-only workout',
      category: 'strength',
      durationMinutes: 25,
      completedAt: '2026-10-21',
    };
    const saved = await request(app)
      .post('/api/workouts')
      .set('Cookie', owner.cookie)
      .set('X-GatorGainz-Request', '1')
      .send(fields);
    expect(saved.status).toBe(201);
    expect(saved.body.workout).toEqual({ ...fields, id: expect.any(String), userId: owner.id });
    realWorkout = saved.body.workout;
    expect(realWorkout.id).not.toBe(demoWorkout.id);
  });
  afterAll(() => db?.close());

  it('A: signed-out preview contains exactly the demo workout, excluding the saved account workout', async () => {
    const response = await request(app).get('/api/workouts');
    expect(response.status).toBe(200);
    const ids = (response.body as Workout[]).map((workout) => workout.id);
    expect(ids).toEqual([demoWorkout.id]);
    expect(ids).not.toContain(realWorkout.id);
    expect(response.body).toEqual([demoWorkout]);
  });

  it('B: the owner still retrieves the same saved account workout through /mine', async () => {
    const response = await request(app).get('/api/workouts/mine').set('Cookie', owner.cookie);
    expect(response.status).toBe(200);
    expect((response.body as Workout[]).map((workout) => workout.id)).toEqual([realWorkout.id]);
    expect(response.body).toEqual([realWorkout]);
  });

  it('C: signed-out preview is exactly [] when only the account workout remains', async () => {
    await db.pool.query('DELETE FROM workouts WHERE id = $1', [demoWorkout.id]);
    const mine = await request(app).get('/api/workouts/mine').set('Cookie', owner.cookie);
    expect(mine.status).toBe(200);
    expect((mine.body as Workout[]).map((workout) => workout.id)).toEqual([realWorkout.id]);
    expect(mine.body).toEqual([realWorkout]);

    const response = await request(app).get('/api/workouts');
    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });
});
