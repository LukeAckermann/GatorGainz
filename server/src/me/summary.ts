import type { AccountSummaryResponse, Goal, GoalProgress } from '@gatorgainz/types';

/** How many workouts the dashboard's "Recent activity" list shows. */
export const RECENT_WORKOUT_LIMIT = 5;

/** What a store returns for GET /api/me/summary; the route adds the account, level, and progress. */
export type AccountSummaryData = Pick<
  AccountSummaryResponse,
  'totals' | 'recentWorkouts' | 'weeklyActivity' | 'streaks'
> & {
  goals: Goal[];
};

const STATUS_ORDER: Record<GoalProgress['status'], number> = {
  active: 0,
  upcoming: 1,
  completed: 2,
  expired: 3,
};

/** Server UTC calendar date, YYYY-MM-DD. */
export function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Progress for one goal. `today` is the server's UTC date. A met target is "completed" even after
 * the target date; an unmet goal is "upcoming" before its start and "expired" after its end.
 */
export function goalProgress(goal: Goal, today: string): GoalProgress {
  const percentComplete = Math.min(
    100,
    Math.floor((goal.completedWorkouts / goal.targetWorkouts) * 100),
  );
  let status: GoalProgress['status'] = 'active';
  if (goal.completedWorkouts >= goal.targetWorkouts) status = 'completed';
  else if (today < goal.startDate) status = 'upcoming';
  else if (today > goal.targetDate) status = 'expired';
  return {
    id: goal.id,
    title: goal.title,
    targetWorkouts: goal.targetWorkouts,
    completedWorkouts: goal.completedWorkouts,
    percentComplete,
    startDate: goal.startDate,
    targetDate: goal.targetDate,
    status,
  };
}

/** Active goals first, then upcoming, completed, expired; ties by target date, then id. */
export function orderGoals(goals: GoalProgress[]): GoalProgress[] {
  return [...goals].sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.targetDate.localeCompare(b.targetDate) ||
      a.id.localeCompare(b.id),
  );
}

/** Monday through Sunday, using the same UTC calendar as saved workout dates. */
export function weekDates(now: Date): string[] {
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setUTCDate(date.getUTCDate() + index);
    return utcDate(date);
  });
}
