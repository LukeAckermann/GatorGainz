# Weekly workout activity

The Overview chart shows saved training minutes for Monday through Sunday in UTC, matching the server's date convention. Each day includes all workouts completed on that date, including unscored workouts. Browser drafts do not count. Bars scale against the busiest day, and their accessible labels give exact minutes and workout counts. An empty week shows seven zeroes and an invitation to log a workout.

GET /api/me/summary now includes optional weeklyActivity: seven ordered objects with date (YYYY-MM-DD), workouts, and activeMinutes. PostgreSQL calculates these values from the signed-in user's rows in the same read-only snapshot as totals, recent workouts, and goals. Missing days are zero-filled. An older server without this field shows an unavailable message rather than sample values.

The existing summary refresh after workout submission and on tab visibility also updates the chart. Loading and failed requests use the dashboard's existing status and retry controls. A failed refresh retains the last successful summary with its warning.

Verification: run npm run check. Log multiple workouts on the same day and confirm their minutes are summed. Log a workout outside the displayed week and confirm it does not affect the chart. Sign into another account and confirm no values carry over. Check an account with no workouts, and test unavailable/loading states. Unit tests cover week boundaries, UTC offsets, more than five workouts, empty days, account isolation, and deletion.
