import type { CreateGoalRequest, UpdateGoalRequest } from '@gatorgainz/types';
import { isCalendarDate } from './history-query';

const WRITABLE_FIELDS = new Set(['title', 'targetWorkouts', 'startDate', 'targetDate']);
const MAX_TITLE_LENGTH = 160;
const MAX_TARGET_WORKOUTS = 2_147_483_647;

export const GOAL_DATE_RANGE_ERROR = 'startDate must be on or before targetDate.';

export function parseGoalUpdate(body: unknown): { fields: UpdateGoalRequest } | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { error: 'Send the goal as a JSON object.' };
  }
  const input = body as Record<string, unknown>;
  const keys = Object.keys(input);
  if (keys.length === 0) return { error: 'Send at least one writable goal field.' };
  if (keys.some((key) => !WRITABLE_FIELDS.has(key))) {
    return { error: 'Only title, targetWorkouts, startDate, and targetDate are writable.' };
  }

  const fields: UpdateGoalRequest = {};
  if (Object.hasOwn(input, 'title')) {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || Array.from(title).length > MAX_TITLE_LENGTH || title.includes('\0')) {
      return { error: `Enter a goal title of 1 to ${MAX_TITLE_LENGTH} characters without nulls.` };
    }
    fields.title = title;
  }
  if (Object.hasOwn(input, 'targetWorkouts')) {
    const count = input.targetWorkouts;
    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_TARGET_WORKOUTS
    ) {
      return { error: `targetWorkouts must be a whole number from 1 to ${MAX_TARGET_WORKOUTS}.` };
    }
    fields.targetWorkouts = count;
  }
  for (const field of ['startDate', 'targetDate'] as const) {
    if (!Object.hasOwn(input, field)) continue;
    const date = input[field];
    // PostgreSQL dates have no year zero.
    if (typeof date !== 'string' || date.startsWith('0000-') || !isCalendarDate(date)) {
      return { error: `${field} must be a real date in YYYY-MM-DD format.` };
    }
    fields[field] = date;
  }
  return { fields };
}

export function parseNewGoal(body: unknown): { fields: CreateGoalRequest } | { error: string } {
  const parsed = parseGoalUpdate(body);
  if ('error' in parsed) return parsed;
  const { title, targetWorkouts, startDate, targetDate } = parsed.fields;
  if (
    title === undefined ||
    targetWorkouts === undefined ||
    startDate === undefined ||
    targetDate === undefined
  ) {
    return { error: 'Send title, targetWorkouts, startDate, and targetDate to create a goal.' };
  }
  if (startDate > targetDate) return { error: GOAL_DATE_RANGE_ERROR };
  return { fields: { title, targetWorkouts, startDate, targetDate } };
}
