# Account management (SCRUM-78)

Open **Account → Account settings** to update the name, email, or password. The
Account screen displays the current name, email, and join date. It refreshes those
details when opened and applies confirmed changes to the signed-in account across the app.

| Method | Path                       | JSON request                                              | Success                                         |
| ------ | -------------------------- | --------------------------------------------------------- | ----------------------------------------------- |
| GET    | `/api/me/account`          | None                                                      | 200 `{ user }`                                  |
| PATCH  | `/api/me/account`          | `{ fullName }` or `{ email, currentPassword, fullName? }` | 200 `{ user }`                                  |
| POST   | `/api/me/account/password` | `{ currentPassword, newPassword }`                        | 200 `{ user }` and a replacement session cookie |

All three require the existing session cookie. Writes require JSON,
`X-GatorGainz-Request: 1` and the expected origin when supplied by the browser.
Responses use `Cache-Control: no-store`. The user response contains exactly `id`,
`fullName`, `email`, and `joinedAt` (an ISO 8601 string). The browser confirmation
for a new password stays in the form.

Names and emails use the existing registration rules. An email submission requires
the current password, including a combined name and email update. The database
enforces case-insensitive email uniqueness. A duplicate rejects the entire update.

Changing a password uses the existing bcrypt policy and replaces the password
hash, deletes all prior sessions for the account, and inserts the new initiating
session in one transaction. The existing cookie policy applies, including
`HttpOnly`, `SameSite=Lax`, and `Secure` in production. Other browsers must sign
in again on their next authenticated request.

Errors have the shape `{ error: string }`. Validation and protected-field errors
return 400, unavailable sessions return 401, incorrect current passwords or a
failed request-verification check return 403, duplicates return 409, and non-JSON
write requests return 415. Email and password verification share a per-account
limit of ten failed attempts per 15 minutes (429 when throttled). The limiter uses
the existing in-process rate-limit strategy. An unexpected write failure returns
a generic 500. Passwords, hashes, and session tokens are excluded from JSON and
account write logs.

## Review in a browser

Use two disposable accounts in a separate local Docker database. From the
feature worktree in PowerShell:

```powershell
docker compose -p gatorgainz up -d --wait db
docker compose -p gatorgainz exec -T db createdb -U gatorgainz gatorgainz_account_review
$env:DATABASE_URL = 'postgresql://gatorgainz:gatorgainz_local@127.0.0.1:5432/gatorgainz_account_review'
npm run db:setup
npm run dev
```

Reuse the review database on later runs and choose fresh disposable email
addresses. Open `http://127.0.0.1:5173` in browser A and a separate private window
or browser profile for B. Use another separate browser profile or browser for
the second A session so the session cookies are independent.

1. Register A as `Alex Review` with `alex-review@example.test` and
   `review account original passphrase`. Register B with `bravo-review@example.test`.
2. In A, open **Account**. Confirm the original name, email, and join date.
   Under **Account settings → Change name**, enter `Casey Review` and choose
   **Save name**. The Account header and Overview greeting should show Casey.
3. Under **Change email**, try B's email with A's correct current password.
   Expect an email-in-use message. Try `casey-review@example.test` with a
   wrong password and expect a current-password error. Enter the correct current
   password and save. Expect the new email in Account and an empty password field.
4. Refresh. Verify the saved name and email. Use **Account → Settings → Log out
   of GatorGainz**. The old email should fail to sign in using the original
   password. The new email should work. Sign in as A in the second A window too.
5. In the first A window, open **Change password**. Enter the original password
   and `review account replacement passphrase` as the new password. Enter a
   different confirmation first to see the mismatch error, then correct it and
   choose **Save password**. The first window should stay signed in after a
   refresh. Reopen Account in the second A window or refresh that window.
   It should return to sign-in. B should still have access to its own account.
6. Sign in with A's new email and replacement password. Expect success. Try
   the previous password in the second A window and confirm it fails.
7. At desktop and mobile widths, tab through each form. Confirm the focus outline,
   labeled fields, and save actions remain usable.
