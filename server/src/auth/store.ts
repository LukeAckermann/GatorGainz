import type { AuthUser, ChangePasswordRequest, UpdateAccountRequest } from '@gatorgainz/types';
import type { Pool, PoolClient } from 'pg';
import { insertProfile } from '../community/store';
import { hashPassword, verifyPassword } from './passwords';

export interface StoredAuthUser extends AuthUser {
  passwordHash: string | null;
}

export interface NewAccount {
  fullName: string;
  email: string;
  passwordHash: string;
}

export interface NewSession {
  tokenHash: string;
  expiresAt: Date;
}

export interface AuthStore {
  account?: AccountStore;
  registerWithSession(
    account: NewAccount,
    session: NewSession,
    previousTokenHash?: string,
  ): Promise<AuthUser>;
  findUserByEmail(email: string): Promise<StoredAuthUser | null>;
  createSession(
    userId: string,
    session: NewSession,
    previousTokenHash?: string,
    credentials?: { email: string; passwordHash: string },
  ): Promise<void>;
  findSessionUser(tokenHash: string): Promise<AuthUser | null>;
  revokeSession(tokenHash: string): Promise<void>;
}

export interface AccountStore {
  update(userId: string, tokenHash: string, fields: UpdateAccountRequest): Promise<AuthUser>;
  changePassword(
    userId: string,
    tokenHash: string,
    input: ChangePasswordRequest,
    replacement: NewSession,
  ): Promise<AuthUser>;
}

export class InvalidCredentialsError extends Error {}
export class InvalidCurrentPasswordError extends Error {}
export class AccountSessionExpiredError extends Error {}

export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super('An account with that email already exists.');
    this.name = 'EmailAlreadyRegisteredError';
  }
}

interface UserRow {
  id: string;
  fullName: string;
  email: string;
  joinedAt: Date;
  passwordHash?: string | null;
}

function publicUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    joinedAt: row.joinedAt.toISOString(),
  };
}

const userColumns = `id, display_name AS "fullName", email, created_at AS "joinedAt"`;

function rethrowAccountWrite(error: unknown): never {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505' &&
    'constraint' in error &&
    (error.constraint === 'users_email_key' || error.constraint === 'users_email_lower_idx')
  ) {
    throw new EmailAlreadyRegisteredError();
  }
  throw error;
}

async function transaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    return rethrowAccountWrite(error);
  } finally {
    client.release();
  }
}

async function lockActiveAccount(client: PoolClient, userId: string, tokenHash: string) {
  // Serialize mutation and session issuance for this user before checking the session again.
  const {
    rows: [user],
  } = await client.query<UserRow>(
    `SELECT ${userColumns}, password_hash AS "passwordHash"
     FROM users WHERE id = $1 FOR NO KEY UPDATE`,
    [userId],
  );
  const active = await client.query(
    `SELECT 1 FROM auth_sessions WHERE user_id = $1 AND token_hash = $2
     AND expires_at > clock_timestamp() FOR UPDATE`,
    [userId, tokenHash],
  );
  if (!user || !active.rowCount) throw new AccountSessionExpiredError();
  return user;
}

async function requireCurrentPassword(password: string, user: UserRow) {
  if (!user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
    throw new InvalidCurrentPasswordError();
  }
}

async function insertSession(
  client: PoolClient,
  userId: string,
  session: NewSession,
  previousTokenHash?: string,
) {
  if (previousTokenHash) {
    await client.query('DELETE FROM auth_sessions WHERE token_hash = $1', [previousTokenHash]);
  }
  // Remove this account's expired sessions while issuing a new one.
  await client.query('DELETE FROM auth_sessions WHERE user_id = $1 AND expires_at <= now()', [
    userId,
  ]);
  await client.query(
    'INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [session.tokenHash, userId, session.expiresAt],
  );
}

export function createPostgresAuthStore(pool: Pool): AuthStore {
  return {
    async registerWithSession(account, session, previousTokenHash) {
      return transaction(pool, async (client) => {
        const { rows } = await client.query<UserRow>(
          `INSERT INTO users (display_name, email, password_hash) VALUES ($1, $2, $3)
           RETURNING ${userColumns}`,
          [account.fullName, account.email, account.passwordHash],
        );
        const user = publicUser(rows[0]);
        await insertProfile(client, user.id);
        await insertSession(client, user.id, session, previousTokenHash);
        return user;
      });
    },
    async findUserByEmail(email) {
      const { rows } = await pool.query<UserRow>(
        `SELECT ${userColumns}, password_hash AS "passwordHash" FROM users WHERE lower(email) = $1`,
        [email],
      );
      const row = rows[0];
      return row ? { ...publicUser(row), passwordHash: row.passwordHash ?? null } : null;
    },
    async createSession(userId, session, previousTokenHash, credentials) {
      await transaction(pool, async (client) => {
        if (credentials) {
          const match = await client.query(
            `SELECT 1 FROM users WHERE id = $1 AND password_hash = $2 AND lower(email) = $3
             FOR NO KEY UPDATE`,
            [userId, credentials.passwordHash, credentials.email],
          );
          // Password verification happened before this transaction. A password or email change
          // must prevent an in-flight login from issuing a session for stale credentials.
          if (!match.rowCount) throw new InvalidCredentialsError();
        }
        await insertSession(client, userId, session, previousTokenHash);
      });
    },
    account: {
      async update(userId, tokenHash, fields) {
        return transaction(pool, async (client) => {
          const user = await lockActiveAccount(client, userId, tokenHash);
          if (fields.email !== undefined)
            await requireCurrentPassword(fields.currentPassword, user);
          const {
            rows: [saved],
          } = await client.query<UserRow>(
            `UPDATE users SET display_name = COALESCE($2, display_name), email = COALESCE($3, email)
             WHERE id = $1 RETURNING ${userColumns}`,
            [userId, fields.fullName ?? null, fields.email ?? null],
          );
          return publicUser(saved);
        });
      },
      async changePassword(userId, tokenHash, input, replacement) {
        return transaction(pool, async (client) => {
          const user = await lockActiveAccount(client, userId, tokenHash);
          await requireCurrentPassword(input.currentPassword, user);
          const passwordHash = await hashPassword(input.newPassword);
          await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
            userId,
            passwordHash,
          ]);
          await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]);
          await insertSession(client, userId, replacement);
          return publicUser(user);
        });
      },
    },
    async findSessionUser(tokenHash) {
      const { rows } = await pool.query<UserRow>(
        `SELECT u.id, u.display_name AS "fullName", u.email, u.created_at AS "joinedAt"
         FROM users u JOIN auth_sessions s ON s.user_id = u.id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [tokenHash],
      );
      return rows[0] ? publicUser(rows[0]) : null;
    },
    async revokeSession(tokenHash) {
      await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
    },
  };
}
