import request from 'supertest';
import { createApp } from '../src/app';
import { hashSessionToken } from '../src/auth/routes';
import { createPostgresAuthStore } from '../src/auth/store';
import { createPostgresStore } from '../src/data/postgres-store';
import {
  createTestDatabase,
  describePostgres,
  login,
  logout,
  register,
  sessionCookie,
  testPassword,
  type App,
} from './helpers/postgres-app';

const accountPath = '/api/me/account';
const passwordPath = accountPath + '/password';
const header = { 'X-GatorGainz-Request': '1' };
const newPassword = 'fresh password only for this test';

function read(app: App, cookie = '') {
  return request(app).get(accountPath).set('Cookie', cookie);
}

function patch(app: App, cookie: string, body: object) {
  return request(app).patch(accountPath).set(header).set('Cookie', cookie).send(body);
}

function change(app: App, cookie: string, currentPassword = testPassword) {
  return request(app)
    .post(passwordPath)
    .set(header)
    .set('Cookie', cookie)
    .send({ currentPassword, newPassword });
}

function loginRequest(app: App, email: string, password = testPassword) {
  return request(app).post('/api/auth/login').set(header).send({ email, password });
}

function expectPublicAccount(
  body: unknown,
  expected: { id: string; fullName: string; email: string; joinedAt?: string },
) {
  expect(body).toEqual({
    user: { ...expected, joinedAt: expected.joinedAt ?? expect.any(String) },
  });
}

describePostgres('PostgreSQL account management (SCRUM-78)', () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let app: App;
  beforeAll(async () => {
    db = await createTestDatabase('gg_account_test');
    app = db.startApi(db.pool);
  }, 30000);
  beforeEach(() => db.reset());
  afterAll(() => db?.close());

  it('normalizes and saves a combined update, and shares the result with auth and the display name query', async () => {
    const a = await register(app, 'Alpha');
    const b = await register(app, 'Bravo');
    const initial = await read(app, a.cookie).expect(200).expect('Cache-Control', 'no-store');
    expectPublicAccount(initial.body, { id: a.id, fullName: 'Alpha', email: a.email });
    const expected = {
      ...initial.body.user,
      fullName: 'Alpha Updated',
      email: 'updated@example.test',
    };
    const updated = await patch(app, a.cookie, {
      fullName: '  Alpha Updated  ',
      email: '  UPDATED@Example.Test  ',
      currentPassword: testPassword,
    })
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expectPublicAccount(updated.body, expected);
    await request(app).get('/api/auth/me').set('Cookie', a.cookie).expect(200, { user: expected });
    const preview = await request(app).get('/api/users').expect(200);
    expect(preview.body).toContainEqual({ id: a.id, displayName: expected.fullName });
    expectPublicAccount((await read(app, b.cookie).expect(200)).body, {
      id: b.id,
      fullName: 'Bravo',
      email: b.email,
    });
    await logout(app, a.cookie);
    const restarted = db.startApi();
    await loginRequest(restarted, a.email).expect(401);
    const retained = await login(restarted, ' UPDATED@EXAMPLE.TEST ');
    await read(restarted, retained).expect(200, { user: expected });
  });

  it('rejects a duplicate email atomically and lets only one concurrent claimant own a normalized address', async () => {
    const a = await register(app, 'Alpha');
    const b = await register(app, 'Bravo');
    const original = (await read(app, a.cookie).expect(200)).body;
    await patch(app, a.cookie, {
      fullName: 'Should not save',
      email: ' ' + b.email.toUpperCase() + ' ',
      currentPassword: testPassword,
    }).expect(409);
    await read(app, a.cookie).expect(200, original);
    const attempts = await Promise.all([
      patch(app, a.cookie, {
        fullName: 'Winner A',
        email: ' CLAIM@EXAMPLE.TEST ',
        currentPassword: testPassword,
      }),
      patch(app, b.cookie, {
        fullName: 'Winner B',
        email: 'claim@example.test',
        currentPassword: testPassword,
      }),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { rows } = await db.pool.query('SELECT id, email FROM users WHERE lower(email) = $1', [
      'claim@example.test',
    ]);
    const winner = attempts.find(({ status }) => status === 200)!.body.user;
    expect(rows).toEqual([{ id: winner.id, email: 'claim@example.test' }]);
    if (winner.id === b.id) await read(app, a.cookie).expect(200, original);
    else
      expectPublicAccount((await read(app, b.cookie).expect(200)).body, {
        id: b.id,
        fullName: 'Bravo',
        email: b.email,
      });
  });

  it('rejects invalid bodies, protected fields, foreign origins, and unauthenticated sessions', async () => {
    const a = await register(app, 'Alpha');
    const original = (await read(app, a.cookie).expect(200)).body;
    for (const body of [
      {},
      [],
      { fullName: ' ' },
      { fullName: 'x'.repeat(81) },
      { fullName: 'Bad\u0000name' },
      { email: 'foo' },
      { email: 'valid@example.test' },
      { fullName: 'Wrong', currentPassword: testPassword },
      ...['id', 'userId', 'joinedAt', 'passwordHash', 'session'].map((key) => ({
        fullName: 'Wrong',
        [key]: a.id,
      })),
    ]) {
      await patch(app, a.cookie, body).expect(400);
    }
    for (const body of [
      { currentPassword: testPassword, newPassword: 'short' },
      { currentPassword: testPassword, newPassword: 'é'.repeat(37) },
      { currentPassword: testPassword, newPassword, userId: a.id },
    ]) {
      await request(app)
        .post(passwordPath)
        .set(header)
        .set('Cookie', a.cookie)
        .send(body)
        .expect(400);
    }
    await request(app)
      .patch(accountPath)
      .set('Cookie', a.cookie)
      .send({ fullName: 'Wrong' })
      .expect(403);
    await request(app)
      .post(passwordPath)
      .set(header)
      .set('Cookie', a.cookie)
      .set('Origin', 'https://other.example.test')
      .send({ currentPassword: testPassword, newPassword })
      .expect(403);
    await request(app)
      .patch(accountPath)
      .set(header)
      .set('Cookie', a.cookie)
      .type('text')
      .send('not JSON')
      .expect(415);
    await read(app, a.cookie).expect(200, original);

    const revoked = await login(app, a.email);
    await logout(app, revoked);
    const expired = await login(app, a.email);
    await db.pool.query(
      "UPDATE auth_sessions SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE token_hash = $1",
      [hashSessionToken(expired.split('=')[1])],
    );
    for (const cookie of ['', expired, revoked]) {
      await read(app, cookie).expect(401);
      await patch(app, cookie, { fullName: 'Wrong' }).expect(401);
      await change(app, cookie).expect(401);
    }
    await read(app, a.cookie).expect(200, original);
  });

  it('blocks incorrect passwords and throttles repeated verification attempts across the sensitive forms', async () => {
    const limited = db.startApi(db.newPool(), { authRateLimits: { sensitiveMax: 2 } });
    const a = await register(limited, 'Alpha');
    const b = await register(limited, 'Bravo');
    const original = (await read(limited, a.cookie).expect(200)).body;
    const error = { error: 'Current password is incorrect.' };
    await patch(limited, a.cookie, {
      fullName: 'Wrong',
      email: 'valid@example.test',
      currentPassword: 'wrong',
    }).expect(403, error);
    await change(limited, a.cookie, 'wrong').expect(403, error);
    const secondSession = await login(limited, a.email);
    await change(limited, secondSession).expect(429);
    await read(limited, a.cookie).expect(200, original);
    await loginRequest(limited, a.email).expect(200);
    await loginRequest(limited, a.email, newPassword).expect(401);
    await patch(limited, a.cookie, { fullName: 'Name still editable' }).expect(200);
    await patch(limited, b.cookie, {
      email: 'bravo-new@example.test',
      currentPassword: testPassword,
    }).expect(200);
  });

  it('rotates the current session, revokes other sessions, and accepts only the replacement password', async () => {
    const secure = db.startApi(db.newPool(), { secureCookies: true });
    const a = await register(secure, 'Alpha');
    const b = await register(secure, 'Bravo');
    const secondBrowser = await login(secure, a.email);
    const before = (await read(secure, a.cookie).expect(200)).body;
    const updated = await change(secure, a.cookie)
      .expect(200, before)
      .expect('Cache-Control', 'no-store');
    const replacement = sessionCookie(updated);
    expect(replacement).not.toBe(a.cookie);
    expect(updated.headers['set-cookie'][0]).toMatch(/Path=\/.*HttpOnly.*Secure.*SameSite=Lax/);
    await read(secure, replacement).expect(200, before);
    await read(secure, a.cookie).expect(401);
    await read(secure, secondBrowser).expect(401);
    await read(secure, b.cookie).expect(200);
    const after = db.startApi();
    await loginRequest(after, a.email).expect(401);
    await read(after, await login(after, a.email, newPassword)).expect(200, before);
  });

  it('rolls back password and session changes if a replacement cannot be stored', async () => {
    const a = await register(app, 'Alpha');
    const secondBrowser = await login(app, a.email);
    const { rows: before } = await db.pool.query(
      'SELECT token_hash FROM auth_sessions ORDER BY token_hash',
    );
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    await db.pool.query(`
      CREATE FUNCTION deny_replacement() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'synthetic internal detail'; END $$;
      CREATE TRIGGER deny_replacement BEFORE INSERT ON auth_sessions
        FOR EACH ROW EXECUTE FUNCTION deny_replacement();
    `);
    try {
      const failed = await change(app, a.cookie).expect(500, {
        error: 'Unable to save the account change. Please try again.',
      });
      expect(failed.headers['set-cookie']).toBeUndefined();
      expect(log.mock.calls).toEqual([['Account write failed.']]);
      await read(app, a.cookie).expect(200);
      await read(app, secondBrowser).expect(200);
      expect(
        (await db.pool.query('SELECT token_hash FROM auth_sessions ORDER BY token_hash')).rows,
      ).toEqual(before);
    } finally {
      log.mockRestore();
      await db.pool.query(
        'DROP TRIGGER deny_replacement ON auth_sessions; DROP FUNCTION deny_replacement();',
      );
    }
    await loginRequest(app, a.email).expect(200);
    await loginRequest(app, a.email, newPassword).expect(401);
  });

  it('rejects an in-flight login whose already-verified password was replaced before session issuance', async () => {
    const a = await register(app, 'Alpha');
    const store = createPostgresAuthStore(db.pool);
    let reached!: () => void;
    let resume!: () => void;
    const checked = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const delayed = createApp(createPostgresStore(db.pool), {
      authStore: {
        ...store,
        async createSession(...args) {
          reached();
          await wait;
          return store.createSession(...args);
        },
      },
    });
    const staleLogin = loginRequest(delayed, a.email).then((response) => response);
    try {
      await checked;
      await change(app, a.cookie).expect(200);
    } finally {
      resume();
    }
    const stale = await staleLogin;
    expect(stale.status).toBe(401);
    expect(stale.headers['set-cookie']).toBeUndefined();
  });
});
