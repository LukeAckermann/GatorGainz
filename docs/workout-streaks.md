# Workout streaks

Overview shows the current streak and longest streak from saved workouts. Each distinct completedAt date counts once, including workouts without a points award. Drafts do not count. Dates use UTC to match Community streaks and the server's date validation.

A current streak can end today or yesterday. This gives the user the whole current UTC day to continue it. Missing yesterday resets the current streak to zero. Longest is the largest consecutive run across the account's saved dates. Future dates are ignored. Editing or deleting workouts recalculates both values on the next summary refresh.

GET /api/me/summary adds optional streaks: { current, longest }. PostgreSQL selects distinct dates for the session owner in the same snapshot as totals, recent workouts, and goals. Both the summary and Community use the existing streaks helper. A missing field from an older server is shown as unavailable, never a fabricated zero. The dashboard's normal loading, retry, account isolation, and post-save refresh behavior also applies to streaks.

Checks: npm run check. Tests cover no workouts, today/yesterday, gaps, duplicate dates, unsorted input, future dates, year boundaries, leap days, more than five workouts, edits/deletes, authentication, and account isolation. A PostgreSQL fixture assertion checks the persisted summary.

Manual check: save workouts for yesterday and today. Overview should show a 2-day streak and best of 2 days. A second workout today must not increase either value. A new account should show zero. Sign out and into another account to confirm no streak carries over. Check the card on narrow and wide screens and in both themes.
