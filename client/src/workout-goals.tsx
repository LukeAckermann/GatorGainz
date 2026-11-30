import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import type { CreateGoalRequest, Goal } from '@gatorgainz/types';
import { deleteGoal, GoalApiError, listGoals, saveGoal } from './goal-api';
import './workout-goals.css';

type GoalFields = Record<keyof CreateGoalRequest, string>;
type FieldErrors = Partial<GoalFields>;
type GoalAction = { type: 'form'; goal?: Goal } | { type: 'delete'; goal: Goal };
type GoalList =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; goals: Goal[]; refreshError?: string };

const fields = [
  { name: 'title', label: 'Goal title', type: 'text' },
  { name: 'targetWorkouts', label: 'Target workouts', type: 'number' },
  { name: 'startDate', label: 'Start date', type: 'date' },
  { name: 'targetDate', label: 'Target date', type: 'date' },
] as const;
const MAX_TARGET = 2_147_483_647;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validate(fields: GoalFields) {
  const errors: FieldErrors = {};
  const title = fields.title.trim();
  const targetWorkouts = Number(fields.targetWorkouts);
  if (!title || Array.from(title).length > 160 || title.includes('\0')) {
    errors.title = 'Enter a title from 1 to 160 characters.';
  }
  if (!/^\d+$/.test(fields.targetWorkouts) || targetWorkouts < 1 || targetWorkouts > MAX_TARGET) {
    errors.targetWorkouts = 'Enter a whole number from 1 to 2,147,483,647.';
  }
  if (!calendarDate(fields.startDate)) errors.startDate = 'Enter a valid start date.';
  if (!calendarDate(fields.targetDate)) {
    errors.targetDate = 'Enter a valid target date.';
  } else if (!errors.startDate && fields.startDate > fields.targetDate) {
    errors.targetDate = 'Target date must be on or after the start date.';
  }
  return {
    errors,
    goal: { title, targetWorkouts, startDate: fields.startDate, targetDate: fields.targetDate },
  };
}

function GoalForm({
  goal,
  pending,
  requestError,
  onSave,
  onCancel,
}: {
  goal?: Goal;
  pending: boolean;
  requestError: string;
  onSave: (fields: CreateGoalRequest) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<GoalFields>(() => ({
    title: goal?.title ?? '',
    targetWorkouts: goal ? String(goal.targetWorkouts) : '',
    startDate: goal?.startDate ?? '',
    targetDate: goal?.targetDate ?? '',
  }));
  const [errors, setErrors] = useState<FieldErrors>({});
  const titleInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleInput.current?.focus();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = validate(draft);
    setErrors(result.errors);
    const invalid = fields.find(({ name }) => result.errors[name]);
    if (invalid) {
      const input = event.currentTarget.elements.namedItem(invalid.name);
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    onSave(result.goal);
  }

  return (
    <form className="goal-editor" onSubmit={submit} noValidate aria-labelledby="goal-editor-title">
      <h3 id="goal-editor-title">{goal ? 'Edit goal' : 'New goal'}</h3>
      <fieldset disabled={pending}>
        <div className="goal-fields">
          {fields.map(({ name, label, type }) => (
            <div className="goal-field" key={name}>
              <label htmlFor={`goal-${name}`}>{label}</label>
              <input
                id={`goal-${name}`}
                name={name}
                type={type}
                ref={name === 'title' ? titleInput : undefined}
                min={type === 'number' ? 1 : type === 'date' ? '0001-01-01' : undefined}
                max={type === 'number' ? MAX_TARGET : type === 'date' ? '9999-12-31' : undefined}
                step={type === 'number' ? 1 : undefined}
                value={draft[name]}
                required
                aria-invalid={errors[name] ? true : undefined}
                aria-describedby={errors[name] ? `goal-${name}-error` : undefined}
                onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
              />
              {errors[name] && (
                <p id={`goal-${name}-error`} className="goal-error">
                  {errors[name]}
                </p>
              )}
            </div>
          ))}
        </div>
        {requestError && (
          <p className="goal-error" role="alert">
            {requestError}
          </p>
        )}
        <div className="goal-actions">
          <button type="submit" className="primary-button">
            {pending ? 'Saving…' : 'Save Goal'}
          </button>
          <button type="button" className="secondary-button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function GoalDates({ goal }: { goal: Goal }) {
  const format = (value: string) => dateFormat.format(new Date(`${value}T00:00:00Z`));
  return (
    <p className="goal-dates">
      <time dateTime={goal.startDate}>{format(goal.startDate)}</time>
      {goal.startDate !== goal.targetDate && (
        <>
          {' '}
          – <time dateTime={goal.targetDate}>{format(goal.targetDate)}</time>
        </>
      )}
    </p>
  );
}

function describeError(error: unknown) {
  return error instanceof GoalApiError ? error.message : 'Check your connection and try again.';
}

export function WorkoutGoals({
  userId,
  onSessionExpired,
  refreshRevision,
  onChanged,
}: {
  userId: string;
  onSessionExpired: () => void;
  refreshRevision: number;
  /** Called after a goal is created, updated, or deleted, so other views can refresh. */
  onChanged?: () => void;
}) {
  const [list, setList] = useState<GoalList>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState<GoalAction | null>(null);
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [notice, setNotice] = useState('');
  const read = useRef<AbortController>(null);
  const write = useRef<AbortController>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    read.current = controller;
    listGoals(controller.signal)
      .then((goals) => {
        if (controller.signal.aborted) return;
        if (goals.some((goal) => goal.userId !== userId)) {
          onSessionExpired();
          return;
        }
        setList({ status: 'ready', goals });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof GoalApiError && error.status === 401) onSessionExpired();
        else {
          const message = describeError(error);
          setList((current) =>
            current.status === 'ready'
              ? { ...current, refreshError: message }
              : { status: 'error', message },
          );
        }
      });
    return () => {
      controller.abort();
      read.current = null;
    };
  }, [attempt, onSessionExpired, userId, refreshRevision, pending]);
  useEffect(() => () => write.current?.abort(), []);

  useEffect(() => {
    if (action?.type === 'delete') cancelDelete.current?.focus();
    if (!action && opener.current) {
      const button = opener.current.isConnected ? opener.current : createButton.current;
      button?.focus();
      opener.current = null;
    }
  }, [action]);

  function open(event: MouseEvent<HTMLButtonElement>, next: GoalAction) {
    opener.current = event.currentTarget;
    setAction(next);
    setRequestError('');
    setNotice('');
  }

  async function submit(fields?: CreateGoalRequest) {
    if (!action || write.current || list.status !== 'ready') return;
    // Wait for this mutation before accepting another goals list.
    read.current?.abort();
    const controller = new AbortController();
    write.current = controller;
    setPending(true);
    setRequestError('');
    try {
      if (action.type === 'delete') {
        await deleteGoal(action.goal.id, controller.signal);
        if (controller.signal.aborted) return;
        setList((current) =>
          current.status === 'ready'
            ? { ...current, goals: current.goals.filter(({ id }) => id !== action.goal.id) }
            : current,
        );
        setNotice('Goal deleted.');
        onChanged?.();
      } else if (fields) {
        const saved = await saveGoal(fields, controller.signal, action.goal?.id);
        if (controller.signal.aborted) return;
        if (saved.userId !== userId) {
          onSessionExpired();
          return;
        }
        setList((current) => {
          if (current.status !== 'ready') return current;
          const remaining = current.goals.filter(({ id }) => id !== saved.id);
          const goals = [...remaining, saved].sort(
            (a, b) => a.targetDate.localeCompare(b.targetDate) || a.id.localeCompare(b.id),
          );
          return { ...current, goals };
        });
        setNotice(action.goal ? 'Goal updated.' : 'Goal created.');
        onChanged?.();
      }
      setAction(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof GoalApiError && error.status === 401) {
        onSessionExpired();
      } else {
        const operation = action.type === 'delete' ? 'delete' : 'save';
        setRequestError(`Could not ${operation} the goal. ${describeError(error)}`);
      }
    } finally {
      write.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const listError =
    list.status === 'error' ? list.message : list.status === 'ready' && list.refreshError;

  return (
    <section className="card workout-goals" aria-labelledby="workout-goals-title">
      <div className="card-head goal-heading">
        <div>
          <h2 className="section-title" id="workout-goals-title">
            Workout Goals
          </h2>
          <p className="goal-help">Progress updates when you save a workout to your account.</p>
        </div>
        <button
          type="button"
          ref={createButton}
          className="secondary-button"
          onClick={(event) => open(event, { type: 'form' })}
          disabled={list.status !== 'ready' || action !== null}
        >
          Create Goal
        </button>
      </div>

      {notice && (
        <p className="goal-notice" role="status">
          {notice}
        </p>
      )}
      {list.status === 'loading' && (
        <p className="goal-list-message" role="status">
          Loading goals…
        </p>
      )}
      {listError && (
        <div className="goal-list-message goal-actions">
          <p className="goal-error" role="alert">
            Could not {list.status === 'ready' ? 'refresh' : 'load'} your goals. {listError}
          </p>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setList((current) =>
                current.status === 'ready'
                  ? { ...current, refreshError: undefined }
                  : { status: 'loading' },
              );
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}

      {action?.type === 'form' && (
        <GoalForm
          goal={action.goal}
          pending={pending}
          requestError={requestError}
          onSave={(fields) => void submit(fields)}
          onCancel={() => setAction(null)}
        />
      )}
      {action?.type === 'delete' && (
        <div className="goal-editor" role="group" aria-labelledby="goal-delete-title">
          <h3 id="goal-delete-title">Delete {action.goal.title}?</h3>
          <p>Your workout history will be kept.</p>
          {requestError && (
            <p className="goal-error" role="alert">
              {requestError}
            </p>
          )}
          <div className="goal-actions">
            <button
              ref={cancelDelete}
              type="button"
              className="secondary-button"
              disabled={pending}
              onClick={() => setAction(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={pending}
              onClick={() => void submit()}
            >
              {pending ? 'Deleting…' : 'Delete goal'}
            </button>
          </div>
        </div>
      )}

      {list.status === 'ready' && list.goals.length === 0 && !action && (
        <p className="goal-list-message">You haven’t created any goals yet.</p>
      )}
      {list.status === 'ready' && list.goals.length > 0 && (
        <ul className="goal-list">
          {list.goals.map((goal) => (
            <li key={goal.id} className="goal-row">
              <div className="goal-summary">
                <h3>{goal.title}</h3>
                <GoalDates goal={goal} />
              </div>
              <p className="goal-progress">
                {goal.completedWorkouts} of {goal.targetWorkouts} workouts
              </p>
              <div className="goal-actions">
                <button
                  type="button"
                  className="secondary-button"
                  aria-label={`Edit ${goal.title}`}
                  disabled={action !== null}
                  onClick={(event) => open(event, { type: 'form', goal })}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  aria-label={`Delete ${goal.title}`}
                  disabled={action !== null}
                  onClick={(event) => open(event, { type: 'delete', goal })}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
