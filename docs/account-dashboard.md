# Signed-in dashboard and profile data (SCRUM-79)

Owner: Krish Patel. Builds on SCRUM-75 (server scoring and `GET /api/me/points`), the private
history contract (`GET /api/me/workouts`), SCRUM-77 (personal goals), SCRUM-78 (account
management), and XP leveling.

The Overview (dashboard) and Account (profile) screens show the signed-in user's real account,
workout totals, XP, level, recent workouts, and goal progress. All of these values come from one
authenticated endpoint, `GET /api/me/summary`. XP, level, and goal progress are calculated on the
server only. Changes still go through the existing write APIs (`POST /api/workouts`,
`/api/me/goals`, `PATCH /api/me/account`); SCRUM-79 adds no second way to change data.

## Field-to-source mapping

Every agreed field, where it appears, where its value comes from, and when it changes. The owner is
always taken from the session cookie, never from the request.

| Field                 | Screen(s)                                                                                                | API source → JSON path                                                    | Calculation and period                                                                                                                                                                                                                                                                                                                                          | Refresh trigger                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Account name          | Dashboard greeting, sidebar, profile hero, Personal information                                          | `GET /api/me/summary` → `account.fullName`                                | `users.display_name`                                                                                                                                                                                                                                                                                                                                            | Sign-in; name saved in Account settings (`PATCH /api/me/account`); tab becomes visible    |
| Email                 | Profile hero handle, Personal information                                                                | `GET /api/me/summary` → `account.email`                                   | `users.email`                                                                                                                                                                                                                                                                                                                                                   | Sign-in; email saved in Account settings; tab becomes visible                             |
| Total workout count   | Dashboard "Workouts", profile "Workouts completed"                                                       | `GET /api/me/summary` → `totals.workouts`                                 | `COUNT(workouts)` for the user. **All time.** Scored and unscored workouts both count.                                                                                                                                                                                                                                                                          | Workout submitted from the logger; tab becomes visible                                    |
| Total active minutes  | Dashboard "Active time", profile "Training time" (+ average)                                             | `GET /api/me/summary` → `totals.activeMinutes`                            | `SUM(workouts.duration_minutes)`. **All time.** Average = `round(activeMinutes / workouts)`, shown only when workouts > 0.                                                                                                                                                                                                                                      | Workout submitted; tab becomes visible                                                    |
| Total XP (points)     | Top bar pill, dashboard "Total XP", profile "Total XP", community "You" row                              | `GET /api/me/summary` → `totals.points` (detail: `totals.scoredWorkouts`) | `SUM(workout_awards.points)`. **All time.** Same value as `GET /api/me/points` → `total`.                                                                                                                                                                                                                                                                       | Workout submitted; tab becomes visible                                                    |
| Level and XP progress | Sidebar "Level N", profile avatar badge and level bar                                                    | `GET /api/me/summary` → `progression`                                     | `getLevelProgress(totals.points)`, the same function as `GET /api/me/points` → `progression`                                                                                                                                                                                                                                                                    | Workout submitted (level-up toast still shown); tab becomes visible                       |
| Recent workouts       | Dashboard "Recent activity"                                                                              | `GET /api/me/summary` → `recentWorkouts[]`                                | 5 newest, same fields and order as the first page of `GET /api/me/workouts` (`completedAt` desc, then recorded time, then id). `points: null` = not scored.                                                                                                                                                                                                     | Workout submitted; tab becomes visible                                                    |
| Goal progress         | Dashboard "Your goals" (first 3) and "Active goals"; profile "Goals completed" and "Goal progress" (all) | `GET /api/me/summary` → `goals[]`                                         | Count = the same SQL as `GET /api/me/goals` → `completedWorkouts` (saved workouts between `startDate` and `targetDate`, inclusive). `percentComplete = min(100, floor(completed / target × 100))`. `status` from the server's UTC date: `completed` if the target is met, else `upcoming` / `active` / `expired`. Ordered active, upcoming, completed, expired. | Goal created, edited, or deleted (SCRUM-77 panel); workout submitted; tab becomes visible |

### Unavailable vs. zero

| Situation                                  | What the screen shows                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Summary not loaded yet                     | `—` in every value, detail "Unavailable", banner "Loading your account data…", `aria-busy="true"`             |
| Summary request failed, nothing loaded yet | `—` everywhere, red banner with the reason and **Try again**                                                  |
| Refresh failed after a successful load     | Last values for the **same** account stay; the banner says what time they're from and offers **Try again**    |
| Loaded, account has no data                | Real zeros (`0`, `0m`), "No workouts yet" with **Log your first workout**, "No goals yet" with **Set a goal** |
| Session expired or revoked (any 401)       | Every private screen is removed; login form with "Your session expired. Log in again to continue."            |

`—` is never used for a real zero, and a zero is never shown for a value that failed to load. The
client checks the response shape at runtime; a malformed response is treated as a failed request.

## API contract: `GET /api/me/summary`

Session cookie required. `Cache-Control: no-store`. Returns 401 for a missing, expired, or revoked
session and 503 when PostgreSQL is not configured (never demo data). The totals, recent workouts,
and goals are read in one `REPEATABLE READ READ ONLY` transaction, so they always agree.

```json
{
  "account": {
    "id": "…",
    "fullName": "Fixture Account A",
    "email": "account-a@gatorgainz.test",
    "joinedAt": "…"
  },
  "totals": { "workouts": 6, "activeMinutes": 240, "points": 396, "scoredWorkouts": 5 },
  "progression": { "level": 3, "xpIntoLevel": 13, "xpRequiredForNextLevel": 520 },
  "recentWorkouts": [
    {
      "id": "…",
      "userId": "…",
      "name": "Stretch",
      "category": "mobility",
      "durationMinutes": 20,
      "completedAt": "2026-11-26",
      "recordedAt": "…",
      "points": null,
      "scoringVersion": null
    }
  ],
  "goals": [
    {
      "id": "…",
      "title": "December push",
      "targetWorkouts": 8,
      "completedWorkouts": 0,
      "percentComplete": 0,
      "startDate": "2026-12-01",
      "targetDate": "2026-12-31",
      "status": "upcoming"
    }
  ],
  "generatedAt": "2026-11-30T21:50:00.000Z"
}
```

Types: `AccountSummaryResponse` and `GoalProgress` in `shared/index.d.ts`.

## Client behavior

- **Typed API:** `client/src/account-summary-api.ts` fetches and shape-checks the summary.
- **State:** `client/src/use-account-summary.ts`. The hook lives inside `AuthenticatedApp`, which is
  keyed by user id, so another account always starts from an empty state. Summary data is kept only
  in memory and never written to browser storage. It replaces the separate `getPoints` call
  (`client/src/points-api.ts` was removed; `GET /api/me/points` itself is unchanged).
- **Account switching:** the session check unmounts every private screen before it resolves.
  Responses for a superseded request are discarded, and a response whose `account.id` differs from
  the signed-in user is never rendered (the app re-checks the session instead).
- **Session expiry:** a 401 from the summary, a workout save, a goal change, or an account change
  returns to sign-in with a notice and removes all private displays.
- **Refresh:** the summary reloads after a workout is submitted, after a goal is created, edited, or
  deleted (`WorkoutGoals` gained an optional `onChanged` callback), after the name or email changes
  in Account settings, and when the tab becomes visible again.
- **Browser storage:** the superseded `gatorgainz-completed-sessions:<userId>` key (the old
  browser-only workout count) is deleted on sign-in. Unsaved logger drafts, pinned exercises, and the
  muscle-map toggle stay as per-account keys in this browser; they are never shown to another
  account.

### Still sample content (out of scope)

Labelled **Sample** or "Coming soon" on screen so they can't be mistaken for account data: the
weekly momentum chart, streaks, notifications, and the Community page. The profile's placeholder
"Primary goal", "Training level", "Preferred units", and badges were removed.

## Fixture accounts and verification

`npm run db:fixture:dashboard` (local only; refuses `NODE_ENV=production`) runs migrations and
recreates three accounts. It deletes only rows with these exact emails. Workouts go through the
scoring service and goals through the SCRUM-77 goal store. Password for all three:
`gatorgainz-fixture-password`.

| Account                       | Data                                                         |
| ----------------------------- | ------------------------------------------------------------ |
| `account-a@gatorgainz.test`   | 6 workouts (5 scored), 4 goals                               |
| `account-b@gatorgainz.test`   | 1 scored workout, 1 goal, all named "B only" to detect leaks |
| `account-new@gatorgainz.test` | No workouts or goals                                         |

Account A's expected values were calculated by hand from the approved v1 examples in
[workout-scoring.md](workout-scoring.md) (bench 4×8 = 96, run 20 min/3 mi = 22, squat 3×10 + run
40 min/6 mi = 160) and the XP curve (`ceil(100 × level^1.5)` per level).

| Value                                          | Expected (account A)                                                                          |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Workouts / minutes                             | 6 / 240 (4h 0m)                                                                               |
| XP / scored                                    | 396 = 22 + 160 + 96 + 96 + 22 / 5                                                             |
| Level                                          | 3 with 13 / 520 XP (100 for level 2, 283 for level 3, 396 − 383 = 13; level 4 needs 520)      |
| Recent (newest first)                          | Stretch (not scored), Morning run +22, Bench day +96, Bench again +96, Legs and run +160      |
| Goal counts                                    | Four this week 3/4 75%; December push 0/8 0%; November base 5/5 100%; October restart 1/3 33% |
| Goal status on 2026-11-28 (pinned in the test) | active, upcoming, completed, expired                                                          |

Counts never change, but statuses follow the calendar. On 2026-11-30, for example, "Four this
week" (ended Nov 29) shows as ended.

Automated coverage:

- `server/tests/summary.test.ts`: empty account, totals and level, parity with `/api/me/points`
  and `/api/me/workouts`, isolation between accounts, edit/delete refresh, 401/503, goal
  percentage, status boundaries, and ordering.
- `server/tests/summary-postgres.test.ts` (needs `TEST_DATABASE_URL`; runs in CircleCI): account A
  matches every hand-calculated value and independent SQL; goal counts equal `GET /api/me/goals`;
  empty account; A/B switch on one client; totals and goal progress after a save; goal create/delete
  and name change appear in the next summary; expired session returns 401.

## Verification record

Verified on November 30, 2026, on `main` at `e04669e` (PR #16) plus this change. PostgreSQL 16.15
(CI uses 17), Node 22, Chrome through Playwright, time zone America/New_York, fixture accounts
above. `npm run check:ci` passed: 194 tests in 16 suites, including every PostgreSQL suite, plus
typecheck and build. Evidence files are attached to the Jira issue or PR.

| Criterion or test                                                                 | Expected result                                                               | Actual result                                                                       | Pass/Fail | Evidence                                                                         |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------- | -------------------------------------------------------------------------------- |
| Every agreed field matches the authenticated API (account A)                      | 0 mismatches                                                                  | 0 mismatches across 27 UI-vs-API comparisons (dashboard, sidebar, top bar, profile) | Pass      | `ui-vs-api-account-a.json`, `api-account-a.json`                                 |
| Seeded account A vs expected statistics                                           | 396 XP, 6 workouts, 240 min, 5 scored, level 3 (13/520), goal counts as above | Exactly as expected                                                                 | Pass      | `api-account-a.json`, `summary-postgres.test.ts`                                 |
| 100% of agreed fields mapped to documented APIs                                   | 8/8                                                                           | 8/8 (table above)                                                                   | Pass      | This document                                                                    |
| New account shows a valid empty state                                             | Real zeros and empty-state messages                                           | `0 / 0 / 0m / 0`, "No workouts yet", "No goals yet"                                 | Pass      | `desktop-1440-dashboard-new-account.png`, `mobile-390-dashboard-new-account.png` |
| No prior-account values during switch (A → logout → B, B's summary delayed 1.2 s) | 0 snapshots with A values                                                     | 0 of 4 DOM snapshots after logout contained A values; B shows 22 XP                 | Pass      | `desktop-1440-loading-account-b.png`, `desktop-1440-dashboard-account-b.png`     |
| No private summary data in browser storage                                        | No summary/XP/completed-session keys                                          | Only draft, pinned-exercise, muscle-map, and theme keys                             | Pass      | Test log                                                                         |
| Saved goal appears without browser restart                                        | New goal 0 / 3, In progress                                                   | POST 201; dashboard row "This week: three sessions 0 / 3 · In progress · 0%"        | Pass      | `desktop-1440-after-goal.png`                                                    |
| Saved workout appears without browser restart                                     | 7 workouts, 492 XP, 4h 40m, new goal 1 / 3                                    | POST 201 (+96); UI and API 7 / 492 / 4h 40m; goal 1 / 3, 33%                        | Pass      | `desktop-1440-after-save.png`                                                    |
| Updated values ≤ 2 s after a successful save                                      | < 2000 ms                                                                     | Goal 55 ms; workout 145 ms (including switching to Overview); name 49 ms            | Pass      | Test log                                                                         |
| Failed summary request shows retry                                                | Banner + Try again; `—`, not 0                                                | `— / —` with banner; Try again loaded the values                                    | Pass      | `desktop-1440-failed-request.png`                                                |
| Delayed summary request shows loading                                             | Loading banner, `—`, `aria-busy`                                              | `—`, `aria-busy=true`, loaded after 2.5 s                                           | Pass      | `desktop-1440-delayed-request.png`                                               |
| Expired session returns to authentication                                         | Login form + notice, no private data on screen                                | Login form with "Your session expired…"; none of B's data on screen                 | Pass      | `desktop-1440-session-expired.png`                                               |
| Profile name control saves                                                        | Hero, sidebar, summary, and database updated                                  | PATCH 200; all four show "Albert A. Gator"                                          | Pass      | `desktop-1440-profile-renamed.png`                                               |
| Failed profile save explains why                                                  | Visible error, name unchanged                                                 | "Account changes are unavailable."; database unchanged                              | Pass      | `desktop-1440-profile-rename-failed.png`                                         |
| Failed workout save is explained and retryable                                    | Error, nothing counted, retry saves once                                      | Error shown; count stayed 7; retry 201; count 8                                     | Pass      | `desktop-1440-save-failed.png`                                                   |
| No clipping/overflow at 1440 px                                                   | scrollWidth ≤ 1440                                                            | 1440 on dashboard and profile; no element outside the viewport                      | Pass      | `desktop-1440-*.png`                                                             |
| No clipping/overflow at 390 px                                                    | scrollWidth ≤ 390                                                             | 390 on dashboard, profile, account settings, and logger session                     | Pass      | `mobile-390-*.png`                                                               |
| CircleCI pipeline                                                                 | Green on the PR                                                               |                                                                                     | Pending   | CircleCI run                                                                     |
| Teammate review                                                                   | Approved                                                                      |                                                                                     | Pending   | PR review                                                                        |
