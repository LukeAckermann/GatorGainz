# Review Community search and connection requests

## Start with existing Docker accounts

Run these commands in PowerShell from the SCRUM-82 feature worktree. In this workspace, use `Set-Location '.local\scrum-82-review'` from the main checkout. Run `npm.cmd ci` first if the worktree needs dependencies.

If GatorGainz is already running, stop its existing dev command with **Ctrl+C** before starting this build. The app uses ports 5173 and 3001.

The worktree's `server/.env` can default to the main Docker database using the settings in `server/.env.example`. A PowerShell `$env:DATABASE_URL` overrides that file. The command below selects the main Docker database even in a shell previously used for the separate review database.

```powershell
docker compose -p gatorgainz up -d --wait db
$env:DATABASE_URL = 'postgresql://gatorgainz:gatorgainz_local@127.0.0.1:5432/gatorgainz'
npm.cmd run db:setup
npm.cmd run dev
```

This starts GatorGainz with the Docker database named `gatorgainz`. Setup adds a Community profile for each existing registered account. Sign in with an account from that database and search for another registered person's display name in **Community** → **Find people**. Use **Manage Community** to open connections and profile settings, and **Back to Community board** to return. Open [the API health endpoint](http://127.0.0.1:3001/api/health) and check that `dataSource` is `postgres`. [Open GatorGainz on port 5173](http://127.0.0.1:5173/).

### Use separate accounts for a walkthrough

To use an isolated database in the same Docker service, stop the app, then run these commands from the feature worktree. The review database has its own accounts.

```powershell
docker compose -p gatorgainz exec -T db createdb -U gatorgainz gatorgainz_community_review
$env:DATABASE_URL = 'postgresql://gatorgainz:gatorgainz_local@127.0.0.1:5432/gatorgainz_community_review'
npm.cmd run db:setup
npm.cmd run dev
```

Run `createdb` once. Open [GatorGainz](http://127.0.0.1:5173/) in a regular browser window and a separate incognito window.

## Connect two accounts

1. In the regular window, use **Create account** to register account A, **Atlas Review**. In incognito, register account B, **Zephyr Lantern**. Use different disposable emails and fresh passwords. Both windows should show the dashboard after registration.
2. In B’s window, select **Community** → **Manage Community** → **Edit Community profile**. Set **Username** to `zephyr_lantern82` and **Profile visibility** to **Public**. Select **Save Community profile**. Expect the saved username and public visibility. Check that **Blocked athletes** says **None yet** in both windows.
3. In A’s window, select **Community** → **Find people**. Search for `Zephyr Lantern`, then for `@zephyr_lantern82`. Each search should show one result for B. Select **Connect**. Expect B under **Outgoing requests** with **Request sent**.
4. In B’s window, select **Refresh connections**. Expect A once under **Incoming requests**. Select **Accept**. Expect A under **Connected**. Refresh connections in A’s window and expect B under **Connected**.
5. In each window, select **Account** → **Settings** → **Log out of GatorGainz**, then log back in and return to **Community** → **Manage Community**. The same connection should still be there. To verify declining, remove the connection in A’s window, send it again, refresh B’s connections, and select **Decline**. The incoming request should disappear without either account becoming connected.

## Discovery and migration

Search shows other eligible accounts and matches 2–40 characters of their display name or username without regard to case. It trims whitespace, and a leading `@` is optional. Only registered accounts have a password hash. Seeded demo rows have a null password hash and are excluded. A private profile is discoverable to an established connection and can still invite someone using **Show invite link**. Blocking prevents either party from finding or connecting with the other.

`npm run db:setup` applies migration `003_profiles_and_connections.sql` to databases without it. The migration backfills profiles for existing registered users with generated usernames. The migration runner skips a previously applied migration with a matching checksum. New registrations create the profile with the account in one transaction.
