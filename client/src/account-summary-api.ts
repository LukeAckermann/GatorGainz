import type {
  AccountSummaryResponse,
  AuthUser,
  GoalProgress,
  WorkoutHistoryItem,
} from '@gatorgainz/types';

/** Failure from GET /api/me/summary. `status` 0 means no usable response. */
export class SummaryApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'SummaryApiError';
  }
}

// ---- Runtime checks: a malformed response must never render as numbers or names. ----

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;
const isText = (value: unknown): value is string => typeof value === 'string';

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid summary response');
}

function readUser(value: unknown): AuthUser {
  check(isObject(value) && isText(value.id) && isText(value.fullName));
  check(isText(value.email) && isText(value.joinedAt));
  return { id: value.id, fullName: value.fullName, email: value.email, joinedAt: value.joinedAt };
}

function readWorkout(value: unknown): WorkoutHistoryItem {
  check(isObject(value) && isText(value.id) && isText(value.name) && isText(value.completedAt));
  check(isCount(value.durationMinutes) && (value.points === null || isCount(value.points)));
  check(['strength', 'cardio', 'mobility'].includes(value.category as string));
  return value as unknown as WorkoutHistoryItem;
}

function readGoal(value: unknown): GoalProgress {
  check(isObject(value) && isText(value.id) && isText(value.title));
  check(isText(value.startDate) && isText(value.targetDate));
  check(isCount(value.targetWorkouts) && value.targetWorkouts > 0);
  check(isCount(value.completedWorkouts) && isCount(value.percentComplete));
  check(['upcoming', 'active', 'completed', 'expired'].includes(value.status as string));
  return value as unknown as GoalProgress;
}

export function readSummary(data: unknown): AccountSummaryResponse {
  check(isObject(data) && isObject(data.totals) && isObject(data.progression));
  check(
    Array.isArray(data.recentWorkouts) && Array.isArray(data.goals) && isText(data.generatedAt),
  );
  const { totals, progression } = data;
  check(isCount(totals.workouts) && isCount(totals.activeMinutes));
  check(isCount(totals.points) && isCount(totals.scoredWorkouts));
  check(isCount(progression.level) && progression.level >= 1 && isCount(progression.xpIntoLevel));
  check(isCount(progression.xpRequiredForNextLevel) && progression.xpRequiredForNextLevel > 0);
  return {
    weeklyActivity: readWeeklyActivity(data.weeklyActivity),
    streaks: readStreaks(data.streaks),
    account: readUser(data.account),
    totals: {
      workouts: totals.workouts,
      activeMinutes: totals.activeMinutes,
      points: totals.points,
      scoredWorkouts: totals.scoredWorkouts,
    },
    progression: {
      level: progression.level,
      xpIntoLevel: progression.xpIntoLevel,
      xpRequiredForNextLevel: progression.xpRequiredForNextLevel,
    },
    recentWorkouts: data.recentWorkouts.map(readWorkout),
    goals: data.goals.map(readGoal),
    generatedAt: data.generatedAt,
  };
}

function readStreaks(value: unknown): AccountSummaryResponse['streaks'] {
  if (value === undefined) return undefined;
  check(isObject(value) && isCount(value.current) && isCount(value.longest));
  check(value.current <= value.longest);
  return { current: value.current, longest: value.longest };
}

/** GET /api/me/summary: the signed-in account's dashboard and profile values. */
export async function getAccountSummary(signal: AbortSignal): Promise<AccountSummaryResponse> {
  let response: Response;
  try {
    response = await fetch('/api/me/summary', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new SummaryApiError(0, 'Unable to reach GatorGainz. Check your connection.');
  }
  if (response.status === 401) throw new SummaryApiError(401, 'Your session has ended.');
  if (!response.ok) {
    throw new SummaryApiError(
      response.status,
      response.status === 503
        ? 'Your account data is unavailable right now.'
        : 'We could not load your account data.',
    );
  }
  try {
    return readSummary(await response.json());
  } catch {
    throw new SummaryApiError(0, 'We received an unexpected response. Please try again.');
  }
}

function readWeeklyActivity(value: unknown): AccountSummaryResponse['weeklyActivity'] {
  if (value === undefined) return undefined;
  check(Array.isArray(value) && value.length === 7);
  return value.map((day, index) => {
    check(isObject(day) && isText(day.date) && /^\d{4}-\d{2}-\d{2}$/.test(day.date));
    check(isCount(day.workouts) && isCount(day.activeMinutes));
    const date = new Date(day.date + 'T00:00:00Z');
    check(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day.date);
    check(date.getUTCDay() === (index + 1) % 7);
    if (index > 0) check(date.getTime() - new Date(value[index - 1].date + 'T00:00:00Z').getTime() === 86400000);
    return { date: day.date, workouts: day.workouts, activeMinutes: day.activeMinutes };
  });
}
