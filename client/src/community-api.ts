import type {
  BlockedUser,
  ConnectionRequest,
  ConnectionResponse,
  ConnectionsResponse,
  InvitePreview,
  InviteResponse,
  LeaderboardRange,
  LeaderboardResponse,
  LeaderboardScope,
  PeopleSearchResponse,
  ProfileResponse,
  UpdateProfileRequest,
} from '@gatorgainz/types';
import { AuthApiError } from './auth-api';

async function request<T>(
  path: string,
  signal: AbortSignal,
  method = 'GET',
  body?: object,
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      ...(method !== 'GET' ? { 'X-GatorGainz-Request': '1' } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new AuthApiError(
      response.status,
      typeof details?.error === 'string' ? details.error : 'Please try again.',
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

const localToday = () => {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

const personPath = (userId: string) => `/api/me/connections/${encodeURIComponent(userId)}`;
export const communityApi = {
  search: (query: string, signal: AbortSignal) =>
    request<PeopleSearchResponse>(`/api/community/people?q=${encodeURIComponent(query)}`, signal),
  connections: (signal: AbortSignal) => request<ConnectionsResponse>('/api/me/connections', signal),
  connect: (target: ConnectionRequest, signal: AbortSignal) =>
    request<ConnectionResponse>('/api/me/connections', signal, 'POST', target),
  accept: (id: string, signal: AbortSignal) =>
    request<ConnectionResponse>(`${personPath(id)}/accept`, signal, 'POST'),
  remove: (id: string, signal: AbortSignal) => request<void>(personPath(id), signal, 'DELETE'),
  blocks: (signal: AbortSignal) => request<{ blocked: BlockedUser[] }>('/api/me/blocks', signal),
  block: (id: string, signal: AbortSignal) =>
    request<void>('/api/me/blocks', signal, 'POST', { userId: id }),
  unblock: (id: string, signal: AbortSignal) =>
    request<void>(`/api/me/blocks/${encodeURIComponent(id)}`, signal, 'DELETE'),
  profile: (signal: AbortSignal) =>
    request<ProfileResponse>(`/api/me/profile?today=${localToday()}`, signal),
  updateProfile: (update: UpdateProfileRequest, signal: AbortSignal) =>
    request<ProfileResponse>(`/api/me/profile?today=${localToday()}`, signal, 'PATCH', update),
  leaderboard: (scope: LeaderboardScope, range: LeaderboardRange, signal: AbortSignal) =>
    request<LeaderboardResponse>(
      `/api/community/leaderboard?scope=${scope}&range=${range}&today=${localToday()}`,
      signal,
    ),
  invite: (signal: AbortSignal) => request<InviteResponse>('/api/me/invite', signal),
  previewInvite: (code: string, signal: AbortSignal) =>
    request<InvitePreview>(`/api/invites/${encodeURIComponent(code)}`, signal),
};

const inviteKey = 'gatorgainz-pending-invite';
const invitePattern = /^[A-Za-z0-9_-]{12,16}$/;

export function captureInviteFromUrl() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('invite');
  if (code === null) return;
  url.searchParams.delete('invite');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  if (invitePattern.test(code)) {
    try {
      window.sessionStorage.setItem(inviteKey, code);
    } catch {
      /* Storage may be disabled. */
    }
  }
}

export function pendingInvite() {
  try {
    const code = window.sessionStorage.getItem(inviteKey);
    return code && invitePattern.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function clearPendingInvite() {
  try {
    window.sessionStorage.removeItem(inviteKey);
  } catch {
    /* Storage may be disabled. */
  }
}
