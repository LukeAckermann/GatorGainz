import type { CreateGoalRequest, Goal, UpdateGoalRequest } from '@gatorgainz/types';

export class GoalApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GoalApiError';
  }
}

async function goalRequest(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  signal: AbortSignal,
  goalId?: string,
  body?: UpdateGoalRequest,
): Promise<Response> {
  const path = goalId ? `/api/me/goals/${encodeURIComponent(goalId)}` : '/api/me/goals';
  const headers = new Headers();
  if (method !== 'GET') headers.set('X-GatorGainz-Request', '1');
  if (body) headers.set('Content-Type', 'application/json');

  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
    signal,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new GoalApiError(
      response.status,
      typeof error?.error === 'string' ? error.error : 'Please try again.',
    );
  }
  return response;
}

export async function listGoals(signal: AbortSignal): Promise<Goal[]> {
  return (await goalRequest('GET', signal)).json();
}

export async function saveGoal(
  fields: CreateGoalRequest,
  signal: AbortSignal,
  goalId?: string,
): Promise<Goal> {
  return (await goalRequest(goalId ? 'PATCH' : 'POST', signal, goalId, fields)).json();
}

export async function deleteGoal(goalId: string, signal: AbortSignal): Promise<void> {
  await goalRequest('DELETE', signal, goalId);
}
