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

export const WORKOUT_SAVE_TIMEOUT_MS = 20_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** Only acknowledge a save when the server returned a usable result for this request. */
export function readSavedWorkout(data: unknown, request: WorkoutSubmission): ScoredWorkoutResponse {
  const invalid = () =>
    new WorkoutApiError(
      0,
      'We received an unexpected save response. Retry your unchanged session to confirm whether it was saved.',
    );
  if (!isObject(data) || !isObject(data.workout) || typeof data.created !== 'boolean')
    throw invalid();
  const workout = data.workout;
  if (
    !isText(workout.id) ||
    !isText(workout.userId) ||
    workout.name !== request.name ||
    workout.category !== request.category ||
    workout.durationMinutes !== request.durationMinutes ||
    workout.completedAt !== request.completedAt
  )
    throw invalid();
  // This form always submits exercises, so the acknowledgement must include their saved award.
  if (
    !isObject(data.award) ||
    data.award.workoutId !== workout.id ||
    !Number.isSafeInteger(data.award.points) ||
    (data.award.points as number) < 0 ||
    data.award.scoringVersion !== 'v1' ||
    !Array.isArray(data.award.exercises)
  )
    throw invalid();
  return data as unknown as ScoredWorkoutResponse;
}

function failureMessage(status: number, detail: unknown): string {
  if (status === 401) return 'Your session expired. Log in again to save your workout.';
  if (status === 429) return 'Too many save requests. Wait a moment, then retry.';
  if (status === 409)
    return 'This save conflicts with an earlier request. Reload your saved history before making another submission.';
  if (status >= 500)
    return 'The server could not confirm the save. Retry your unchanged session in a moment.';
  return typeof detail === 'string' && detail.trim()
    ? detail
    : 'The save request was rejected. Check your workout and try again.';
}

export async function saveWorkout(
  workout: WorkoutSubmission,
  signal: AbortSignal,
): Promise<ScoredWorkoutResponse> {
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort(signal.reason);
  if (signal.aborted) cancel();
  else signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, WORKOUT_SAVE_TIMEOUT_MS);
  try {
    const response = await fetch('/api/workouts', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-GatorGainz-Request': '1' },
      body: JSON.stringify(workout),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new WorkoutApiError(response.status, failureMessage(response.status, body?.error));
    }
    const data: unknown = await response.json();
    if (controller.signal.aborted) throw controller.signal.reason;
    return readSavedWorkout(data, workout);
  } catch (error) {
    if (signal.aborted) throw error;
    if (timedOut)
      throw new WorkoutApiError(
        0,
        'Saving took too long. Retry your unchanged session to confirm whether it was saved.',
      );
    if (error instanceof WorkoutApiError) throw error;
    throw new WorkoutApiError(
      0,
      'We could not confirm the save. Check your connection, then retry your unchanged session.',
    );
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}
