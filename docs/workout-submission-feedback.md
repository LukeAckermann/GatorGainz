# Workout save feedback

The session form shows Saving workout while a request is pending and announces that status to screen readers. Duplicate clicks are ignored and session editing is disabled during saving. After a verified acknowledgement, an inline message stays visible until another exercise is added or edited. A retry that returns an existing workout explicitly says that no duplicate workout or XP was added.

A request times out after 20 seconds. A timeout, network failure, or invalid response does not mean that the server failed to save: the response may have been lost after a commit. The form keeps the session and exact submission key so retrying an unchanged session safely retrieves the original result. The error message explains this uncertainty. Validation, rate-limit, conflict, and session-expiry responses have actionable feedback. A restored pending draft also prompts a retry.

Only a structurally valid response for the submitted workout, with a saved award, clears the form and updates account data. The server remains authoritative for XP. Existing session-owner checks remain in place. Navigating away aborts the request without displaying a false error. If browser draft storage fails, the form retains its in-memory session and warns the user to keep the tab open. It can still save to the server.

Tests mock fetch and timers; they cover valid and duplicate results, malformed responses, zero XP, authentication headers, HTTP errors, network failure followed by a safe retry, timeout cleanup, and cancellation. Run npm run check for type checks, tests, and builds. No database schema or server contract changes are required.

Manual checks:

1. Save a workout and confirm the inline saved message remains on the form after the brief XP toast disappears.
2. Use browser offline mode, try saving, and confirm exercises and duration remain with a Retry save button. Restore connectivity and retry without editing. Confirm the workout is counted once.
3. Throttle the request and confirm Saving workout is announced and another click cannot start a second save.
4. Enter an invalid duration and confirm the input gets focus and a validation message.
5. Reload an unconfirmed draft and retry it. Confirm an already-saved workout reports no duplicate XP.

This improvement is independent of weekly activity and streaks. It belongs on feature/workout-submission-feedback for its own pull request to ethan787/GatorGainz:main.
