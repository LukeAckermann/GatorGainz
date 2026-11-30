import { Router } from 'express';
import { requireJson } from '../auth/routes';
import type { PersonalGoalStore } from '../types';
import { GOAL_DATE_RANGE_ERROR, parseGoalUpdate, parseNewGoal } from './goal-validation';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GOAL_NOT_FOUND = { error: 'Goal not found.' };

/** Mounted after /api/me's request verifier and session middleware. */
export function createGoalRouter(
  store: PersonalGoalStore,
  owner: (locals: Record<string, unknown>) => string,
) {
  const router = Router();
  router.param('goalId', (_request, response, next, goalId) => {
    if (!UUID.test(goalId)) {
      response.status(400).json({ error: 'goalId must be a UUID.' });
      return;
    }
    next();
  });

  router.post('/', requireJson, async (request, response) => {
    const parsed = parseNewGoal(request.body);
    if ('error' in parsed) {
      response.status(400).json({ error: parsed.error });
      return;
    }
    const goal = await store.create(owner(response.locals), parsed.fields);
    response.status(201).json(goal);
  });

  router.get('/', async (_request, response) => {
    response.json(await store.list(owner(response.locals)));
  });

  router.get('/:goalId', async (request, response) => {
    const goal = await store.get(owner(response.locals), request.params.goalId);
    if (!goal) {
      response.status(404).json(GOAL_NOT_FOUND);
      return;
    }
    response.json(goal);
  });

  router.patch<{ goalId: string }>('/:goalId', requireJson, async (request, response) => {
    const parsed = parseGoalUpdate(request.body);
    if ('error' in parsed) {
      response.status(400).json({ error: parsed.error });
      return;
    }
    const goal = await store.update(owner(response.locals), request.params.goalId, parsed.fields);
    if (goal === 'invalid-date-range') {
      response.status(400).json({ error: GOAL_DATE_RANGE_ERROR });
      return;
    }
    if (!goal) {
      response.status(404).json(GOAL_NOT_FOUND);
      return;
    }
    response.json(goal);
  });

  router.delete('/:goalId', async (request, response) => {
    if (!(await store.delete(owner(response.locals), request.params.goalId))) {
      response.status(404).json(GOAL_NOT_FOUND);
      return;
    }
    response.status(204).end();
  });

  return router;
}
