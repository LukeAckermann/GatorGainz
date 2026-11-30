/**
 * SCRUM-80: scoring rules, boundaries, rounding, versions, and determinism for v1.
 * Every expected number is a literal: approved SCRUM-74 examples, hand-worked values, or the
 * independently generated table in fixtures/scoring-v1-expected.ts. Nothing here calls the
 * production formula to produce an expected value.
 */
import { CURRENT_SCORING_VERSION, EXERCISE_CATALOG, SCORING_VERSIONS } from '../src/scoring/config';
import * as score from '../src/scoring/score';
import {
  calculateWorkoutPoints,
  isScoringVersion,
  MAX_EXERCISES,
  normalizeExercises,
  WorkoutScoringError,
  type ScoredExercise,
} from '../src/scoring/score';
import { buildSubmission, buildUpdate } from '../src/scoring/service';
import { CARDIO_V1, STRENGTH_V1 } from './fixtures/scoring-v1-expected';

const NOW = new Date('2026-11-01T12:00:00Z'); // fixed: workout dates are validated against "now"
const fields = {
  name: 'Session',
  category: 'strength',
  durationMinutes: 45,
  completedAt: '2026-10-20',
};
const key = 'scoring-rules-key';

/** Points for one exercise input, through the same validation the API uses. */
const pointsFor = (exercise: Record<string, unknown>) =>
  calculateWorkoutPoints(normalizeExercises([exercise]), 'v1').points;
const rejects = (exercises: unknown) => {
  expect(() => normalizeExercises(exercises)).toThrow(WorkoutScoringError);
  // And through the service: an invalid exercise list can never produce an award.
  const built = buildSubmission({ ...fields, submissionKey: key, exercises }, 'v1', NOW);
  expect(built).toEqual({ error: expect.any(String) });
};

describe('approved SCRUM-74 examples (docs/workout-scoring.md)', () => {
  it.each([
    ['Barbell bench press 4×8', [{ name: 'Barbell bench press', sets: 4, reps: 8 }], [96], 96],
    ['Outdoor run 20 min, 3 mi', [{ name: 'Outdoor run', minutes: 20, metricValue: 3 }], [22], 22],
    [
      'Back squat 3×10 + Outdoor run 40 min, 6 mi',
      [
        { name: 'Back squat', sets: 3, reps: 10 },
        { name: 'Outdoor run', minutes: 40, metricValue: 6 },
      ],
      [105, 55],
      160,
    ],
  ])('%s', (_label, exercises, each, total) => {
    const result = calculateWorkoutPoints(normalizeExercises(exercises), 'v1');
    expect(result.exercises.map((e) => e.points)).toEqual(each);
    expect(result.points).toBe(total);
    expect(result.scoringVersion).toBe('v1');
  });
});

describe('every catalog exercise against the independent v1 table', () => {
  it('the table covers the whole catalog, split by tracking type', () => {
    const names = [...STRENGTH_V1, ...CARDIO_V1].map((row) => row.name).sort();
    expect(names).toEqual(EXERCISE_CATALOG.map((e) => e.name).sort());
    for (const row of CARDIO_V1) {
      const entry = EXERCISE_CATALOG.find((e) => e.name === row.name)!;
      expect(entry.tracking).toBe('cardio');
      expect(entry.cardioMetric).toMatchObject({
        min: row.min,
        max: row.max,
        baseline: row.baseline,
      });
      expect(entry.points).toBe(row.base);
    }
    for (const row of STRENGTH_V1) {
      expect(EXERCISE_CATALOG.find((e) => e.name === row.name)!.points).toBe(row.base);
    }
  });

  describe.each(STRENGTH_V1)('strength: $name (base $base)', (row) => {
    it('minimum qualifying activity 1×1', () => {
      expect(pointsFor({ name: row.name, sets: 1, reps: 1 })).toBe(row.minimum);
    });
    it('reference 3×10', () => {
      expect(pointsFor({ name: row.name, sets: 3, reps: 10 })).toBe(row.reference3x10);
    });
    it('input cap 20×100', () => {
      expect(pointsFor({ name: row.name, sets: 20, reps: 100 })).toBe(row.cap);
    });
  });

  describe.each(CARDIO_V1)('cardio: $name (base $base, baseline $baseline)', (row) => {
    const at = (minutes: number, metricValue: number) =>
      pointsFor({ name: row.name, minutes, metricValue });
    it('20 minutes at the baseline earns exactly the base points', () => {
      expect(at(20, row.baseline)).toBe(row.atBaseline20);
      expect(row.atBaseline20).toBe(row.base);
    });
    it('minimum qualifying activity: 1 minute at the lowest metric', () => {
      expect(at(1, row.min)).toBe(row.minimum);
    });
    it('at and just inside each metric boundary', () => {
      expect(at(20, row.min)).toBe(row.metricMin20);
      expect(at(20, row.min + 1)).toBe(row.metricMinPlus1_20);
      expect(at(20, row.max - 1)).toBe(row.metricMaxMinus1_20);
      expect(at(20, row.max)).toBe(row.metricMax20);
    });
    it('rejects values just outside each metric boundary', () => {
      for (const metricValue of [row.min - 1, row.min - 0.01, row.max + 0.01, row.max + 1]) {
        rejects([{ name: row.name, minutes: 20, metricValue }]);
      }
    });
    it('input cap: 600 minutes at the highest metric', () => {
      expect(at(600, row.max)).toBe(row.cap);
    });
  });
});

describe('thresholds: below, at, and above', () => {
  // Deadlift, base 32: points = 32 × sets × reps / 8 = 4 × sets × reps.
  it.each([
    ['sets', 0, null],
    ['sets', 1, 32],
    ['sets', 2, 64],
    ['sets', 19, 608],
    ['sets', 20, 640],
    ['sets', 21, null],
  ])('Deadlift %s = %p with 8 reps → %p', (_field, sets, expected) => {
    const exercise = { name: 'Deadlift', sets, reps: 8 };
    if (expected === null) rejects([exercise]);
    else expect(pointsFor(exercise)).toBe(expected);
  });

  it.each([
    [0, null],
    [1, 4],
    [2, 8],
    [99, 396],
    [100, 400],
    [101, null],
  ])('Deadlift reps = %p with 1 set → %p', (reps, expected) => {
    const exercise = { name: 'Deadlift', sets: 1, reps };
    if (expected === null) rejects([exercise]);
    else expect(pointsFor(exercise)).toBe(expected);
  });

  // Outdoor run at baseline (3 mi): points = 22 × minutes / 20, half up.
  it.each([
    [0, null],
    [1, 1], // 1.1
    [2, 2], // 2.2
    [599, 659], // 658.9
    [600, 660],
    [601, null],
  ])('Outdoor run minutes = %p at 3 mi → %p', (minutes, expected) => {
    const exercise = { name: 'Outdoor run', minutes, metricValue: 3 };
    if (expected === null) rejects([exercise]);
    else expect(pointsFor(exercise)).toBe(expected);
  });

  it.each([0, 1, 2, MAX_EXERCISES - 1, MAX_EXERCISES, MAX_EXERCISES + 1])(
    'a workout with %i exercises',
    (count) => {
      const exercises = Array.from({ length: count }, () => ({ name: 'Dips', sets: 1, reps: 8 })); // 23 each
      if (count < 1 || count > MAX_EXERCISES) rejects(exercises);
      else
        expect(calculateWorkoutPoints(normalizeExercises(exercises), 'v1').points).toBe(23 * count);
    },
  );

  it('the largest possible workout stays well inside a PostgreSQL integer', () => {
    // 50 × Deadlift 20×100 = 50 × 8000.
    const exercises = Array.from({ length: 50 }, () => ({ name: 'Deadlift', sets: 20, reps: 100 }));
    expect(calculateWorkoutPoints(normalizeExercises(exercises), 'v1').points).toBe(400_000);
  });

  it.each([
    ['7 characters', 'abcdefg', false],
    ['8 characters', 'abcdefgh', true],
    ['128 characters', 'k'.repeat(128), true],
    ['129 characters', 'k'.repeat(129), false],
    ['allowed symbols', 'Ab-9_xyz', true],
    ['a space', 'abc defgh', false],
    ['a non-string', 12345678, false],
  ])('submissionKey with %s', (_label, submissionKey, valid) => {
    const built = buildSubmission(
      { ...fields, submissionKey, exercises: [{ name: 'Dips', sets: 1, reps: 8 }] },
      'v1',
      NOW,
    );
    expect('submission' in built).toBe(valid);
  });
});

describe('rounding', () => {
  it.each([
    ['x.25 rounds down', { name: 'Wrist curls', sets: 1, reps: 1 }, 1], // 10/8 = 1.25
    ['a small half rounds up', { name: 'Bicep curls', sets: 1, reps: 1 }, 2], // 12/8 = 1.5
    ['x.5 rounds up', { name: 'Bicep curls', sets: 1, reps: 5 }, 8], // 60/8 = 7.5
    ['x.75 rounds up', { name: 'Standing calf raise', sets: 1, reps: 2 }, 3], // 22/8 = 2.75
    ['x.875 rounds up', { name: 'Leg extension', sets: 1, reps: 3 }, 5], // 39/8 = 4.875
    ['a valid minimum can round to zero', { name: 'Brisk walk', minutes: 1, metricValue: 1 }, 0], // 0.48125
  ])('%s', (_label, exercise, expected) => {
    expect(pointsFor(exercise)).toBe(expected);
  });

  it('each exercise is rounded before the workout total is summed', () => {
    // 1.25 + 1.25 + 1.25 = 3.75 would round to 4; per-exercise rounding gives 1 + 1 + 1.
    const exercises = Array.from({ length: 3 }, () => ({ name: 'Wrist curls', sets: 1, reps: 1 }));
    const result = calculateWorkoutPoints(normalizeExercises(exercises), 'v1');
    expect(result.exercises.map((e) => e.points)).toEqual([1, 1, 1]);
    expect(result.points).toBe(3);
  });

  // Regression (SCRUM-80): each input below is an exact half. The previous implementation
  // multiplied float factors, got x.4999…, and awarded one point too few.
  it.each([
    ['Outdoor run', 3, 11, 6], // 1320 / 240 = 5.5
    ['Treadmill run', 6, 16, 13], // 3000 / 240 = 12.5
    ['Stadium stairs', 34, 3500, 111], // 4420000 / 40000 = 110.5
    ['Stair climber', 3, 110, 5], // 10800 / 2400 = 4.5
    ['Cycling', 56, 96, 200], // 127680 / 640 = 199.5
    ['Swimming laps', 9, 164, 32], // 50400 / 1600 = 31.5
    ['Rowing machine', 92, 14000, 219], // 34960000 / 160000 = 218.5
    ['Elliptical', 9, 11, 11], // 2520 / 240 = 10.5
    ['Brisk walk', 56, 24, 116], // 18480 / 160 = 115.5
    ['Jump rope', 14, 3500, 25], // 980000 / 40000 = 24.5
  ])('exact half rounds up: %s %i min at %i → %i', (name, minutes, metricValue, expected) => {
    expect(pointsFor({ name, minutes, metricValue })).toBe(expected);
  });

  it.each([
    ['Treadmill run', 85, 25.8, 247], // 20 × 85 × (9 + 25.8) / 240 = 246.5
    ['Treadmill run', 155, 11.4, 264], // 20 × 155 × (9 + 11.4) / 240 = 263.5
  ])(
    'decimal metrics score as written: %s %i min at %p → %i',
    (name, minutes, metricValue, expected) => {
      expect(pointsFor({ name, minutes, metricValue })).toBe(expected);
    },
  );
});

describe('missing, invalid, negative, and unsupported input', () => {
  it.each([
    ['not an array', { name: 'Dips', sets: 1, reps: 1 }],
    ['null', null],
    ['a string', 'Dips'],
    ['a null item', [null]],
    ['an array item', [['Dips', 1, 1]]],
    ['a number item', [7]],
    ['a missing name', [{ sets: 3, reps: 8 }]],
    ['a non-string name', [{ name: 42, sets: 3, reps: 8 }]],
    ['an unsupported exercise', [{ name: 'Invented lift', sets: 3, reps: 8 }]],
    ['a name with different case', [{ name: 'deadlift', sets: 3, reps: 8 }]],
    ['a name with extra spaces', [{ name: ' Deadlift ', sets: 3, reps: 8 }]],
    ['missing sets', [{ name: 'Deadlift', reps: 8 }]],
    ['missing reps', [{ name: 'Deadlift', sets: 3 }]],
    ['negative sets', [{ name: 'Deadlift', sets: -3, reps: 8 }]],
    ['negative reps', [{ name: 'Deadlift', sets: 3, reps: -8 }]],
    ['fractional sets', [{ name: 'Deadlift', sets: 2.5, reps: 8 }]],
    ['sets as a string', [{ name: 'Deadlift', sets: '3', reps: 8 }]],
    ['sets as a boolean', [{ name: 'Deadlift', sets: true, reps: 8 }]],
    ['infinite reps', [{ name: 'Deadlift', sets: 3, reps: Number.POSITIVE_INFINITY }]],
    ['missing minutes', [{ name: 'Cycling', metricValue: 8 }]],
    ['missing metric', [{ name: 'Cycling', minutes: 20 }]],
    ['negative minutes', [{ name: 'Cycling', minutes: -20, metricValue: 8 }]],
    ['negative metric', [{ name: 'Cycling', minutes: 20, metricValue: -8 }]],
    ['fractional minutes', [{ name: 'Cycling', minutes: 20.5, metricValue: 8 }]],
    ['NaN minutes', [{ name: 'Cycling', minutes: Number.NaN, metricValue: 8 }]],
    ['NaN metric', [{ name: 'Cycling', minutes: 20, metricValue: Number.NaN }]],
    ['infinite metric', [{ name: 'Cycling', minutes: 20, metricValue: Number.POSITIVE_INFINITY }]],
    ['metric as a string', [{ name: 'Cycling', minutes: 20, metricValue: '8' }]],
    ['cardio sent as sets and reps', [{ name: 'Cycling', sets: 3, reps: 10 }]],
    ['strength sent as minutes', [{ name: 'Deadlift', minutes: 20, metricValue: 3 }]],
  ])('rejects %s', (_label, exercises) => {
    rejects(exercises);
  });

  it('ignores client-supplied points, base points, tracking, and baselines', () => {
    const built = buildSubmission(
      {
        ...fields,
        submissionKey: key,
        points: 999_999,
        exercises: [
          { name: 'Barbell bench press', sets: 4, reps: 8, points: 5000, basePoints: 5000 },
          {
            name: 'Outdoor run',
            minutes: 20,
            metricValue: 3,
            tracking: 'strength',
            metricBaseline: 0.001,
          },
        ],
      },
      'v1',
      NOW,
    );
    if (!('submission' in built)) throw new Error(built.error);
    expect(built.submission.award?.exercises.map((e) => e.points)).toEqual([96, 22]);
    expect(built.submission.award?.points).toBe(118);
  });

  it('Burpees (cardio group, no metric) is scored as rep-based strength', () => {
    expect(pointsFor({ name: 'Burpees', sets: 4, reps: 8 })).toBe(100); // 25 × 32 / 8
    rejects([{ name: 'Burpees', minutes: 20, metricValue: 3 }]);
  });

  it('refuses to award a value that is not finite or is negative (defensive guard)', () => {
    const broken: ScoredExercise = {
      ...normalizeExercises([{ name: 'Outdoor run', minutes: 20, metricValue: 3 }])[0],
      metricBaseline: 0,
    };
    expect(() => calculateWorkoutPoints([broken], 'v1')).toThrow('could not be scored');
    const negative = { ...normalizeExercises([{ name: 'Dips', sets: 1, reps: 8 }])[0], sets: -1 };
    expect(() => calculateWorkoutPoints([negative], 'v1')).toThrow('could not be scored');
    expect(() => calculateWorkoutPoints([], 'v1')).toThrow('needs exercises');
  });

  it('returns workout validation errors before scoring and never awards them', () => {
    const exercises = [{ name: 'Dips', sets: 1, reps: 8 }];
    for (const bad of [
      { ...fields, category: 'yoga' },
      { ...fields, durationMinutes: 0 },
      { ...fields, completedAt: '2026-11-03' }, // more than one day after the fixed "now"
      { ...fields, name: '' },
    ]) {
      expect(buildSubmission({ ...bad, submissionKey: key, exercises }, 'v1', NOW)).toEqual({
        error: expect.any(String),
      });
      expect(buildUpdate({ ...bad, exercises }, NOW)).toEqual({ error: expect.any(String) });
    }
    expect(buildSubmission(null, 'v1', NOW)).toEqual({ error: expect.any(String) });
  });

  it('uses the real clock when no time is passed in', () => {
    // A date safely in the past is valid with any real "now".
    const past = { ...fields, completedAt: '2020-01-01' };
    expect(
      'submission' in
        buildSubmission({
          ...past,
          submissionKey: key,
          exercises: [{ name: 'Dips', sets: 1, reps: 8 }],
        }),
    ).toBe(true);
    expect('fields' in buildUpdate(past)).toBe(true);
  });

  it('completedAt: one day of time-zone grace after the server date, no more', () => {
    const exercises = [{ name: 'Dips', sets: 1, reps: 8 }];
    const on = (completedAt: string) =>
      'submission' in
      buildSubmission({ ...fields, completedAt, submissionKey: key, exercises }, 'v1', NOW);
    expect(on('2026-11-01')).toBe(true); // server date (NOW is Nov 1, 12:00 UTC)
    expect(on('2026-11-02')).toBe(true); // +1 day grace
    expect(on('2026-11-03')).toBe(false);
  });

  it('a workout without exercises is saved without an award and needs no key', () => {
    const built = buildSubmission({ ...fields }, 'v1', NOW);
    if (!('submission' in built)) throw new Error(built.error);
    expect(built.submission.award).toBeNull();
    expect(built.submission.fingerprint).toBeUndefined();
    expect(buildSubmission({ ...fields, exercises: [] }, 'v1', NOW)).toEqual({
      error: expect.any(String),
    });
  });

  it('passes unexpected (non-scoring) errors through instead of hiding them', () => {
    const spy = jest.spyOn(score, 'normalizeExercises').mockImplementation(() => {
      throw new TypeError('unexpected');
    });
    try {
      expect(() =>
        buildSubmission({ ...fields, submissionKey: key, exercises: [{}] }, 'v1', NOW),
      ).toThrow(TypeError);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('scoring versions', () => {
  it('v1 is the only supported version and the current one', () => {
    expect(SCORING_VERSIONS).toEqual(['v1']);
    expect(CURRENT_SCORING_VERSION).toBe('v1');
  });

  it.each([
    ['v1', true],
    ['v2', false],
    ['V1', false],
    ['', false],
    [undefined, false],
    [1, false],
    [null, false],
  ])('isScoringVersion(%p) is %p', (value, expected) => {
    expect(isScoringVersion(value)).toBe(expected);
  });

  it.each(['v2', 'V1', ''])(
    'calculation and submission refuse unsupported version %p',
    (version) => {
      const exercises = normalizeExercises([{ name: 'Dips', sets: 1, reps: 8 }]);
      expect(() => calculateWorkoutPoints(exercises, version as 'v1')).toThrow(
        'Unsupported scoring version',
      );
      expect(() => calculateWorkoutPoints(exercises, undefined as unknown as 'v1')).toThrow(
        'Unsupported scoring version',
      );
      expect(() =>
        buildSubmission(
          { ...fields, submissionKey: key, exercises: [{ name: 'Dips', sets: 1, reps: 8 }] },
          version as 'v1',
          NOW,
        ),
      ).toThrow(WorkoutScoringError);
    },
  );

  it('new submissions default to the current version; edits keep the stored version', () => {
    const built = buildSubmission(
      { ...fields, submissionKey: key, exercises: [{ name: 'Dips', sets: 1, reps: 8 }] },
      undefined,
      NOW,
    );
    if (!('submission' in built)) throw new Error(built.error);
    expect(built.submission.award?.scoringVersion).toBe('v1');

    const edit = buildUpdate({ ...fields, exercises: [{ name: 'Dips', sets: 2, reps: 8 }] }, NOW);
    if ('error' in edit) throw new Error(edit.error);
    expect(edit.rescore('v1')).toEqual({
      points: 46,
      scoringVersion: 'v1',
      exercises: [{ exerciseName: 'Dips', points: 46 }],
    });
    expect(edit.rescore(null)?.scoringVersion).toBe(CURRENT_SCORING_VERSION);
    // An award stored under an unknown version is never silently re-scored with another formula.
    expect(() => edit.rescore('v9' as 'v1')).toThrow('Unsupported scoring version');
  });

  it('edits cannot change the submission key and drop the award when exercises are removed', () => {
    expect(buildUpdate({ ...fields, submissionKey: key }, NOW)).toEqual({
      error: expect.stringContaining('submissionKey'),
    });
    const cleared = buildUpdate({ ...fields }, NOW);
    if ('error' in cleared) throw new Error(cleared.error);
    expect(cleared.exercises).toEqual([]);
    expect(cleared.rescore('v1')).toBeNull();
    expect(
      buildUpdate({ ...fields, exercises: [{ name: 'Nope', sets: 1, reps: 1 }] }, NOW),
    ).toEqual({
      error: expect.any(String),
    });
  });
});

describe('determinism', () => {
  const mixed = [
    { name: 'Back squat', sets: 3, reps: 10 },
    { name: 'Outdoor run', minutes: 40, metricValue: 6 },
    { name: 'Swimming laps', minutes: 45, metricValue: 35 },
    { name: 'Wrist curls', sets: 1, reps: 1 },
  ];

  it('100 repeated calculations return identical results', () => {
    const results = Array.from({ length: 100 }, () =>
      calculateWorkoutPoints(normalizeExercises(mixed), 'v1'),
    );
    for (const result of results) expect(result).toEqual(results[0]);
    // 28×30/8 = 105; 22×40×15/240 = 55; 25×45×95/1600 = 66.8 → 67; 10/8 = 1.25 → 1.
    expect(results[0].exercises.map((e) => e.points)).toEqual([105, 55, 67, 1]);
    expect(results[0].points).toBe(228);
  });

  it('the total does not depend on exercise order, and inputs are never mutated', () => {
    const input = Object.freeze(mixed.map((e) => Object.freeze({ ...e })));
    const forward = calculateWorkoutPoints(normalizeExercises(input), 'v1');
    const reversed = calculateWorkoutPoints(normalizeExercises([...input].reverse()), 'v1');
    expect(reversed.points).toBe(forward.points);
    expect(reversed.exercises.map((e) => e.points)).toEqual(
      [...forward.exercises.map((e) => e.points)].reverse(),
    );
  });

  it('the same logical workout always has the same retry fingerprint', () => {
    const fingerprints = Array.from({ length: 20 }, () => {
      const built = buildSubmission({ ...fields, submissionKey: key, exercises: mixed }, 'v1', NOW);
      if (!('submission' in built)) throw new Error(built.error);
      return built.submission.fingerprint;
    });
    expect(new Set(fingerprints).size).toBe(1);
    const other = buildSubmission(
      { ...fields, submissionKey: key, exercises: mixed.slice(1) },
      'v1',
      NOW,
    );
    expect('submission' in other && other.submission.fingerprint).not.toBe(fingerprints[0]);
  });
});
