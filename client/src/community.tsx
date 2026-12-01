import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type {
  LeaderboardRange,
  LeaderboardScope,
  PersonCard,
  Profile,
  ProfileVisibility,
} from '@gatorgainz/types';
import { AuthApiError } from './auth-api';
import { clearPendingInvite, communityApi, pendingInvite } from './community-api';
import './community.css';

function errorMessage(error: unknown) {
  return error instanceof AuthApiError ? error.message : 'Check your connection and try again.';
}

type Load<T> = (signal: AbortSignal) => Promise<T>;

/** A response belongs to its exact request, so old results are hidden even during a debounce. */
export function useCommunityResource<T>(
  load: Load<T> | null,
  expire: () => void,
  revision = 0,
  delay = 0,
) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    load: Load<T>;
    revision: number;
    attempt: number;
    value?: T;
    error?: string;
  } | null>(null);
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      load(controller.signal)
        .then((value) => {
          if (!controller.signal.aborted) setResult({ load, revision, attempt, value });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          if (error instanceof AuthApiError && error.status === 401) expire();
          else setResult({ load, revision, attempt, error: errorMessage(error) });
        });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, delay, expire, load, revision]);
  const current =
    result?.load === load && result.revision === revision && result.attempt === attempt
      ? result
      : null;
  return {
    value: current?.value,
    error: current?.error,
    loading: Boolean(load && !current),
    retry: () => setAttempt((value) => value + 1),
  };
}

export function CommunityLoadState({
  loading,
  error,
  retry,
  label,
}: {
  loading: boolean;
  error?: string;
  retry: () => void;
  label: string;
}) {
  if (error)
    return (
      <div className="community-feedback">
        <p role="alert">
          Could not load {label}. {error}
        </p>
        <button className="secondary-button" type="button" onClick={retry}>
          Try again
        </button>
      </div>
    );
  return loading ? (
    <p className="community-note" role="status">
      Loading {label}…
    </p>
  ) : null;
}

function Person({
  person,
  children,
}: {
  person: Pick<PersonCard, 'fullName' | 'handle'>;
  children?: ReactNode;
}) {
  const initials = person.fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
  return (
    <li className="community-person">
      <div className="avatar avatar-green" aria-hidden="true">
        {initials}
      </div>
      <div className="community-person-name">
        <strong>{person.fullName}</strong>
        <span>@{person.handle}</span>
      </div>
      {children && <div className="community-actions">{children}</div>}
    </li>
  );
}

function ProfileEditor({
  profile,
  save,
  close,
  busy,
}: {
  profile: Profile;
  save: (handle: string, visibility: ProfileVisibility) => void;
  close: () => void;
  busy: boolean;
}) {
  const [handle, setHandle] = useState(profile.handle);
  const [visibility, setVisibility] = useState(profile.visibility);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save(handle, visibility);
  }
  return (
    <form className="community-profile-form" onSubmit={submit}>
      <label>
        Username
        <input
          value={handle}
          onChange={(event) => setHandle(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          maxLength={25}
          required
          disabled={busy}
        />
      </label>
      <div className="community-field">
        <label htmlFor="community-visibility">Profile visibility</label>
        <select
          id="community-visibility"
          value={visibility}
          disabled={busy}
          onChange={(event) =>
            setVisibility(event.target.value === 'public' ? 'public' : 'private')
          }
        >
          <option value="public">Public</option>
          <option value="private">Private</option>
        </select>
      </div>
      <p className="community-note">
        Public athletes can be found by name or username. Private athletes can share an invite link.
      </p>
      <div className="community-actions">
        <button type="submit" className="primary-button" disabled={busy}>
          Save Community profile
        </button>
        <button type="button" className="secondary-button" onClick={close} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const ranges: [LeaderboardRange, string][] = [
  ['week', '7 days'],
  ['month', '30 days'],
  ['all', 'All time'],
];
const groups = [
  ['incoming', 'Incoming requests'],
  ['outgoing', 'Outgoing requests'],
  ['connected', 'Connected'],
] as const;

export type CommunityEntryPoint = 'connections' | 'search' | 'invite';

export function Community({
  entryPoint,
  onBack,
  onSessionExpired,
}: {
  entryPoint: CommunityEntryPoint;
  onBack: () => void;
  onSessionExpired: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const [profileRevision, setProfileRevision] = useState(0);
  const [showSearch, setShowSearch] = useState(entryPoint === 'search');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [showInvite, setShowInvite] = useState(entryPoint === 'invite');
  const [invite, setInvite] = useState(pendingInvite);
  const [scope, setScope] = useState<LeaderboardScope>('global');
  const [range, setRange] = useState<LeaderboardRange>('week');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const action = useRef<AbortController>(null);
  useEffect(() => () => action.current?.abort(), []);

  const requestSearch = useCallback(
    (signal: AbortSignal) => communityApi.search(query.trim(), signal),
    [query],
  );
  const requestBoard = useCallback(
    (signal: AbortSignal) => communityApi.leaderboard(scope, range, signal),
    [scope, range],
  );
  const requestInvite = useCallback(
    (signal: AbortSignal) => communityApi.previewInvite(invite ?? '', signal),
    [invite],
  );
  const validSearch = query.trim().replace(/^@/, '').length >= 2;
  const search = useCommunityResource(
    showSearch && validSearch ? requestSearch : null,
    onSessionExpired,
    revision,
    250,
  );
  const connections = useCommunityResource(communityApi.connections, onSessionExpired, revision);
  const profile = useCommunityResource(communityApi.profile, onSessionExpired, profileRevision);
  const board = useCommunityResource(requestBoard, onSessionExpired, revision);
  const blocked = useCommunityResource(communityApi.blocks, onSessionExpired, revision);
  const ownInvite = useCommunityResource(showInvite ? communityApi.invite : null, onSessionExpired);
  const invitedBy = useCommunityResource(invite ? requestInvite : null, onSessionExpired);
  const peopleByStatus = connections.value;

  async function run(
    work: (signal: AbortSignal) => Promise<unknown>,
    message: string,
    done?: () => void,
  ) {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    setFeedback(null);
    try {
      await work(controller.signal);
      if (controller.signal.aborted) return;
      done?.();
      setFeedback({ message, error: false });
      setRevision((n) => n + 1);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AuthApiError && error.status === 401) onSessionExpired();
      else setFeedback({ message: errorMessage(error), error: true });
    } finally {
      action.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function dismissInvite() {
    clearPendingInvite();
    setInvite(null);
  }

  function personActions(person: PersonCard) {
    const { userId, handle, fullName, connection } = person;
    const remove = (label: string, message: string) => (
      <button
        type="button"
        className="secondary-button"
        disabled={busy}
        aria-label={`${label} ${fullName}`}
        onClick={() => void run((signal) => communityApi.remove(userId, signal), message)}
      >
        {label}
      </button>
    );
    return (
      <>
        {connection === 'none' && (
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            aria-label={`Connect with ${fullName}`}
            onClick={() =>
              void run((signal) => communityApi.connect({ handle }, signal), 'Connection updated.')
            }
          >
            Connect
          </button>
        )}
        {connection === 'incoming' && (
          <>
            <button
              className="primary-button"
              type="button"
              disabled={busy}
              aria-label={`Accept ${fullName}`}
              onClick={() =>
                void run((signal) => communityApi.accept(userId, signal), 'Request accepted.')
              }
            >
              Accept
            </button>
            {remove('Decline', 'Request declined.')}
          </>
        )}
        {connection === 'outgoing' && (
          <>
            <span className="community-note">Request sent</span>
            {remove('Cancel request to', 'Request cancelled.')}
          </>
        )}
        {connection === 'connected' && (
          <>
            <span className="community-note">Connected</span>
            {remove('Remove', 'Connection removed.')}
          </>
        )}
        <button
          className="secondary-button"
          type="button"
          disabled={busy}
          aria-label={`Block ${fullName}`}
          onClick={() => {
            if (window.confirm(`Block ${fullName} and remove any connection?`)) {
              void run((signal) => communityApi.block(userId, signal), 'Account blocked.');
            }
          }}
        >
          Block
        </button>
      </>
    );
  }

  return (
    <div className="page community-page">
      <button className="secondary-button community-back" type="button" onClick={onBack}>
        Back to Community board
      </button>
      <div className="welcome-row">
        <div>
          <h1 className="page-title">Manage Community</h1>
          <p className="page-subtitle">Find athletes and train together.</p>
        </div>
        <button
          className="primary-button community-search-toggle"
          type="button"
          aria-expanded={showSearch}
          onClick={() => setShowSearch((visible) => !visible)}
        >
          {showSearch ? 'Close search' : 'Find people'}
        </button>
      </div>
      {feedback && (
        <p className="community-feedback" role={feedback.error ? 'alert' : 'status'}>
          {feedback.message}
        </p>
      )}
      {invite && (
        <section className="card community-card" aria-label="Connection invite">
          <CommunityLoadState {...invitedBy} label="invite" />
          {invitedBy.value && (
            <div className="community-actions">
              <span>Connect with {invitedBy.value.fullName}?</span>
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() =>
                  void run(
                    (signal) => communityApi.connect({ inviteCode: invite }, signal),
                    'Connection added.',
                    dismissInvite,
                  )
                }
              >
                Accept invite
              </button>
            </div>
          )}
          <button
            className="secondary-button"
            type="button"
            onClick={dismissInvite}
            disabled={busy}
          >
            Dismiss invite
          </button>
        </section>
      )}
      {showSearch && (
        <section className="card community-card" aria-labelledby="find-athletes">
          <h2 id="find-athletes" className="section-title">
            Find athletes
          </h2>
          <label className="community-search-label">
            Search people
            <input
              autoFocus
              maxLength={41}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name or @username"
            />
          </label>
          {!validSearch && <p className="community-note">Enter at least two characters.</p>}
          <CommunityLoadState {...search} label="people" />
          {search.value &&
            (search.value.people.length ? (
              <ul className="community-people">
                {search.value.people.map((person) => (
                  <Person person={person} key={person.userId}>
                    {personActions(person)}
                  </Person>
                ))}
              </ul>
            ) : (
              <p className="community-note" role="status">
                No athletes match your search.
              </p>
            ))}
        </section>
      )}
      <section className="card community-card" aria-labelledby="connections-title">
        <div className="card-head">
          <h2 id="connections-title" className="section-title">
            Connections
          </h2>
          <button
            className="secondary-button"
            type="button"
            onClick={() => setRevision((n) => n + 1)}
            disabled={busy || connections.loading}
          >
            Refresh connections
          </button>
        </div>
        <CommunityLoadState {...connections} label="connections" />
        {peopleByStatus &&
          groups.map(([group, label]) => (
            <section className="community-group" aria-label={label} key={group}>
              <h3>{label}</h3>
              {peopleByStatus[group].length ? (
                <ul className="community-people">
                  {peopleByStatus[group].map((person) => (
                    <Person person={person} key={person.userId}>
                      {personActions(person)}
                    </Person>
                  ))}
                </ul>
              ) : (
                <p className="community-note">None yet.</p>
              )}
            </section>
          ))}
      </section>
      <div className="community-grid">
        <section className="card community-card" aria-labelledby="community-board">
          <h2 id="community-board" className="section-title">
            Leaderboard
          </h2>
          <div className="community-filters">
            <div className="community-field">
              <label htmlFor="community-scope">Who</label>
              <select
                id="community-scope"
                value={scope}
                onChange={(event) =>
                  setScope(event.target.value === 'connections' ? 'connections' : 'global')
                }
              >
                <option value="global">Everyone</option>
                <option value="connections">Connections</option>
              </select>
            </div>
            <div className="community-field">
              <label htmlFor="community-range">Time range</label>
              <select
                id="community-range"
                value={range}
                onChange={(event) => setRange(event.target.value as LeaderboardRange)}
              >
                {ranges.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <CommunityLoadState {...board} label="leaderboard" />
          {board.value && (
            <ul className="community-people">
              {board.value.entries.map((entry) => (
                <Person person={entry} key={entry.userId}>
                  <span className="community-note">
                    #{entry.rank} · {entry.points.toLocaleString()} pts{entry.isYou ? ' · You' : ''}
                  </span>
                </Person>
              ))}
            </ul>
          )}
        </section>
        <section className="card community-card" aria-labelledby="community-profile">
          <h2 id="community-profile" className="section-title">
            Community profile
          </h2>
          <CommunityLoadState {...profile} label="profile" />
          {profile.value && (
            <>
              <p className="community-note">
                @{profile.value.profile.handle} ·{' '}
                {profile.value.profile.visibility === 'public' ? 'Public' : 'Private'}
              </p>
              <div className="community-actions">
                {!editing && (
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => setEditing(true)}
                    disabled={busy}
                  >
                    Edit Community profile
                  </button>
                )}
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setShowInvite((visible) => !visible)}
                >
                  {showInvite ? 'Hide invite link' : 'Show invite link'}
                </button>
              </div>
              {editing && (
                <ProfileEditor
                  profile={profile.value.profile}
                  busy={busy}
                  close={() => setEditing(false)}
                  save={(handle, visibility) =>
                    void run(
                      (signal) => communityApi.updateProfile({ handle, visibility }, signal),
                      'Community profile saved.',
                      () => {
                        setEditing(false);
                        setProfileRevision((n) => n + 1);
                      },
                    )
                  }
                />
              )}
              {showInvite && (
                <>
                  <CommunityLoadState {...ownInvite} label="invite link" />
                  {ownInvite.value && (
                    <label className="community-search-label">
                      Invite link
                      <input
                        readOnly
                        value={`${window.location.origin}/?invite=${ownInvite.value.inviteCode}`}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                    </label>
                  )}
                </>
              )}
            </>
          )}
          <h3 className="community-group">Blocked athletes</h3>
          <CommunityLoadState {...blocked} label="blocked athletes" />
          {blocked.value && !blocked.value.blocked.length && (
            <p className="community-note">None yet.</p>
          )}
          {blocked.value?.blocked?.length ? (
            <ul className="community-people">
              {blocked.value.blocked.map((person) => (
                <Person person={person} key={person.userId}>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    aria-label={`Unblock ${person.fullName}`}
                    onClick={() =>
                      void run(
                        (signal) => communityApi.unblock(person.userId, signal),
                        'Account unblocked.',
                      )
                    }
                  >
                    Unblock
                  </button>
                </Person>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    </div>
  );
}
