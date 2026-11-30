import { Router, type Response } from 'express';
import type { AuthResponse, AuthUser, UpdateAccountRequest } from '@gatorgainz/types';
import { isValidNewPassword, PASSWORD_MAX_BYTES } from '../auth/passwords';
import {
  createCredentialLimiter,
  newSession,
  presentedTokenHash,
  requireJson,
  writeSessionCookie,
  type AuthOptions,
} from '../auth/routes';
import {
  AccountSessionExpiredError,
  EmailAlreadyRegisteredError,
  InvalidCurrentPasswordError,
  type AccountStore,
} from '../auth/store';
import { normalizedEmail, normalizedName, objectBody } from '../auth/validation';

function usableCurrentPassword(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_BYTES
  );
}

function parseAccountFields(input: unknown): UpdateAccountRequest | { error: string } {
  const body = objectBody(input);
  if (!body) return { error: 'Send account changes as a JSON object.' };
  const changesEmail = Object.hasOwn(body, 'email');
  const allowed = changesEmail ? ['fullName', 'email', 'currentPassword'] : ['fullName'];
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    return {
      error:
        'Only the name and email can be changed. Send the current password with an email update.',
    };
  }
  const fullName = Object.hasOwn(body, 'fullName') ? normalizedName(body.fullName) : undefined;
  if (fullName === null) return { error: 'Enter a name of 1–80 characters.' };
  if (!changesEmail) return fullName ? { fullName } : { error: 'Send a name or email to update.' };
  const email = normalizedEmail(body.email);
  if (!email) return { error: 'Enter a valid email address.' };
  if (!usableCurrentPassword(body.currentPassword))
    return { error: 'Enter your current password.' };
  return { fullName, email, currentPassword: body.currentPassword };
}

function sendAccountError(response: Response, error: unknown) {
  if (error instanceof AccountSessionExpiredError) {
    response.status(401).json({ error: 'Please sign in to continue.' });
  } else if (error instanceof InvalidCurrentPasswordError) {
    response.status(403).json({ error: 'Current password is incorrect.' });
  } else if (error instanceof EmailAlreadyRegisteredError) {
    response.status(409).json({ error: 'An account with that email already exists.' });
  } else {
    // Database errors can contain query values. Account writes only log the operation failure.
    console.error('Account write failed.');
    response.status(500).json({ error: 'Unable to save the account change. Please try again.' });
  }
}

/** Mounted after the private route session and request verification middleware. */
export function createAccountRouter(store: AccountStore | undefined, options: AuthOptions) {
  const router = Router();
  const account = (response: Response) => response.locals.user as AuthUser;

  router.get('/', (_request, response) => {
    response.json({ user: account(response) } satisfies AuthResponse);
  });

  if (!store) {
    router.use((_request, response) => {
      response.status(503).json({ error: 'Account changes are unavailable.' });
    });
    return router;
  }

  const limitSensitive = createCredentialLimiter(
    options.authRateLimits?.sensitiveMax ?? 10,
    'Too many account verification attempts. Try again later.',
    (_request, response) => account(response).id,
  );

  router.patch(
    '/',
    requireJson,
    (request, response, next) => {
      const body = objectBody(request.body);
      return body && Object.hasOwn(body, 'email')
        ? limitSensitive(request, response, next)
        : next();
    },
    async (request, response) => {
      const fields = parseAccountFields(request.body);
      if ('error' in fields) {
        response.status(400).json(fields);
        return;
      }
      const tokenHash = presentedTokenHash(request);
      if (!tokenHash) return sendAccountError(response, new AccountSessionExpiredError());
      try {
        const user = await store.update(account(response).id, tokenHash, fields);
        response.json({ user } satisfies AuthResponse);
      } catch (error) {
        sendAccountError(response, error);
      }
    },
  );

  router.post('/password', requireJson, limitSensitive, async (request, response) => {
    const body = objectBody(request.body);
    if (
      !body ||
      Object.keys(body).some((key) => !['currentPassword', 'newPassword'].includes(key))
    ) {
      response.status(400).json({ error: 'Send only the current password and new password.' });
      return;
    }
    const { currentPassword, newPassword } = body;
    if (!usableCurrentPassword(currentPassword)) {
      response.status(400).json({ error: 'Enter your current password.' });
      return;
    }
    if (typeof newPassword !== 'string' || !isValidNewPassword(newPassword)) {
      response.status(400).json({
        error: 'Use a new password of at least 15 characters and at most 72 UTF-8 bytes.',
      });
      return;
    }
    const tokenHash = presentedTokenHash(request);
    if (!tokenHash) return sendAccountError(response, new AccountSessionExpiredError());
    try {
      const session = newSession();
      const user = await store.changePassword(
        account(response).id,
        tokenHash,
        { currentPassword, newPassword },
        session.record,
      );
      writeSessionCookie(response, session, options.secureCookies);
      response.json({ user } satisfies AuthResponse);
    } catch (error) {
      sendAccountError(response, error);
    }
  });

  return router;
}
