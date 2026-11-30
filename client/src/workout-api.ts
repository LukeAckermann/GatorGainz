import type { NewWorkoutRequest, ScoredWorkoutResponse } from '@gatorgainz/types';

export type WorkoutSubmission = NewWorkoutRequest & {
  submissionKey: string;
  exercises: NonNullable<NewWorkoutRequest['exercises']>;
};

export class WorkoutApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'WorkoutApiError';
  }
}

export async function saveWorkout(
  workout: WorkoutSubmission,
  signal: AbortSignal,
): Promise<ScoredWorkoutResponse> {
  const response = await fetch('/api/workouts', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-GatorGainz-Request': '1' },
    body: JSON.stringify(workout),
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new WorkoutApiError(
      response.status,
      typeof body?.error === 'string' ? body.error : 'Please try again.',
    );
  }
  return response.json();
}
