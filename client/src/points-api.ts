import type { PointsResponse } from '@gatorgainz/types';

export async function getPoints(signal: AbortSignal): Promise<PointsResponse | null> {
  const response = await fetch('/api/me/points', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Could not load your XP.');
  return response.json();
}
