import {
  readSavedWorkout,
  saveWorkout,
  WORKOUT_SAVE_TIMEOUT_MS,
  type WorkoutSubmission,
} from '../../client/src/workout-api';

const submission: WorkoutSubmission = {
  name: '1-exercise training session',
  category: 'strength',
  durationMinutes: 20,
  completedAt: '2026-12-01',
  submissionKey: 'same-retry-key',
  exercises: [{ name: 'Barbell bench press', sets: 4, reps: 8 }],
};
const result = (created = true) => ({
  workout: {
    id: 'workout-a',
    userId: 'account-a',
    name: submission.name,
    category: submission.category,
    durationMinutes: 20,
    completedAt: submission.completedAt,
  },
  award: {
    workoutId: 'workout-a',
    workoutName: submission.name,
    completedAt: submission.completedAt,
    points: 96,
    scoringVersion: 'v1',
    exercises: [],
  },
  created,
});
const response = (body: unknown, status = 201) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('save acknowledgement validation', () => {
  test('accepts saved and already-saved responses and real zero XP', () => {
    expect(readSavedWorkout(result(), submission).created).toBe(true);
    expect(readSavedWorkout(result(false), submission).created).toBe(false);
    const zero = result();
    zero.award.points = 0;
    expect(readSavedWorkout(zero, submission).award?.points).toBe(0);
  });

  test.each([
    null,
    {},
    { ...result(), created: undefined },
    { ...result(), award: null },
    { ...result(), workout: { ...result().workout, durationMinutes: 30 } },
    { ...result(), workout: { ...result().workout, userId: '' } },
    { ...result(), award: { ...result().award, points: -1 } },
    { ...result(), award: { ...result().award, workoutId: 'other' } },
  ])('rejects malformed or unrelated acknowledgement: %j', (body) => {
    expect(() => readSavedWorkout(body, submission)).toThrow('Retry your unchanged session');
  });
});

describe('save request feedback', () => {
  test('uses authenticated headers and cleans up the timeout after success', async () => {
    jest.useFakeTimers();
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(result()));
    await expect(saveWorkout(submission, new AbortController().signal)).resolves.toMatchObject({
      created: true,
    });
    expect(fetch).toHaveBeenCalledWith(
      '/api/workouts',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-GatorGainz-Request': '1' },
        body: JSON.stringify(submission),
      }),
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  test.each([
    [400, 'Duration is invalid', 'Duration is invalid'],
    [401, 'secret detail', 'Your session expired'],
    [409, 'conflict', 'conflicts with an earlier request'],
    [429, 'rate limit', 'Wait a moment'],
    [503, 'internal detail', 'server could not confirm'],
  ])('handles HTTP %i without reporting success', async (status, detail, expected) => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(response({ error: detail }, status as number));
    await expect(saveWorkout(submission, new AbortController().signal)).rejects.toMatchObject({
      status,
      message: expect.stringContaining(expected as string),
    });
  });

  test('a network failure and retry preserve the exact submission and key', async () => {
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(response(result(false), 200));
    await expect(saveWorkout(submission, new AbortController().signal)).rejects.toMatchObject({
      status: 0,
      message: expect.stringContaining('Check your connection'),
    });
    await expect(saveWorkout(submission, new AbortController().signal)).resolves.toMatchObject({
      created: false,
    });
    expect(fetch.mock.calls.map((call) => call[1]?.body)).toEqual([
      JSON.stringify(submission),
      JSON.stringify(submission),
    ]);
  });

  test('times out a stalled save and returns an actionable uncertain-result error', async () => {
    jest.useFakeTimers();
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), {
            once: true,
          });
        }),
    );
    const pending = saveWorkout(submission, new AbortController().signal);
    const check = expect(pending).rejects.toMatchObject({
      status: 0,
      message: expect.stringContaining('Saving took too long'),
    });
    await jest.advanceTimersByTimeAsync(WORKOUT_SAVE_TIMEOUT_MS);
    await check;
    expect(jest.getTimerCount()).toBe(0);
  });

  test('cancels when the form unmounts without turning cancellation into a retry error', async () => {
    jest.useFakeTimers();
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), {
            once: true,
          });
        }),
    );
    const controller = new AbortController();
    const pending = saveWorkout(submission, controller.signal);
    const check = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await check;
    expect(jest.getTimerCount()).toBe(0);
  });

  test('rejects invalid JSON in a successful HTTP response', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('<html>broken</html>', { status: 200 }));
    await expect(saveWorkout(submission, new AbortController().signal)).rejects.toMatchObject({
      status: 0,
    });
  });
});
