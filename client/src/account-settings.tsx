import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AuthUser } from '@gatorgainz/types';
import {
  AuthApiError,
  changePassword,
  getAccount,
  getAuthErrorMessage,
  updateAccount,
} from './auth-api';
import './account-settings.css';

type Form = 'name' | 'email' | 'password';
type Feedback = { form: Form; error: boolean; message: string };

function AccountForm({
  name,
  title,
  action,
  pending,
  disabled,
  feedback,
  onSubmit,
  children,
}: {
  name: Form;
  title: string;
  action: string;
  pending: Form | null;
  disabled: boolean;
  feedback: Feedback | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  const message = feedback?.form === name ? feedback : null;
  return (
    <form
      className="account-edit-form"
      onSubmit={onSubmit}
      aria-labelledby={`account-${name}-title`}
    >
      <h3 id={`account-${name}-title`}>{title}</h3>
      <fieldset disabled={disabled || pending !== null}>
        {children}
        <button type="submit" className="primary-button">
          {pending === name ? 'Saving…' : action}
        </button>
      </fieldset>
      {message && (
        <p
          className={message.error ? 'account-error' : 'account-success'}
          role={message.error ? 'alert' : 'status'}
        >
          {message.message}
        </p>
      )}
    </form>
  );
}

export function AccountSettings({
  user,
  onUpdated,
  onSessionExpired,
  onSaving,
  locked,
}: {
  user: AuthUser;
  onUpdated: (user: AuthUser) => void;
  onSessionExpired: () => void;
  onSaving: (saving: boolean) => void;
  locked: boolean;
}) {
  const [name, setName] = useState(user.fullName);
  const [email, setEmail] = useState(user.email);
  const [emailPassword, setEmailPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Form | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const write = useRef<AbortController>(null);
  const confirmInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const read = new AbortController();
    getAccount(read.signal)
      .then((account) => {
        if (read.signal.aborted) return;
        if (account.id !== user.id) return onSessionExpired();
        setName(account.fullName);
        setEmail(account.email);
        onUpdated(account);
        setReady(true);
      })
      .catch((error: unknown) => {
        if (read.signal.aborted) return;
        if (error instanceof AuthApiError && error.status === 401) onSessionExpired();
        else setLoadError(getAuthErrorMessage(error));
      });
    return () => read.abort();
  }, [attempt, onSessionExpired, onUpdated, user.id]);
  useEffect(() => () => write.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>, form: Form) {
    event.preventDefault();
    if (!ready || locked || write.current) return;
    if (form === 'password' && newPassword !== confirmPassword) {
      setFeedback({ form, error: true, message: 'Your new passwords do not match.' });
      confirmInput.current?.focus();
      return;
    }
    const controller = new AbortController();
    write.current = controller;
    setPending(form);
    setFeedback(null);
    onSaving(true);
    try {
      const saved =
        form === 'password'
          ? await changePassword({ currentPassword, newPassword }, controller.signal)
          : await updateAccount(
              form === 'name' ? { fullName: name } : { email, currentPassword: emailPassword },
              controller.signal,
            );
      if (controller.signal.aborted) return;
      if (saved.id !== user.id) return onSessionExpired();
      onUpdated(saved);
      if (form === 'name') {
        setName(saved.fullName);
      } else if (form === 'email') {
        setEmail(saved.email);
        setEmailPassword('');
      } else {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setEmailPassword('');
      }
      const messages = {
        name: 'Name updated.',
        email: 'Email updated.',
        password: 'Password changed. Other sessions have been signed out.',
      };
      setFeedback({ form, error: false, message: messages[form] });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AuthApiError && error.status === 401) onSessionExpired();
      else setFeedback({ form, error: true, message: getAuthErrorMessage(error) });
    } finally {
      write.current = null;
      if (!controller.signal.aborted) {
        setPending(null);
        onSaving(false);
      }
    }
  }

  const disabled = !ready || locked;
  return (
    <section className="card account-settings" aria-labelledby="account-settings-title">
      <h2 id="account-settings-title" className="section-title">
        Account settings
      </h2>
      {loadError ? (
        <div className="account-load-error">
          <p className="account-error" role="alert">
            {loadError}
          </p>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setLoadError('');
              setAttempt((value) => value + 1);
            }}
          >
            Retry account
          </button>
        </div>
      ) : (
        !ready && (
          <p className="account-help" role="status">
            Loading account…
          </p>
        )
      )}
      <div className="account-forms">
        <AccountForm
          name="name"
          title="Change name"
          action="Save name"
          pending={pending}
          disabled={disabled}
          feedback={feedback}
          onSubmit={(event) => void submit(event, 'name')}
        >
          <label>
            Full name
            <input
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        </AccountForm>
        <AccountForm
          name="email"
          title="Change email"
          action="Save email"
          pending={pending}
          disabled={disabled}
          feedback={feedback}
          onSubmit={(event) => void submit(event, 'email')}
        >
          <label>
            Email address
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Current password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={emailPassword}
              onChange={(event) => setEmailPassword(event.target.value)}
            />
          </label>
        </AccountForm>
        <AccountForm
          name="password"
          title="Change password"
          action="Save password"
          pending={pending}
          disabled={disabled}
          feedback={feedback}
          onSubmit={(event) => void submit(event, 'password')}
        >
          <label>
            Current password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </label>
          <label>
            New password
            <input
              type="password"
              autoComplete="new-password"
              required
              value={newPassword}
              aria-describedby="account-password-help"
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </label>
          <p id="account-password-help" className="account-help">
            Use at least 15 characters and at most 72 UTF-8 bytes.
          </p>
          <label>
            Confirm new password
            <input
              ref={confirmInput}
              type="password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </label>
        </AccountForm>
      </div>
    </section>
  );
}
