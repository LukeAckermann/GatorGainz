import { Router } from 'express';
import type {
  AccountSummaryResponse,
  AuthUser,
  PointsResponse,
  ScoredWorkoutResponse,
  WorkoutHistoryResponse,
} from '@gatorgainz/types';
import { createRequestVerifier, requireJson, type AuthOptions } from '../auth/routes';
import { createRequireUser } from '../auth/require-user';
import { createMeCommunityRouter } from '../community/routes';
import type { CommunityStore } from '../community/store';
import { getLevelProgress } from '../scoring/leveling';
import { buildUpdate } from '../scoring/service';
import type { FitnessStore } from '../types';
import { createAccountRouter } from './account-routes';
import { createGoalRouter } from './goal-routes';
import { encodeCursor, parseHistoryQuery } from './history-query';
import { goalProgress, orderGoals, utcDate } from './summary';

export interface MeRouteOptions extends AuthOptions {
  /** Clock for date-relative values such as goal status. Defaults to the system clock. */
  now?: () => Date;
  communityStore?: CommunityStore;
}

/**
 * Private, session-owned routes under /api/me. None of them accept a user ID: the owner is
 * always the signed-in account. Separate from the public preview routes (/api/workouts, etc.).
 */
export function createMeRouter(store: FitnessStore, options: MeRouteOptions = {}) {
  const router = Router();
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.use(createRequestVerifier(options.authOrigin));

  if (!options.authStore) {
    // Without PostgreSQL there are no accounts. Never answer with demo history.
    router.use((_request, response) => {
      response
        .status(503)
        .json({ error: 'Account data is unavailable. Configure PostgreSQL first.' });
    });
    return router;
  }
  router.use(createRequireUser(options.authStore));
  router.use('/account', createAccountRouter(options.authStore.account, options));
  if (options.communityStore) router.use(createMeCommunityRouter(options.communityStore));
  const owner = (locals: Record<string, unknown>) => (locals.user as AuthUser).id;

  if (store.personalGoals) {
    router.use('/goals', createGoalRouter(store.personalGoals, owner));
  }

  router.get('/workouts', async (request, response) => {
    const parsed = parseHistoryQuery(request.query as Record<string, unknown>);
    if ('error' in parsed) {
      response.status(400).json({ error: parsed.error });
      return;
    }
    const { query } = parsed;
    const page = await store.getWorkoutHistory(owner(response.locals), query);
    const last = page.items.at(-1);
    response.json({
      items: page.items,
      pagination: {
        limit: query.limit,
        hasMore: page.hasMore,
        nextCursor: page.hasMore && last ? encodeCursor(last, query) : null,
      },
    } satisfies WorkoutHistoryResponse);
  });

  router.put('/workouts/:id', requireJson, async (request, response) => {
    const parsed = buildUpdate(request.body);
    if ('error' in parsed) {
      response.status(400).json({ error: parsed.error });
      return;
    }
    const saved = await store.updateUserWorkout(
      owner(response.locals),
      String(request.params.id),
      parsed.fields,
      parsed.exercises,
      parsed.rescore,
    );
    if (!saved) {
      // Same answer for "missing" and "someone else's", so IDs cannot be probed.
      response.status(404).json({ error: 'Workout not found.' });
      return;
    }
    response.json(saved satisfies ScoredWorkoutResponse);
  });

  router.delete('/workouts/:id', async (request, response) => {
    const deleted = await store.deleteUserWorkout(
      owner(response.locals),
      String(request.params.id),
    );
    if (!deleted) {
      response.status(404).json({ error: 'Workout not found.' });
      return;
    }
    response.status(204).end();
  });

  router.get('/summary', async (_request, response) => {
    const user = response.locals.user as AuthUser;
    const now = (options.now ?? (() => new Date()))();
    const data = await store.getAccountSummary(user.id, now);
    const today = utcDate(now);
    response.json({
      account: user,
      weeklyActivity: data.weeklyActivity,
      streaks: data.streaks,
      totals: data.totals,
      progression: getLevelProgress(data.totals.points),
      recentWorkouts: data.recentWorkouts,
      goals: orderGoals(data.goals.map((goal) => goalProgress(goal, today))),
      generatedAt: now.toISOString(),
    } satisfies AccountSummaryResponse);
  });

  router.get('/points', async (_request, response) => {
    const points = await store.getUserPoints(owner(response.locals));
    response.json({
      ...points,
      progression: getLevelProgress(points.total),
    } satisfies PointsResponse);
  });

  return router;
}
