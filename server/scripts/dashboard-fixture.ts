import type { Pool } from 'pg';
import type { AccountSummaryResponse, NewWorkoutRequest } from '@gatorgainz/types';
import { hashPassword } from '../src/auth/passwords';
import { createPostgresStore } from '../src/data/postgres-store';
import { buildSubmission } from '../src/scoring/service';

/**
 * Known accounts for dashboard/profile verification. The expected values below were calculated by
 * hand from the approved v1 scoring examples (docs/workout-scoring.md), not by running the code.
 * Goal statuses assume the server's UTC date is FIXTURE_TODAY.
 */
export const FIXTURE_TODAY = '2026-11-28';
export const FIXTURE_PASSWORD = 'gatorgainz-fixture-password';

type FixtureWorkout = Omit<NewWorkoutRequest, 'submissionKey'>;

const bench = [{ name: 'Barbell bench press', sets: 4, reps: 8 }]; // 96 pts
const run = [{ name: 'Outdoor run', minutes: 20, metricValue: 3 }]; // 22 pts
const legsAndRun = [
  { name: 'Back squat', sets: 3, reps: 10 },
  { name: 'Outdoor run', minutes: 40, metricValue: 6 },
]; // 105 + 55 = 160 pts

export const ACCOUNT_A = {
  fullName: 'Fixture Account A',
  email: 'account-a@gatorgainz.test',
  workouts: [
    {
      name: 'Old run',
      category: 'cardio',
      durationMinutes: 30,
      completedAt: '2026-10-15',
      exercises: run,
    },
    {
      name: 'Legs and run',
      category: 'strength',
      durationMinutes: 70,
      completedAt: '2026-11-02',
      exercises: legsAndRun,
    },
    {
      name: 'Bench again',
      category: 'strength',
      durationMinutes: 50,
      completedAt: '2026-11-20',
      exercises: bench,
    },
    {
      name: 'Bench day',
      category: 'strength',
      durationMinutes: 45,
      completedAt: '2026-11-24',
      exercises: bench,
    },
    {
      name: 'Morning run',
      category: 'cardio',
      durationMinutes: 25,
      completedAt: '2026-11-25',
      exercises: run,
    },
    { name: 'Stretch', category: 'mobility', durationMinutes: 20, completedAt: '2026-11-26' },
  ] satisfies FixtureWorkout[],
  goals: [
    {
      title: 'Four this week',
      targetWorkouts: 4,
      startDate: '2026-11-23',
      targetDate: '2026-11-29',
    },
    {
      title: 'November base',
      targetWorkouts: 5,
      startDate: '2026-11-01',
      targetDate: '2026-11-30',
    },
    {
      title: 'October restart',
      targetWorkouts: 3,
      startDate: '2026-10-01',
      targetDate: '2026-10-31',
    },
    {
      title: 'December push',
      targetWorkouts: 8,
      startDate: '2026-12-01',
      targetDate: '2026-12-31',
    },
  ],
};

/** Expected GET /api/me/summary for account A on FIXTURE_TODAY (ids and timestamps omitted). */
export const ACCOUNT_A_EXPECTED = {
  totals: { workouts: 6, activeMinutes: 240, points: 396, scoredWorkouts: 5 },
  // Level 2 starts at 100 XP; level 3 needs ceil(100 × 2^1.5) = 283 more. 396 − 100 = 296 ≥ 283,
  // so level 3 with 13 XP in, and ceil(100 × 3^1.5) = 520 required for level 4.
  progression: { level: 3, xpIntoLevel: 13, xpRequiredForNextLevel: 520 },
  recentWorkouts: [
    ['Stretch', '2026-11-26', 20, null],
    ['Morning run', '2026-11-25', 25, 22],
    ['Bench day', '2026-11-24', 45, 96],
    ['Bench again', '2026-11-20', 50, 96],
    ['Legs and run', '2026-11-02', 70, 160],
  ] as const,
  goals: [
    ['Four this week', 3, 4, 75, 'active'],
    ['December push', 0, 8, 0, 'upcoming'],
    ['November base', 5, 5, 100, 'completed'],
    ['October restart', 1, 3, 33, 'expired'],
  ] as const,
} satisfies {
  totals: AccountSummaryResponse['totals'];
  progression: AccountSummaryResponse['progression'];
  recentWorkouts: readonly (readonly [string, string, number, number | null])[];
  goals: readonly (readonly [string, number, number, number, string])[];
};

/** Account B has data of its own so account-switch tests can detect leaks in either direction. */
export const ACCOUNT_B = {
  fullName: 'Fixture Account B',
  email: 'account-b@gatorgainz.test',
  workouts: [
    {
      name: 'B only workout',
      category: 'cardio',
      durationMinutes: 15,
      completedAt: '2026-11-27',
      exercises: run,
    },
  ] satisfies FixtureWorkout[],
  goals: [
    { title: 'B only goal', targetWorkouts: 2, startDate: '2026-11-23', targetDate: '2026-11-29' },
  ],
};

/** A registered account with nothing logged, for the empty state. */
export const ACCOUNT_NEW = {
  fullName: 'Fixture New Account',
  email: 'account-new@gatorgainz.test',
  workouts: [] as FixtureWorkout[],
  goals: [] as typeof ACCOUNT_A.goals,
};

type FixtureAccount = typeof ACCOUNT_A | typeof ACCOUNT_B | typeof ACCOUNT_NEW;

/**
 * (Re)creates the fixture accounts. Only rows with these exact @gatorgainz.test emails are deleted.
 * Returns user ids by email.
 */
export async function seedDashboardFixtures(pool: Pool) {
  const store = createPostgresStore(pool);
  const passwordHash = await hashPassword(FIXTURE_PASSWORD);
  const ids: Record<string, string> = {};
  const accounts: FixtureAccount[] = [ACCOUNT_A, ACCOUNT_B, ACCOUNT_NEW];
  await pool.query('DELETE FROM users WHERE email = ANY($1::text[])', [
    accounts.map((account) => account.email),
  ]);
  for (const account of accounts) {
    const { rows } = await pool.query<{ id: string }>(
      'INSERT INTO users (display_name, email, password_hash) VALUES ($1, $2, $3) RETURNING id',
      [account.fullName, account.email, passwordHash],
    );
    const userId = rows[0].id;
    ids[account.email] = userId;
    for (const [index, workout] of account.workouts.entries()) {
      const body =
        'exercises' in workout
          ? { ...workout, submissionKey: `fixture-${userId.slice(0, 8)}-${index}` }
          : workout;
      // Dates are in the past relative to FIXTURE_TODAY; validate against that day.
      const built = buildSubmission(body, undefined, new Date(`${FIXTURE_TODAY}T12:00:00Z`));
      if ('error' in built) throw new Error(`Fixture workout "${workout.name}": ${built.error}`);
      await store.submitWorkout(userId, built.submission);
    }
    // Created through the SCRUM-77 goal store, the same path as POST /api/me/goals.
    for (const goal of account.goals) await store.personalGoals!.create(userId, goal);
  }
  return ids;
}
