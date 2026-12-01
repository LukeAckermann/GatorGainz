# Scoring tests verification (SCRUM-80)

Owner: Krish Patel. Depends on SCRUM-74 (approved examples) and SCRUM-75 (scoring service).
How to run the checks locally: [CI guide → Scoring tests](ci.md#scoring-tests-scrum-80).

## What was added

- `server/tests/scoring-rules.test.ts`: 375 unit tests. They cover the approved examples, all
  82 catalog exercises against an independently generated table, every threshold below/at/above,
  rounding, invalid input, versions, and determinism.
- `server/tests/fixtures/scoring-v1-expected.ts`: literal expected values generated with integer
  arithmetic and explicit half-up rounding, without importing server code.
- `server/tests/scoring-integrity-postgres.test.ts`: 8 PostgreSQL tests for stored awards,
  concurrency, duplicates, rollback, and totals.
- `server/jest.config.cjs`: coverage gate of 90% statements, branches, functions, and lines on
  `server/src/scoring`.
- `scripts/verify-test-report.cjs`, run by the root `npm run test:ci`: fails if any test is skipped or a
  `*-postgres.test.ts` suite runs nothing.
- `npm run test:scoring`: a fast local scoring check with the same coverage gate.
- `server/src/scoring/score.ts`: **defect fix.** Exact halves in cardio scoring were rounded
  down because of floating-point error (1,936 whole-number inputs, all 10 cardio exercises).
  See [workout scoring → Rounding fix](workout-scoring.md#rounding-fix-scrum-80).

## Boundaries covered

| Input                               | Cases                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Sets (Deadlift)                     | 0 ✗, 1, 2, 19, 20, 21 ✗                                                                                            |
| Reps (Deadlift)                     | 0 ✗, 1, 2, 99, 100, 101 ✗                                                                                          |
| Minutes (Outdoor run)               | 0 ✗, 1, 2, 599, 600, 601 ✗                                                                                         |
| Cardio metric, each of 10 exercises | min − 1 ✗, min − 0.01 ✗, min, min + 1, max − 1, max, max + 0.01 ✗, max + 1 ✗                                       |
| Exercises per workout               | 0 ✗, 1, 2, 49, 50, 51 ✗                                                                                            |
| Submission key length               | 7 ✗, 8, 128, 129 ✗; allowed and disallowed characters; non-string ✗                                                |
| Completed date vs server date       | same day, +1 day (time-zone grace), +2 days ✗                                                                      |
| Minimum activity                    | 1×1 for all 72 strength exercises; 1 min at the lowest metric for all 10 cardio exercises                          |
| Caps                                | 20×100 for every strength exercise; 600 min at the highest metric for every cardio exercise; 50 × max = 400,000    |
| Rounding                            | .25 down, .5 up, .75 up, .875 up; per-exercise rounding before summing; 10 exact-half regressions; decimal metrics |

✗ = rejected; no award is produced, checked both in `normalizeExercises` and through the
submission service.

## Verification record

Verified on November 30, 2026, against `main` at `e04669e` plus this change. PostgreSQL 16.15
(CI uses 17), Node 22, against the dedicated test database `gatorgainz_auth_test`.

| Criterion or test                                            | Expected result                                 | Actual result                                                                                                                                                                                                                                                             | Pass/Fail | Evidence                                                                           |
| ------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------- |
| All approved scoring examples automated                      | 3 of 3                                          | 96, 22, and 105 + 55 = 160 automated in `scoring-rules.test.ts` (and the existing `scoring.test.ts`)                                                                                                                                                                      | Pass      | Test log                                                                           |
| Tests compare independently defined results                  | No expected value computed by server code       | All expected values are literals or come from the integer-arithmetic table in `fixtures/scoring-v1-expected.ts`                                                                                                                                                           | Pass      | Fixture file                                                                       |
| Every scoring branch and defined boundary exercised          | 100% of the boundaries above; ≥ 90% branches    | All boundaries above tested; scoring module 100% statements, branches, functions, and lines                                                                                                                                                                               | Pass      | `coverage-report-html/src/scoring/index.html`                                      |
| Integration: duplicate awards, concurrency, rollback, totals | All hold                                        | 16 PostgreSQL scoring tests pass (8 existing + 8 new): one award per key under 10 sequential, 10 concurrent, and 4×5 mixed retries; 16 concurrent different submissions; 409 on a conflicting reuse; rollback on award, exercise, and edit failure; totals = literal sums | Pass      | Test log                                                                           |
| Repeatable with fixed dates and isolated fixtures            | Same results each run                           | Fixed `completedAt`/"now" in every scoring test; each PostgreSQL suite uses its own schema                                                                                                                                                                                | Pass      | Test files                                                                         |
| Part of `npm run check:ci`                                   | Runs with typecheck, auth, API, and build       | `check:ci`: typecheck, 560 tests in 16 suites, report check, build: all pass                                                                                                                                                                                              | Pass      | Test log                                                                           |
| CI fails on a scoring test failure                           | Non-zero exit                                   | Deliberate defect (`Math.round` → `Math.floor`) under `npm run test:ci`: 109 tests fail (104 unit, 5 PostgreSQL), exit 1                                                                                                                                                  | Pass      | `02-deliberate-defect-failing-run.log`; CircleCI link pending                      |
| CI fails on a missed scoring coverage threshold              | Non-zero exit                                   | Without `scoring-rules.test.ts`: "Coverage for branches (86.84%) does not meet ./src/scoring/ threshold (90%)", exit 1                                                                                                                                                    | Pass      | `03-coverage-threshold-failing-run.log`                                            |
| PostgreSQL checks cannot silently skip in CI                 | Non-zero exit                                   | One `it.skip` in `scoring-postgres.test.ts`: Jest reported 559 passed, 1 skipped; the report check failed the run and named the test, exit 1                                                                                                                              | Pass      | `04-skip-guard-failing-run.log`                                                    |
| Original defect is detected                                  | Tests fail on the old code                      | `main`'s `score.ts`: exactly the 10 exact-half regression tests fail; the other 397 pass                                                                                                                                                                                  | Pass      | `05-original-code-detected.log`                                                    |
| 3 consecutive clean runs, identical results                  | 3 passes, identical                             | 3 × `check:ci`: 560 passed, 0 skipped, 100% scoring coverage; per-test JUnit results identical across the 3 runs                                                                                                                                                          | Pass      | `01-clean-run-1..3.log`, `junit-clean-run-1..3.xml`, `06-three-run-comparison.txt` |
| Deliberately failing CircleCI run                            | Failed `check` job with the affected tests      |                                                                                                                                                                                                                                                                           | Pending   | CircleCI link (verification branch)                                                |
| Restored implementation passes in CircleCI with reports      | Green job; JUnit and coverage artifacts present |                                                                                                                                                                                                                                                                           | Pending   | CircleCI link (this PR)                                                            |
| Existing checks continue to run                              | Typecheck, auth, API, build unchanged           | All 16 suites and the build run in the same job                                                                                                                                                                                                                           | Pass      | Test log                                                                           |
| Teammate review                                              | Approved                                        |                                                                                                                                                                                                                                                                           | Pending   | PR review                                                                          |

### Decisions for the team

- **Rounding fix in v1.** The documented v1 formula always meant half-up rounding; the code
  rounded some exact halves down. The fix makes the code match the documented formula without a
  new version. Stored awards are not recalculated, and an edit re-scores with the fix. Confirm
  with the SCRUM-74/75 owners, or ask for this to ship as `v2` instead.
- **Zero-point minimum.** Brisk walk at 1 minute and 1 mile is valid and scores 0. Decide
  whether a minimum award (for example 1 point) is wanted; that would be a formula change.
