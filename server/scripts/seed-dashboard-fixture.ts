import 'dotenv/config';
import { Pool } from 'pg';
import { initializeDatabase } from '../src/database/setup';
import {
  ACCOUNT_A,
  ACCOUNT_B,
  ACCOUNT_NEW,
  FIXTURE_PASSWORD,
  FIXTURE_TODAY,
  seedDashboardFixtures,
} from './dashboard-fixture';

/** Local verification only: creates accounts A, B, and an empty account with a known password. */
async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Refusing to seed fixtures in production.');
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in server/.env first.');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  try {
    await initializeDatabase(pool);
    await seedDashboardFixtures(pool);
    console.log(`Fixture accounts ready (password: ${FIXTURE_PASSWORD}):`);
    for (const account of [ACCOUNT_A, ACCOUNT_B, ACCOUNT_NEW]) console.log(`  ${account.email}`);
    console.log(
      `Goal statuses in docs/account-dashboard.md assume the date ${FIXTURE_TODAY} (UTC).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
