# Personal goal API (SCRUM-77)

The API uses the signed-in account's PostgreSQL session for all goal operations.
The public `GET /api/goals` preview serves demo profiles' goals in its existing format.

| Method | Path                    | JSON request        | Success response                                                    |
| ------ | ----------------------- | ------------------- | ------------------------------------------------------------------- |
| POST   | `/api/me/goals`         | `CreateGoalRequest` | 201 `Goal`                                                          |
| GET    | `/api/me/goals`         | None                | 200 `Goal[]`, sorted by target date then ID. An empty list is `[]`. |
| GET    | `/api/me/goals/:goalId` | None                | 200 `Goal`                                                          |
| PATCH  | `/api/me/goals/:goalId` | `UpdateGoalRequest` | 200 updated `Goal`                                                  |
| DELETE | `/api/me/goals/:goalId` | None                | 204, empty body                                                     |

The shared types live in [`shared/index.d.ts`](../shared/index.d.ts). A create body has
`title` (trimmed to 1–160 characters), `targetWorkouts` (an integer from 1 to 2,147,483,647),
and `startDate` and `targetDate` (real dates in `YYYY-MM-DD` format). PATCH accepts a
nonempty subset of the same fields and validates the complete date range after merging
with stored values. A `Goal` contains these four fields plus `id` and `userId` (UUID
strings) and `completedWorkouts` (a number). Clients can only write the four input fields.

Progress counts the owner's saved workouts between the start and target dates, inclusive.
The count can exceed the target and is zero when no workouts qualify. An overlapping
workout can count toward each goal. Editing a workout, deleting it, or changing the
goal dates affects the next response. Goal deletion leaves the workouts intact.

Writes require `X-GatorGainz-Request: 1` and the same origin if an `Origin` header is
present. POST and PATCH require `Content-Type: application/json`. Errors return
`{ "error": "..." }`. An invalid body or UUID returns 400, an invalid session 401,
a failed request verification 403, an absent or another account's goal 404, and a
non-JSON write body 415. When accounts are unavailable in demo mode, private routes
return 503.

## Manual verification with two accounts

Use a separate local database so the progress counts are reproducible. From the feature
worktree in PowerShell, use the existing `gatorgainz` Docker Compose project. Stop any
other GatorGainz dev server before running this one on ports 5173 and 3001.

```powershell
docker compose -p gatorgainz up -d --wait db
docker compose -p gatorgainz exec -T db createdb -U gatorgainz gatorgainz_goal_review
$env:DATABASE_URL = 'postgresql://gatorgainz:gatorgainz_local@127.0.0.1:5432/gatorgainz_goal_review'
npm run db:seed
npm run dev
```

Run `createdb` once per database name. For a clean rerun, use fresh account emails.
Open `http://127.0.0.1:5173` in a normal window for A and an incognito window for B.
In each window's DevTools console, define this helper:

```javascript
async function call(method, path, body) {
  const response = await fetch('http://127.0.0.1:5173' + path, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-GatorGainz-Request': '1',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  console.log(response.status, data);
  return data;
}
```

The browser stores the HttpOnly `gatorgainz_session` cookie from register or login and
sends it with later requests on that origin. A script using a cookie jar can retain
the `Set-Cookie` value from `POST /api/auth/login` and send its
`gatorgainz_session=<value>` pair in the `Cookie` header. Use separate jars for A and B.

1. In A's window, register and log in. Expect 201 and 200, respectively. Keep this
   console open for the remaining A steps.

   ```javascript
   const a = { email: 'goal-review-a@example.test', password: 'goal review A passphrase' };
   await call('POST', '/api/auth/register', { fullName: 'Goal Review A', ...a });
   await call('POST', '/api/auth/login', a);
   ```

   In B's window, while signed out, `await call('GET', '/api/me/goals')` returns 401.
   Then register and log in as B. Expect 201 and 200.

   ```javascript
   const b = { email: 'goal-review-b@example.test', password: 'goal review B passphrase' };
   await call('POST', '/api/auth/register', { fullName: 'Goal Review B', ...b });
   await call('POST', '/api/auth/login', b);
   ```

2. In A's window, save six workouts. Each returns 201. Keep the two November 4 IDs.

   ```javascript
   const workout = { name: 'Goal review workout', category: 'strength', durationMinutes: 25 };
   const saved = [];
   for (const completedAt of [
     '2026-10-31',
     '2026-11-01',
     '2026-11-04',
     '2026-11-04',
     '2026-11-07',
     '2026-11-08',
   ]) {
     saved.push((await call('POST', '/api/workouts', { ...workout, completedAt })).workout);
   }
   ```

   In B's window, save another November 4 workout. Expect 201.

   ```javascript
   await call('POST', '/api/workouts', {
     name: 'B workout',
     category: 'strength',
     durationMinutes: 25,
     completedAt: '2026-11-04',
   });
   ```

3. In A's window, create the goal and read it back. POST returns 201 with a trimmed
   title and `completedWorkouts: 4`. Both GETs return 200 with the same goal, as the
   only array item for the collection. The public preview returns 200 with four demo
   goals and excludes the new goal.

   ```javascript
   const goal = await call('POST', '/api/me/goals', {
     title: '  November review goal  ',
     targetWorkouts: 5,
     startDate: '2026-11-01',
     targetDate: '2026-11-07',
   });
   const goalPath = '/api/me/goals/' + goal.id;
   await call('GET', '/api/me/goals');
   await call('GET', goalPath);
   await call('GET', '/api/goals');
   ```

4. In B's window, paste A's returned UUID into the path. Expect 200 with `[]` from
   the list and 404 from each ID operation.

   ```javascript
   const otherGoal = '/api/me/goals/PASTE_A_GOAL_UUID_HERE';
   await call('GET', '/api/me/goals');
   await call('GET', otherGoal);
   await call('PATCH', otherGoal, { title: 'B tried to edit this' });
   await call('DELETE', otherGoal);
   ```

5. In A's window, try an invalid partial date update. It returns 400. The following
   GET still returns the original title and count of 4. Narrow the range to November 4
   and expect 200 with a count of 2. Move one workout out of range, then delete the
   other. The workout requests return 200 and 204. The goal reads return 200 with
   counts of 1 and 0, respectively.

   ```javascript
   await call('PATCH', goalPath, { title: 'Invalid change', startDate: '2026-11-08' });
   await call('GET', goalPath);
   await call('PATCH', goalPath, { startDate: '2026-11-04', targetDate: '2026-11-04' });
   await call('PUT', '/api/me/workouts/' + saved[2].id, { ...workout, completedAt: '2026-11-08' });
   await call('GET', goalPath);
   await call('DELETE', '/api/me/workouts/' + saved[3].id);
   await call('GET', goalPath);
   ```

6. Copy A's goal UUID and restart `npm run dev` against the same database. If Vite
   reloads the page, redefine `call` and set `const goalPath = '/api/me/goals/' + 'PASTE_A_GOAL_UUID_HERE'`.
   In A's console, `await call('GET', goalPath)` still returns 200 with the narrowed
   dates and count of 0. Delete the goal and compare workout IDs before and after.
   Expect 204, then 404 from the goal read, 200 with `[]` from the goal list, and
   five identical workout IDs before and after. Restart the dev server again and
   verify the goal still returns 404 and the five workouts are still listed.

   ```javascript
   const before = (await call('GET', '/api/workouts/mine')).map((w) => w.id).sort();
   await call('DELETE', goalPath);
   await call('GET', goalPath);
   await call('GET', '/api/me/goals');
   const after = (await call('GET', '/api/workouts/mine')).map((w) => w.id).sort();
   console.log(before.length, JSON.stringify(before) === JSON.stringify(after)); // 5, true
   ```
