import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { AuthUser, ExerciseDefinition as Workout, GoalProgress, LeaderboardRange, LevelProgress, WorkoutHistoryItem } from "@gatorgainz/types";
import { EXERCISE_CATALOG as workouts } from "@gatorgainz/types/exercise-catalog";
import { getAuthErrorMessage, getCurrentUser, loginAccount, logoutAccount, registerAccount } from "./auth-api";
import { AccountSettings } from "./account-settings";
import { Community, CommunityLoadState, useCommunityResource, type CommunityEntryPoint } from "./community";
import { captureInviteFromUrl, communityApi, pendingInvite } from "./community-api";
import { saveWorkout, WorkoutApiError, type WorkoutSubmission } from "./workout-api";
import { WorkoutGoals } from "./workout-goals";
import { useAccountSummary } from "./use-account-summary";
import gatorMark from "./assets/gator-gainz-mark.png";

type Tab = "home" | "log" | "community" | "profile";
type Theme = "light" | "dark";
type AuthMode = "login" | "register";
type UserAccount = AuthUser;
type IconName =
  | "home"
  | "plus"
  | "users"
  | "user"
  | "bolt"
  | "fire"
  | "clock"
  | "check"
  | "chevron"
  | "search"
  | "trophy"
  | "bell"
  | "dumbbell"
  | "calendar"
  | "settings"
  | "pin"
  | "arrow"
  | "lock"
  | "logout";

type SessionExercise = Workout & {
  id: string;
  sets: number;
  reps: number;
  minutes: number;
  metricValue: number;
  earned: number;
};

type CompletedSession = {
  created: boolean;
  workoutId?: string;
  name: string;
  earned: number;
  exerciseCount: number;
  loggedAt: Date;
};

function getInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
}

function getFirstName(name: string) {
  return name.trim().split(/\s+/)[0] || "Gator";
}

const iconPaths: Record<IconName, ReactNode> = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5M9 21v-7h6v7" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  bolt: <path d="m13 2-9 12h8l-1 8 9-12h-8l1-8Z" />,
  fire: <path d="M12 22c4.4 0 7-3.2 7-7.3 0-3.2-1.8-6.3-5.2-9.4.2 3.2-1.7 5-3.2 5.8.1-3-1.3-5.2-3.1-6.6.1 3.7-2.5 5.6-2.5 9.9C5 18.6 7.8 22 12 22Z" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  chevron: <path d="m9 18 6-6-6-6" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  trophy: <><path d="M8 4h8v5a4 4 0 0 1-8 0V4ZM10 13v4M14 13v4M7 21h10M9 17h6" /><path d="M8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4" /></>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" /></>,
  dumbbell: <><path d="M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" /></>,
  pin: <><path d="m14 4 6 6-3 1-4 4-1 5-2-2-4 4-2-2 4-4-2-2 5-1 4-4 1-3Z" /></>,
  arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>,
  logout: <><path d="M10 17l5-5-5-5M15 12H3M15 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5" /></>,
};

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {iconPaths[name]}
    </svg>
  );
}

function Button({ children, className = "", onClick, disabled = false, label, type = "button" }: { children: ReactNode; className?: string; onClick?: () => void; disabled?: boolean; label?: string; type?: "button" | "submit" }) {
  return <button type={type} aria-label={label} disabled={disabled} onClick={onClick} className={className}>{children}</button>;
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

function Label({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`eyebrow ${className}`}>{children}</div>;
}

function PageTitle({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  return (
    <div>
      <div className="page-title">{children}</div>
      {subtitle && <p className="page-subtitle">{subtitle}</p>}
    </div>
  );
}

function Logo() {
  return (
    <div className="logo">
      <div className="logo-mark"><img src={gatorMark} alt="" /></div>
      <span>GatorGainz</span>
    </div>
  );
}

function AuthScreen({ notice = "", onAuthenticated }: { notice?: string; onAuthenticated: (user: UserAccount) => void }) {
  const [mode, setMode] = useState<AuthMode>(() => pendingInvite() ? "register" : "login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setPassword("");
    setConfirmPassword("");
    setMessage("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setMessage("");
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password || (mode === "register" && !fullName.trim())) {
      setMessage("Complete all required fields to continue.");
      return;
    }
    if (normalizedEmail.length > 254) {
      setMessage("Use an email address with at most 254 characters.");
      return;
    }
    if (mode === "register" && fullName.trim().length > 80) {
      setMessage("Use a full name with at most 80 characters.");
      return;
    }
    if (mode === "register" && Array.from(password).length < 15) {
      setMessage("Create a password with at least 15 characters.");
      return;
    }
    if (mode === "register" && new TextEncoder().encode(password).length > 72) {
      setMessage("Use a password with at most 72 UTF-8 bytes. Some characters use more than one byte.");
      return;
    }
    if (mode === "register" && password !== confirmPassword) {
      setMessage("Your passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      const account = mode === "register"
        ? await registerAccount({ fullName: fullName.trim(), email: normalizedEmail, password })
        : await loginAccount({ email: normalizedEmail, password });
      setPassword("");
      setConfirmPassword("");
      onAuthenticated(account);
    } catch (error) {
      setMessage(getAuthErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-brand"><Logo /><span>Train. Track. Rise.</span></div>
      <Card className="auth-card">
        <div className="auth-icon"><Icon name="lock" size={24} /></div>
        <Label>Welcome to the swamp</Label>
        <div className="auth-title">{mode === "login" ? "Get back in the game" : "Start your Gainz journey"}</div>
        <p className="auth-subtitle">{mode === "login" ? "Log in to keep your workouts, points, and progress moving." : "Create your account and make every workout count."}</p>
        <div className="auth-toggle" aria-label="Authentication option">
          <Button className={mode === "login" ? "active" : ""} disabled={isSubmitting} onClick={() => switchMode("login")}>Log in</Button>
          <Button className={mode === "register" ? "active" : ""} disabled={isSubmitting} onClick={() => switchMode("register")}>Create account</Button>
        </div>
        {notice && <div className="auth-message auth-notice" role="status">{notice}</div>}
        <form className="auth-form" onSubmit={submit}>
          {mode === "register" && (
            <label>
              <span>Full name</span>
              <input autoComplete="name" required maxLength={80} disabled={isSubmitting} value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Jordan Smith" />
            </label>
          )}
          <label>
            <span>Email address</span>
            <input type="email" autoComplete="username" required maxLength={254} disabled={isSubmitting} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
          </label>
          <label>
            <span>Password</span>
            <input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required disabled={isSubmitting} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "login" ? "Enter your password" : "At least 15 characters"} />
          </label>
          {mode === "register" && (
            <label>
              <span>Confirm password</span>
              <input type="password" autoComplete="new-password" required disabled={isSubmitting} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter it again" />
            </label>
          )}
          {message && <div className="auth-message" role="alert">{message}</div>}
          <Button type="submit" className="primary-button auth-submit" disabled={isSubmitting}>
            {isSubmitting ? "Please wait..." : mode === "login" ? "Log in to GatorGainz" : "Create my account"} <Icon name="arrow" size={17} />
          </Button>
        </form>
        <p className="auth-footnote">Submitted workouts are saved to your account. Unfinished sessions stay in this browser.</p>
      </Card>
      <div className="auth-stripe"><i /><i /></div>
    </main>
  );
}

/** Marks widgets that still show sample content, so it is never mistaken for account data. */
function SampleTag() {
  return <span className="sample-tag" title="Not connected to your account yet">Sample</span>;
}

/** "—" means the value is unavailable (loading or failed); a real zero renders as 0. */
const UNAVAILABLE = "—";

function formatCount(value: number | null | undefined) {
  return value === null || value === undefined ? UNAVAILABLE : value.toLocaleString();
}

function formatMinutes(value: number | undefined) {
  if (value === undefined) return UNAVAILABLE;
  const hours = Math.floor(value / 60);
  return hours ? `${hours}h ${value % 60}m` : `${value}m`;
}

/** Formats a YYYY-MM-DD calendar date without shifting it through the local time zone. */
function formatDay(date: string, withYear = false) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short", day: "numeric", timeZone: "UTC", ...(withYear ? { year: "numeric" } : {}),
  });
}

function Sidebar({ tab, setTab, user, level }: { tab: Tab; setTab: (tab: Tab) => void; user: UserAccount; level?: number }) {
  const nav: { id: Tab; label: string; icon: IconName }[] = [
    { id: "home", label: "Overview", icon: "home" },
    { id: "log", label: "Log workout", icon: "plus" },
    { id: "community", label: "Community", icon: "users" },
    { id: "profile", label: "Account", icon: "user" },
  ];
  return (
    <>
      <aside className="sidebar">
        <Logo />
        <nav className="nav-list">
          <Label>Workspace</Label>
          {nav.map((item) => (
            <Button key={item.id} onClick={() => setTab(item.id)} className={`nav-item ${tab === item.id ? "active" : ""}`}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.id === "log" && <span className="nav-shortcut">L</span>}
            </Button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <Card className="streak-card">
            <div className="streak-icon"><Icon name="fire" /></div>
            <div>
              <strong>Streaks</strong>
              <span>Coming soon</span>
            </div>
          </Card>
          <Button className="mini-profile" onClick={() => setTab("profile")}>
            <div className="avatar avatar-green">{getInitials(user.fullName)}</div>
            <div><strong>{user.fullName}</strong>{level !== undefined && <span>Level {level}</span>}</div>
            <Icon name="chevron" size={16} />
          </Button>
        </div>
      </aside>
      <nav className="mobile-nav">
        {nav.map((item) => (
          <Button key={item.id} label={item.label} onClick={() => setTab(item.id)} className={tab === item.id ? "active" : ""}>
            <Icon name={item.icon} /><span>{item.label === "Log workout" ? "Log" : item.label.split(" ")[0]}</span>
          </Button>
        ))}
      </nav>
    </>
  );
}

function TopBar({ title, points, goCommunity }: { title: string; points: number | undefined; goCommunity: () => void }) {
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState([
    { id: "squad", title: "Squad invitation", detail: "Gainesville Grinders invited you to join.", action: "Join" },
  ]);
  const resolveNotification = (id: string) => setNotifications((current) => current.filter((item) => item.id !== id));
  return (
    <header className="topbar">
      <div className="mobile-logo"><Logo /></div>
      <span className="topbar-name">{title}</span>
      <div className="top-actions">
        <div className="points-pill" data-testid="topbar-xp"><Icon name="bolt" size={15} /><strong>{formatCount(points)}</strong><span>XP</span></div>
        <Button className="icon-button" label="Notifications" onClick={() => setShowNotifications((visible) => !visible)}>
          <Icon name="bell" size={19} />{notifications.length > 0 && <i />}
        </Button>
      </div>
      {showNotifications && (
        <Card className="notification-panel">
          <div className="notification-heading">
            <div><Label>Updates <SampleTag /></Label><div className="section-title">Notifications</div></div>
            <span>{notifications.length} new</span>
          </div>
          <div className="notification-row">
            <div className="notification-symbol friend"><Icon name="users" size={17} /></div>
            <div><strong>Connection requests</strong></div>
            <Button className="notification-action" label="View connection requests" onClick={() => {
              setShowNotifications(false);
              goCommunity();
            }}>View</Button>
          </div>
          {notifications.length > 0 ? notifications.map((notification) => (
            <div className="notification-row" key={notification.id}>
              <div className={`notification-symbol ${notification.id}`}><Icon name="users" size={17} /></div>
              <div><strong>{notification.title}</strong><span>{notification.detail}</span></div>
              <Button className="notification-action" onClick={() => resolveNotification(notification.id)}>{notification.action}</Button>
            </div>
          )) : <p className="empty-message">You're all caught up.</p>}
        </Card>
      )}
    </header>
  );
}

function StatCard({ icon, label, value, detail, color, testId }: { icon: IconName; label: string; value: string; detail: string; color: string; testId?: string }) {
  return (
    <Card className="stat-card">
      <div className={`stat-icon ${color}`}><Icon name={icon} /></div>
      <div>
        <Label>{label}</Label>
        <div className={`stat-value ${value === UNAVAILABLE ? "unavailable" : ""}`} data-testid={testId}>{value}</div>
        <div className="stat-detail">{detail}</div>
      </div>
    </Card>
  );
}

/** Banner for the first load, a failed load, and a failed refresh (which keeps the last values). */
function SummaryStatus({ summary }: { summary: AccountSummary }) {
  if (summary.status === "loading") {
    return <div className="data-banner" role="status" aria-live="polite">Loading your account data…</div>;
  }
  if (summary.status === "error") {
    return (
      <div className="data-banner error" role="alert">
        <span>{summary.data ? `Couldn't refresh. Showing values from ${new Date(summary.data.generatedAt).toLocaleTimeString()}. ` : ""}{summary.error}</span>
        <Button className="secondary-button" onClick={() => void summary.refresh()}>Try again</Button>
      </div>
    );
  }
  return null;
}

function WeeklyChart() {
  const days = [
    { day: "M", value: 68, done: true },
    { day: "T", value: 45, done: true },
    { day: "W", value: 86, done: true },
    { day: "T", value: 62, done: true },
    { day: "F", value: 98, done: true },
    { day: "S", value: 28, done: false },
    { day: "S", value: 12, done: false },
  ];
  return (
    <Card className="activity-card">
      <div className="card-head">
        <div><Label>This week <SampleTag /></Label><div className="section-title">Your momentum</div></div>
      </div>
      <div className="chart" aria-hidden="true">
        {days.map((item, index) => (
          <div className="bar-wrap" key={`${item.day}-${index}`}>
            <div className="bar-track"><div className={`bar ${item.done ? "" : "future"}`} style={{ height: `${item.value}%` }} /></div>
            <span>{item.day}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

const GOAL_STATUS_LABEL: Record<GoalProgress["status"], string> = {
  active: "In progress",
  upcoming: "Starts soon",
  completed: "Completed",
  expired: "Ended",
};

function GoalsCard({ goals, goLog }: { goals: GoalProgress[] | undefined; goLog: () => void }) {
  return (
    <Card className="challenge-card goals-card">
      <div className="challenge-orb orb-one" />
      <div className="challenge-orb orb-two" />
      <div className="challenge-top">
        <span className="challenge-badge"><Icon name="trophy" size={15} /> YOUR GOALS</span>
        {goals && <span>{goals.filter((goal) => goal.status === "completed").length} of {goals.length} completed</span>}
      </div>
      {goals === undefined ? (
        <p className="goal-empty">Goal progress is unavailable.</p>
      ) : goals.length === 0 ? (
        <>
          <div className="challenge-title">No goals yet</div>
          <p className="goal-empty">Set a goal on the Log workout page. Progress is counted from your saved workouts.</p>
          <Button className="goal-cta" onClick={goLog}>Set a goal <Icon name="arrow" size={15} /></Button>
        </>
      ) : (
        <div className="goal-list" data-testid="goal-list">
          {goals.slice(0, 3).map((goal) => (
            <div className="challenge-progress goal-row" key={goal.id} data-testid="goal-row">
              <div className="progress-copy">
                <strong>{goal.title}</strong>
                <span>{goal.completedWorkouts} / {goal.targetWorkouts} workouts · {GOAL_STATUS_LABEL[goal.status]} · ends {formatDay(goal.targetDate)}</span>
                <b>{goal.percentComplete}%</b>
              </div>
              <div className="progress-track" role="progressbar" aria-label={goal.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={goal.percentComplete}>
                <div style={{ width: `${goal.percentComplete}%` }} />
              </div>
            </div>
          ))}
          {goals.length > 3 && <p className="goal-more">+{goals.length - 3} more on your Account page</p>}
        </div>
      )}
    </Card>
  );
}

const CATEGORY_ICON: Record<WorkoutHistoryItem["category"], { icon: IconName; color: string }> = {
  strength: { icon: "dumbbell", color: "lavender" },
  cardio: { icon: "bolt", color: "mint" },
  mobility: { icon: "fire", color: "coral" },
};

function RecentActivity({ workouts, goLog }: { workouts: WorkoutHistoryItem[] | undefined; goLog: () => void }) {
  return (
    <Card className="recent-card">
      <div className="card-head">
        <div><Label>History</Label><div className="section-title">Recent activity</div></div>
      </div>
      {workouts === undefined ? (
        <p className="empty-message">Recent workouts are unavailable.</p>
      ) : workouts.length === 0 ? (
        <div className="empty-state">
          <p>No workouts yet. Your saved workouts will appear here.</p>
          <Button className="secondary-button" onClick={goLog}><Icon name="plus" size={16} /> Log your first workout</Button>
        </div>
      ) : (
        <div className="activity-list" data-testid="recent-list">
          {workouts.map((workout) => (
            <div className="activity-row" key={workout.id} data-testid="recent-row">
              <div className={`activity-icon ${CATEGORY_ICON[workout.category].color}`}><Icon name={CATEGORY_ICON[workout.category].icon} /></div>
              <div className="activity-copy"><strong>{workout.name}</strong><span>{formatDay(workout.completedAt)} · {workout.durationMinutes} min</span></div>
              <div className="activity-points">{workout.points === null ? "Not scored" : `+${workout.points} XP`}</div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Dashboard({ goLog, summary, user }: { goLog: () => void; summary: AccountSummary; user: UserAccount }) {
  const data = summary.data;
  const totals = data?.totals;
  const activeGoals = data?.goals.filter((goal) => goal.status === "active");
  return (
    <div className="page" aria-busy={summary.status === "loading" || (summary.status === "ready" && summary.refreshing)}>
      <div className="welcome-row">
        <PageTitle subtitle={totals?.workouts === 0 ? "Log your first workout to start earning XP." : "Your consistency is paying off. Keep the pace."}>Welcome back, {getFirstName(user.fullName)}.</PageTitle>
        <Button className="primary-button" onClick={goLog}><Icon name="plus" size={18} /> Log a workout</Button>
      </div>
      <SummaryStatus summary={summary} />
      <div className="stats-grid">
        <StatCard testId="stat-xp" icon="bolt" label="Total XP" value={formatCount(totals?.points)} detail={totals ? `${totals.scoredWorkouts} scored workout${totals.scoredWorkouts === 1 ? "" : "s"}` : "Unavailable"} color="yellow" />
        <StatCard testId="stat-workouts" icon="check" label="Workouts" value={formatCount(totals?.workouts)} detail={totals ? "All time" : "Unavailable"} color="green" />
        <StatCard testId="stat-minutes" icon="clock" label="Active time" value={formatMinutes(totals?.activeMinutes)} detail={totals ? "All time" : "Unavailable"} color="blue" />
        <StatCard testId="stat-goals" icon="trophy" label="Active goals" value={formatCount(activeGoals?.length)} detail={activeGoals ? (activeGoals.length ? `${activeGoals[0].percentComplete}% on "${activeGoals[0].title}"` : "None in progress") : "Unavailable"} color="coral" />
      </div>
      <div className="dashboard-grid">
        <div className="dashboard-main">
          <GoalsCard goals={data?.goals} goLog={goLog} />
          <WeeklyChart />
        </div>
        <RecentActivity workouts={data?.recentWorkouts} goLog={goLog} />
      </div>
    </div>
  );
}

function Stepper({ value, onChange, min = 1, max = 20, step = 1, unit }: { value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; unit?: string }) {
  const [draft, setDraft] = useState(value.toString());
  useEffect(() => setDraft(value.toString()), [value]);

  function commitValue(nextValue: string) {
    const parsed = Number(nextValue);
    const normalized = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : value;
    onChange(normalized);
    setDraft(normalized.toString());
  }

  return (
    <div className="stepper">
      <Button label="Decrease" onClick={() => onChange(Math.max(min, value - step))}>−</Button>
      <span className="stepper-value">
        <input
          aria-label={unit ? `Enter value in ${unit}` : "Enter value"}
          inputMode="numeric"
          value={draft}
          onChange={(event) => {
            const nextValue = event.target.value;
            if (!/^\d*$/.test(nextValue)) return;
            setDraft(nextValue);
            if (nextValue !== "") onChange(Math.min(max, Number(nextValue)));
          }}
          onBlur={() => commitValue(draft)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        {unit && <small>{unit}</small>}
      </span>
      <Button label="Increase" onClick={() => onChange(Math.min(max, value + step))}>+</Button>
    </div>
  );
}

const anatomyRegions = [
  { id: "pecs", label: "Pecs", workout: "Barbell bench press" },
  { id: "delts", label: "Delts", workout: "Dumbbell shoulder press" },
  { id: "biceps", label: "Biceps", workout: "Preacher curls" },
  { id: "triceps", label: "Triceps", workout: "Overhead tricep extension" },
  { id: "forearms", label: "Forearms", workout: "Wrist curls" },
  { id: "abs", label: "Abs", workout: "Cable crunches" },
  { id: "obliques", label: "Obliques", workout: "Cable woodchop" },
  { id: "traps", label: "Traps", workout: "Barbell shrugs" },
  { id: "upper-back", label: "Upper back", workout: "Chest-supported row" },
  { id: "lats", label: "Lats", workout: "Lat pull-down" },
  { id: "lower-back", label: "Lower back", workout: "Back extensions" },
  { id: "glutes", label: "Glutes", workout: "Hip thrust" },
  { id: "quads", label: "Quads", workout: "Front squat" },
  { id: "hamstrings", label: "Hamstrings", workout: "Lying leg curl" },
  { id: "calves", label: "Calves", workout: "Donkey calf raise" },
];

function workoutMuscles(workout: Workout) {
  const name = workout.name.toLowerCase();
  if (workout.group === "Full body") {
    if (name.includes("deadlift")) return ["traps", "lower-back", "glutes", "hamstrings"];
    if (name.includes("farmer")) return ["traps", "forearms", "abs"];
    return anatomyRegions.map((region) => region.id);
  }
  if (workout.group === "Cardio") return ["abs", "quads", "calves"];
  if (workout.group === "Chest") return ["pecs", ...(name.includes("push-up") || name.includes("bench") ? ["triceps"] : [])];
  if (workout.group === "Shoulders") return ["delts", ...(name.includes("rear") ? ["upper-back"] : [])];
  if (workout.group === "Arms") {
    if (name.includes("wrist")) return ["forearms"];
    if (name.includes("curl")) return ["biceps", "forearms"];
    if (name.includes("tricep") || name.includes("skull") || name.includes("dip")) return ["triceps"];
    return ["biceps", "triceps"];
  }
  if (workout.group === "Core") return name.includes("wood") || name.includes("russian") ? ["obliques", "abs"] : ["abs"];
  if (workout.group === "Back") {
    if (name.includes("shrug")) return ["traps"];
    if (name.includes("extension")) return ["lower-back"];
    if (name.includes("reverse")) return ["upper-back", "delts"];
    if (name.includes("pull-down") || name.includes("pull-up")) return ["lats", "biceps"];
    if (name.includes("face")) return ["traps", "upper-back", "delts"];
    return ["upper-back", "lats", "biceps"];
  }
  if (workout.group === "Legs") {
    if (name.includes("calf") || name.includes("tibialis")) return ["calves"];
    if (name.includes("hamstring") || name.includes("romanian")) return ["hamstrings", "glutes", "lower-back"];
    if (name.includes("hip thrust") || name.includes("glute") || name.includes("abduction")) return ["glutes"];
    if (name.includes("adduction")) return ["quads", "glutes"];
    if (name.includes("lunge") || name.includes("bulgarian")) return ["quads", "glutes", "hamstrings"];
    return ["quads", "glutes"];
  }
  return [];
}

function MuscleFigure({ view, activeRegions, onSelect }: { view: "front" | "back"; activeRegions: string[]; onSelect: (region: string) => void }) {
  const regionProps = (region: string) => ({
    className: `muscle-region muscle-${region} ${activeRegions.includes(region) ? "active" : ""}`,
    role: "button",
    tabIndex: 0,
    "aria-label": `Select ${anatomyRegions.find((item) => item.id === region)?.label ?? region}`,
    onClick: () => onSelect(region),
    onKeyDown: (event: KeyboardEvent<SVGElement>) => {
      if (event.key === "Enter" || event.key === " ") onSelect(region);
    },
  });

  return (
    <div className="muscle-figure">
      <span>{view === "front" ? "Front" : "Back"}</span>
      <svg viewBox="0 0 120 240" aria-label={`${view} muscle anatomy`}>
        <circle className="body-base" cx="60" cy="22" r="15" />
        <path className="body-base" d="M55 36H65L68 43H52ZM43 43Q60 35 77 43L82 91Q79 112 74 130Q68 139 60 140Q52 139 46 130Q41 112 38 91Z" />
        <path className="body-base" d="M40 48Q31 51 25 64L15 113Q13 121 20 124Q27 126 29 118L42 79Q45 61 40 48Z" />
        <path className="body-base" d="M80 48Q89 51 95 64L105 113Q107 121 100 124Q93 126 91 118L78 79Q75 61 80 48Z" />
        <path className="body-base" d="M48 128Q43 146 39 168L43 215Q44 224 51 224Q57 223 56 215L58 139Q55 130 48 128Z" />
        <path className="body-base" d="M72 128Q77 146 81 168L77 215Q76 224 69 224Q63 223 64 215L62 139Q65 130 72 128Z" />
        <path className="body-base" d="M43 216Q38 222 40 227H55Q57 222 51 217ZM77 216Q82 222 80 227H65Q63 222 69 217Z" />
        {view === "front" ? (
          <>
            <path {...regionProps("delts")} d="M45 45Q34 44 28 55Q27 63 37 67Q43 62 48 53ZM75 45Q86 44 92 55Q93 63 83 67Q77 62 72 53Z" />
            <path {...regionProps("pecs")} d="M47 55Q54 50 59 54L58 76Q49 81 43 74Q43 62 47 55ZM73 55Q66 50 61 54L62 76Q71 81 77 74Q77 62 73 55Z" />
            <path {...regionProps("biceps")} d="M33 68Q24 71 22 87Q22 96 28 99Q36 91 39 73ZM87 68Q96 71 98 87Q98 96 92 99Q84 91 81 73Z" />
            <path {...regionProps("forearms")} d="M21 98Q15 104 14 118Q18 124 25 120L29 98Q25 95 21 98ZM99 98Q105 104 106 118Q102 124 95 120L91 98Q95 95 99 98Z" />
            <path {...regionProps("abs")} d="M53 82Q59 78 59 89Q58 96 52 94Q49 88 53 82ZM67 82Q61 78 61 89Q62 96 68 94Q71 88 67 82ZM52 97Q59 94 59 104Q58 112 52 110Q49 103 52 97ZM68 97Q61 94 61 104Q62 112 68 110Q71 103 68 97ZM53 113Q59 110 59 121Q58 129 53 127Q50 120 53 113ZM67 113Q61 110 61 121Q62 129 67 127Q70 120 67 113Z" />
            <path {...regionProps("obliques")} d="M46 82Q40 91 43 112L51 127Q49 105 50 83ZM74 82Q80 91 77 112L69 127Q71 105 70 83Z" />
            <path {...regionProps("quads")} d="M49 130Q39 139 38 163Q41 174 50 171Q57 153 57 134ZM71 130Q81 139 82 163Q79 174 70 171Q63 153 63 134Z" />
            <path {...regionProps("calves")} d="M43 175Q36 187 42 211Q46 218 52 211L54 176Q49 170 43 175ZM77 175Q84 187 78 211Q74 218 68 211L66 176Q71 170 77 175Z" />
          </>
        ) : (
          <>
            <path {...regionProps("delts")} d="M45 45Q34 44 28 55Q27 63 38 67Q44 61 49 52ZM75 45Q86 44 92 55Q93 63 82 67Q76 61 71 52Z" />
            <path {...regionProps("traps")} d="M51 45Q60 51 69 45L74 58Q68 68 60 75Q52 68 46 58Z" />
            <path {...regionProps("upper-back")} d="M45 58Q51 64 58 76L57 91Q46 86 40 72ZM75 58Q69 64 62 76L63 91Q74 86 80 72Z" />
            <path {...regionProps("lats")} d="M40 75Q47 85 56 93L53 113Q42 106 38 91ZM80 75Q73 85 64 93L67 113Q78 106 82 91Z" />
            <path {...regionProps("lower-back")} d="M56 92Q60 98 64 92L69 121Q65 130 60 136Q55 130 51 121Z" />
            <path {...regionProps("triceps")} d="M33 68Q25 73 22 91Q23 99 29 100Q37 88 39 72ZM87 68Q95 73 98 91Q97 99 91 100Q83 88 81 72Z" />
            <path {...regionProps("forearms")} d="M21 99Q15 105 14 118Q18 124 25 120L29 99Q25 96 21 99ZM99 99Q105 105 106 118Q102 124 95 120L91 99Q95 96 99 99Z" />
            <path {...regionProps("glutes")} d="M49 125Q59 121 59 137Q54 148 45 143Q43 133 49 125ZM71 125Q61 121 61 137Q66 148 75 143Q77 133 71 125Z" />
            <path {...regionProps("hamstrings")} d="M47 144Q39 153 40 171Q45 178 52 171L57 143ZM73 144Q81 153 80 171Q75 178 68 171L63 143Z" />
            <path {...regionProps("calves")} d="M43 175Q36 187 42 211Q46 218 52 211L54 176Q49 170 43 175ZM77 175Q84 187 78 211Q74 218 68 211L66 176Q71 170 77 175Z" />
          </>
        )}
      </svg>
    </div>
  );
}

function MuscleExplorer({ selected, onSelectRegion }: { selected: Workout; onSelectRegion: (region: string) => void }) {
  const activeRegions = workoutMuscles(selected);

  return (
    <div className="muscle-explorer">
      <div className="muscle-explorer-copy">
        <div><Label>Visual muscle search</Label><div className="section-title">Tap where you want to train</div></div>
        <p>Select a muscle for a suggested exercise, or choose an exercise below to see its primary target.</p>
      </div>
      <div className="anatomy-stage">
        <MuscleFigure view="front" activeRegions={activeRegions} onSelect={onSelectRegion} />
        <MuscleFigure view="back" activeRegions={activeRegions} onSelect={onSelectRegion} />
      </div>
      <div className="muscle-legend">
        {anatomyRegions.map((region) => (
          <Button key={region.id} className={`legend-${region.id} ${activeRegions.includes(region.id) ? "active" : ""}`} onClick={() => onSelectRegion(region.id)}>
            <i />{region.label}
          </Button>
        ))}
      </div>
      <div className="muscle-suggestion">
        <span>Suggested movement</span>
        <strong>{selected.name}</strong>
        <small>Targets: {activeRegions.map((id) => anatomyRegions.find((region) => region.id === id)?.label).filter(Boolean).join(", ")}</small>
      </div>
    </div>
  );
}

const sessionStorageKey = "gatorgainz-workout-session";
const completedSessionsStorageKey = "gatorgainz-completed-sessions";
const pinnedWorkoutsStorageKey = "gatorgainz-pinned-workouts";
const workoutExerciseLimit = 50;

function accountStorageKey(key: string, userId: string) {
  return `${key}:${userId}`;
}

function loadSessionDraft(userId: string) {
  const fallback = {
    selectedName: workouts[1].name,
    sets: 4,
    reps: 8,
    minutes: 30,
    metricValue: 3,
    exercises: [] as SessionExercise[],
    duration: "",
    submission: null as WorkoutSubmission | null,
  };
  try {
    const saved = window.localStorage.getItem(accountStorageKey(sessionStorageKey, userId));
    return saved ? { ...fallback, ...JSON.parse(saved) as Partial<typeof fallback> } : fallback;
  } catch {
    return fallback;
  }
}

function localWorkoutDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function prepareWorkoutSubmission(
  session: SessionExercise[],
  durationMinutes: number,
  previous: WorkoutSubmission | null,
): WorkoutSubmission {
  const exercises = session.map(({ name, tracking, sets, reps, minutes, metricValue }) =>
    tracking === "cardio" ? { name, minutes, metricValue } : { name, sets, reps },
  );
  // Reuse the exact saved request if a retry follows a lost acknowledgement or reload.
  if (previous?.durationMinutes === durationMinutes &&
      JSON.stringify(previous.exercises) === JSON.stringify(exercises)) {
    return previous;
  }
  return {
    name: `${session.length}-exercise training session`,
    category: session.every((exercise) => exercise.tracking === "cardio") ? "cardio" : "strength",
    durationMinutes,
    completedAt: localWorkoutDate(new Date()),
    submissionKey: crypto.randomUUID(),
    exercises,
  };
}

function WorkoutLogger({ userId, onComplete, onGoalsChanged, onSessionExpired }: { userId: string; onComplete: (session: CompletedSession) => void; onGoalsChanged: () => void; onSessionExpired: () => void }) {
  const draftKey = accountStorageKey(sessionStorageKey, userId);
  const pinsKey = accountStorageKey(pinnedWorkoutsStorageKey, userId);
  const muscleMapKey = accountStorageKey("gatorgainz-show-muscle-map", userId);
  const [savedDraft] = useState(() => loadSessionDraft(userId));
  const [selected, setSelected] = useState<Workout>(() => workouts.find((workout) => workout.name === savedDraft.selectedName) ?? workouts[1]);
  const [sets, setSets] = useState(savedDraft.sets);
  const [reps, setReps] = useState(savedDraft.reps);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("All");
  const [complete, setComplete] = useState(false);
  const [minutes, setMinutes] = useState(savedDraft.minutes);
  const [metricValue, setMetricValue] = useState(savedDraft.metricValue);
  const [sessionExercises, setSessionExercises] = useState<SessionExercise[]>(savedDraft.exercises);
  const [duration, setDuration] = useState(savedDraft.duration);
  const [submission, setSubmission] = useState(savedDraft.submission);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveError, setSaveError] = useState(savedDraft.submission ? "Your previous save was not confirmed. Retry this session to check before starting a new workout." : "");
  const [saveNotice, setSaveNotice] = useState("");
  const [draftWarning, setDraftWarning] = useState(false);
  const [durationError, setDurationError] = useState("");
  const [goalsRevision, setGoalsRevision] = useState(0);
  const pendingSave = useRef<AbortController>(null);
  const durationInput = useRef<HTMLInputElement>(null);
  const [showMuscleMap, setShowMuscleMap] = useState(() => {
    try {
      return window.localStorage.getItem(muscleMapKey) !== "false";
    } catch {
      return true;
    }
  });
  const [pinnedWorkouts, setPinnedWorkouts] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem(pinsKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const groups = ["All", "Chest", "Back", "Legs", "Arms", "Shoulders", "Core", "Full body", "Cardio"];
  const filtered = workouts
    .filter((workout) =>
      (group === "All" || workout.group === group) &&
      workout.name.toLowerCase().includes(query.toLowerCase()),
    )
    .sort((first, second) => Number(pinnedWorkouts.includes(second.name)) - Number(pinnedWorkouts.includes(first.name)));
  const isCardio = selected.tracking === "cardio";
  const cardioMetric = selected.cardioMetric;
  const earned = isCardio
    ? Math.round(selected.points * (minutes / 20) * (0.75 + (metricValue / (cardioMetric?.baseline ?? 1)) * 0.25))
    : Math.round(selected.points * sets * (reps / 8));
  const sessionPoints = sessionExercises.reduce((total, exercise) => total + exercise.earned, 0);

  const writeDraft = useCallback((attempt: WorkoutSubmission | null) => {
    try {
      window.localStorage.setItem(draftKey, JSON.stringify({
        selectedName: selected.name,
        sets,
        reps,
        minutes,
        metricValue,
        exercises: sessionExercises,
        duration,
        submission: attempt,
      }));
      setDraftWarning(false);
    } catch {
      // Keep the in-memory request and retry key even when browser storage is full or blocked.
      setDraftWarning(true);
    }
  }, [draftKey, selected.name, sets, reps, minutes, metricValue, sessionExercises, duration]);

  useEffect(() => writeDraft(submission), [writeDraft, submission]);
  useEffect(() => () => pendingSave.current?.abort(), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(pinsKey, JSON.stringify(pinnedWorkouts));
    } catch {
      // An optional preference must not prevent saving a workout.
    }
  }, [pinsKey, pinnedWorkouts]);
  useEffect(() => {
    try {
      window.localStorage.setItem(muscleMapKey, showMuscleMap.toString());
    } catch {
      // An optional preference must not prevent saving a workout.
    }
  }, [muscleMapKey, showMuscleMap]);

  function togglePinned(workoutName: string) {
    setPinnedWorkouts((current) => current.includes(workoutName)
      ? current.filter((name) => name !== workoutName)
      : [...current, workoutName]);
  }

  function selectWorkout(workout: Workout) {
    setSelected(workout);
    if (workout.cardioMetric) setMetricValue(workout.cardioMetric.initial);
  }

  function selectMuscleRegion(regionId: string) {
    const region = anatomyRegions.find((item) => item.id === regionId);
    const suggestion = workouts.find((workout) => workout.name === region?.workout);
    if (!suggestion) return;
    setGroup(suggestion.group);
    setQuery("");
    selectWorkout(suggestion);
  }

  function addExercise() {
    if (sessionExercises.length >= workoutExerciseLimit || pendingSave.current) return;
    setSaveNotice("");
    setComplete(true);
    setSessionExercises((current) => [...current, {
      ...selected,
      id: `${Date.now()}-${selected.name}`,
      sets,
      reps,
      minutes,
      metricValue,
      earned,
    }]);
    window.setTimeout(() => setComplete(false), 2600);
  }

  function editExercise(exercise: SessionExercise) {
    if (pendingSave.current) return;
    setSaveNotice("");
    setSelected(workouts.find((workout) => workout.name === exercise.name) ?? exercise);
    setSets(exercise.sets);
    setReps(exercise.reps);
    setMinutes(exercise.minutes);
    setMetricValue(exercise.metricValue);
    setSessionExercises((current) => current.filter((item) => item.id !== exercise.id));
  }

  async function submitSession() {
    if (sessionExercises.length === 0 || pendingSave.current) return;
    const durationMinutes = Number(duration);
    setSaveError("");
    setSaveNotice("");
    if (sessionExercises.length > workoutExerciseLimit) {
      setSaveError(`Remove exercises before saving. A workout can include up to ${workoutExerciseLimit} exercises.`);
      return;
    }
    if (!/^\d+$/.test(duration) || durationMinutes < 1 || durationMinutes > 1440) {
      setDurationError("Enter a whole number of minutes from 1 to 1440.");
      durationInput.current?.focus();
      return;
    }
    setDurationError("");
    const attempt = prepareWorkoutSubmission(sessionExercises, durationMinutes, submission);
    const controller = new AbortController();
    pendingSave.current = controller;
    setIsSubmitting(true);
    try {
      writeDraft(attempt);
      setSubmission(attempt);
      const saved = await saveWorkout(attempt, controller.signal);
      if (controller.signal.aborted) return;
      if (saved.workout.userId !== userId) {
        onSessionExpired();
        return;
      }
      setSaveNotice(saved.created
        ? `Workout saved to your account. ${saved.award?.points ?? 0} XP earned.`
        : `This workout is already saved. No duplicate workout or XP was added.`);
      onComplete({
        created: saved.created,
        workoutId: saved.workout.id,
        name: saved.workout.name,
        earned: saved.award?.points ?? 0,
        exerciseCount: attempt.exercises.length,
        loggedAt: new Date(),
      });
      setSessionExercises([]);
      setDuration("");
      setSubmission(null);
      setGoalsRevision((revision) => revision + 1);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof WorkoutApiError && error.status === 401) onSessionExpired();
      else {
        const detail = error instanceof WorkoutApiError ? error.message : "We could not confirm the save. Retry your unchanged session to check.";
        setSaveError(`${detail} Your session is still here.`);
      }
    } finally {
      pendingSave.current = null;
      if (!controller.signal.aborted) setIsSubmitting(false);
    }
  }

  return (
    <div className="page log-page">
      <div className="welcome-row">
        <PageTitle subtitle="Choose an exercise, set your volume, and earn points.">Log a workout</PageTitle>
        <div className="points-guide"><Icon name="bolt" size={17} /> Harder movements earn more points</div>
      </div>
      <WorkoutGoals userId={userId} onSessionExpired={onSessionExpired} refreshRevision={goalsRevision} onChanged={onGoalsChanged} />
      <div className="logger-layout">
        <Card className="exercise-browser">
          <div className="browser-top">
            <div><Label>Exercise library</Label><div className="section-title">Pick your movement</div></div>
            <div className="browser-actions">
              <div className="search-box"><Icon name="search" size={18} /><input aria-label="Search exercises" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search exercises" /></div>
              <Button className={`anatomy-toggle ${showMuscleMap ? "active" : ""}`} onClick={() => setShowMuscleMap((visible) => !visible)}>
                {showMuscleMap ? "Hide muscle map" : "Show muscle map"}
              </Button>
            </div>
          </div>
          {showMuscleMap && <MuscleExplorer selected={selected} onSelectRegion={selectMuscleRegion} />}
          <div className="filter-row">
            {groups.map((item) => <Button key={item} className={group === item ? "active" : ""} onClick={() => setGroup(item)}>{item}</Button>)}
          </div>
          <div className="exercise-grid">
            {filtered.map((workout) => (
              <div key={workout.name} className={`exercise-card ${selected.name === workout.name ? "selected" : ""}`}>
                <Button onClick={() => selectWorkout(workout)} className="exercise-select">
                  <div className={`exercise-symbol ${workout.group.toLowerCase().replace(" ", "-")}`}><Icon name="dumbbell" /></div>
                  <div className="exercise-content">
                    <strong>{workout.name}</strong>
                    <span>{workout.group} · {workout.difficulty}</span>
                  </div>
                  <div className="exercise-score"><Icon name="bolt" size={13} />{workout.points}</div>
                </Button>
                <Button
                  label={pinnedWorkouts.includes(workout.name) ? `Unpin ${workout.name}` : `Pin ${workout.name}`}
                  className={`pin-button ${pinnedWorkouts.includes(workout.name) ? "active" : ""}`}
                  onClick={() => togglePinned(workout.name)}
                >
                  <Icon name="pin" size={14} />
                </Button>
                {selected.name === workout.name && <div className="selected-check"><Icon name="check" size={14} /></div>}
              </div>
            ))}
          </div>
        </Card>
        <Card className="workout-builder">
          <Label>Current set</Label>
          <div className="builder-icon"><Icon name="dumbbell" size={28} /></div>
          <div className="builder-title">{selected.name}</div>
          <div className="builder-meta">{selected.group} · {selected.difficulty} intensity</div>
          <div className="builder-controls">
            {isCardio ? (
              <>
                <div><span>Minutes</span><Stepper value={minutes} onChange={setMinutes} min={5} max={120} /></div>
                <div>
                  <span>{cardioMetric?.label ?? "Distance"}</span>
                  <Stepper
                    value={metricValue}
                    onChange={setMetricValue}
                    min={cardioMetric?.min ?? 1}
                    max={cardioMetric?.max ?? 100}
                    step={cardioMetric?.step ?? 1}
                    unit={cardioMetric?.unit}
                  />
                </div>
              </>
            ) : (
              <>
                <div><span>Sets</span><Stepper value={sets} onChange={setSets} min={1} max={10} /></div>
                <div><span>Reps</span><Stepper value={reps} onChange={setReps} min={1} max={30} /></div>
              </>
            )}
          </div>
          <div className="points-preview">
            <span>You'll earn</span>
            <div><Icon name="bolt" /><strong>{earned}</strong><span>points</span></div>
            <p>{isCardio ? `Based on ${minutes} min and ${metricValue.toLocaleString()} ${cardioMetric?.unit ?? ""}` : `Base ${selected.points} pts × ${sets} sets × volume`}</p>
          </div>
          <Button className={`primary-button complete-button ${complete ? "success" : ""}`} disabled={complete || isSubmitting || sessionExercises.length >= workoutExerciseLimit} onClick={addExercise}>
            <Icon name={complete ? "check" : "plus"} size={18} />{complete ? `Added to session · +${earned}` : "Add to session"}
          </Button>
          <p className="builder-note">{sessionExercises.length >= workoutExerciseLimit
            ? `A workout can include up to ${workoutExerciseLimit} exercises.`
            : "Your exercise and edits are saved automatically until you submit the full session."}</p>
          <div className="session-builder" aria-busy={isSubmitting}>
            {draftWarning && sessionExercises.length > 0 && <p className="session-save-error" role="status">Browser storage is unavailable. Keep this tab open until your workout is saved; your draft may not survive a reload.</p>}
            {saveNotice && <p className="session-save-success" role="status">{saveNotice}</p>}
            {isSubmitting && <p className="session-save-status" role="status">Saving your workout… Please wait for confirmation.</p>}
            <div className="session-builder-head">
              <div><Label>Current session</Label><strong>{sessionExercises.length} exercises</strong></div>
              <span>{sessionPoints.toLocaleString()} pts</span>
            </div>
            {sessionExercises.length > 0 ? (
              <div className="session-exercises">
                {sessionExercises.map((exercise) => (
                  <div className="session-exercise" key={exercise.id}>
                    <div>
                      <strong>{exercise.name}</strong>
                      <span>{exercise.tracking === "cardio" ? `${exercise.minutes} min · ${exercise.metricValue.toLocaleString()} ${exercise.cardioMetric?.unit}` : `${exercise.sets} sets · ${exercise.reps} reps`} · {exercise.earned} pts</span>
                    </div>
                    <Button label={`Edit ${exercise.name}`} disabled={isSubmitting} onClick={() => editExercise(exercise)}>Edit</Button>
                    <Button label={`Remove ${exercise.name}`} disabled={isSubmitting} onClick={() => setSessionExercises((current) => current.filter((item) => item.id !== exercise.id))}>×</Button>
                  </div>
                ))}
              </div>
            ) : <p className="empty-session">Add exercises above to build your workout.</p>}
            {sessionExercises.length > 0 && (
              <div className="session-duration">
                <label htmlFor="session-duration">Workout duration (minutes)</label>
                <input id="session-duration" ref={durationInput} type="number" min={1} max={1440} step={1} value={duration} disabled={isSubmitting}
                  aria-invalid={durationError ? true : undefined} aria-describedby={durationError ? "session-duration-error" : undefined}
                  onChange={(event) => {
                    setDuration(event.target.value);
                    setDurationError("");
                  }} />
                {durationError && <p id="session-duration-error" role="alert">{durationError}</p>}
              </div>
            )}
            {saveError && <p className="session-save-error" role="alert">{saveError}</p>}
            <Button className="submit-session-button" disabled={sessionExercises.length === 0 || isSubmitting} onClick={submitSession}>
              <Icon name="check" size={17} /> {isSubmitting ? "Saving workout…" : saveError ? "Retry save" : "Save workout to Account"}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

const communityBoardRanges: [LeaderboardRange, string][] = [
  ["week", "Weekly"],
  ["month", "Monthly"],
  ["all", "All time"],
];
const communityAvatarTones = ["coral", "blue", "purple", "green", "yellow"];
const communityConnectionLabels = {
  none: "",
  incoming: "Incoming request",
  outgoing: "Request sent",
  connected: "Connected",
};

const loadMonthlyCommunity = (signal: AbortSignal) => communityApi.leaderboard("global", "month", signal);
const loadMonthlyConnections = (signal: AbortSignal) => communityApi.leaderboard("connections", "month", signal);

function CommunityBoard({ openCommunity, onSessionExpired }: {
  openCommunity: (entryPoint: CommunityEntryPoint) => void;
  onSessionExpired: () => void;
}) {
  const [range, setRange] = useState<LeaderboardRange>("week");
  const loadLeaderboard = useCallback((signal: AbortSignal) => communityApi.leaderboard("global", range, signal), [range]);
  const monthly = useCommunityResource(loadMonthlyCommunity, onSessionExpired);
  const selected = useCommunityResource(range === "month" ? null : loadLeaderboard, onSessionExpired);
  const team = useCommunityResource(loadMonthlyConnections, onSessionExpired);
  const leaderboard = range === "month" ? monthly : selected;
  const leaders = leaderboard.value?.entries.filter((entry) => !entry.isYou);
  const you = leaderboard.value?.you;

  return (
    <div className="page community-board">
      <div className="welcome-row">
        <div>
          <h1 className="page-title">Community</h1>
          <p className="page-subtitle">Train together, climb the ranks, and celebrate every win.</p>
        </div>
        <div className="community-board-actions">
          <Button className="secondary-button" onClick={() => openCommunity("connections")}>Manage Community</Button>
          <Button className="primary-button community-board-find" onClick={() => openCommunity("search")}>
            <Icon name="users" size={18} /> Find people
          </Button>
        </div>
      </div>
      <section className="community-banner" aria-label="Global movement">
        <div>
          <Label>Global movement</Label>
          <CommunityLoadState {...monthly} label="monthly points" />
          {monthly.value && (
            <>
              <div className="community-number">{monthly.value.boardPoints.toLocaleString()}</div>
              <span>points earned on the global leaderboard in the last 30 days</span>
            </>
          )}
        </div>
        {monthly.value && (
          <div className="banner-avatars" aria-hidden="true">
            {monthly.value.entries.slice(0, 4).map((entry, index) => (
              <div key={entry.userId} className={"avatar avatar-" + communityAvatarTones[index]}>
                {getInitials(entry.fullName)}
              </div>
            ))}
            {monthly.value.members > 4 && <div className="avatar avatar-more">+{(monthly.value.members - 4).toLocaleString()}</div>}
          </div>
        )}
      </section>
      <div className="community-grid">
        <Card className="leaderboard-card">
          <div className="card-head leaderboard-head">
            <div><Label>Leaderboard</Label><h2 className="section-title">Top movers</h2></div>
            <div className="range-toggle" role="group" aria-label="Leaderboard range">
              {communityBoardRanges.map(([value, label]) => (
                <button key={value} type="button" onClick={() => setRange(value)} aria-pressed={range === value} className={range === value ? "active" : ""}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <CommunityLoadState {...leaderboard} label="leaderboard" />
          {leaders?.length === 0 && <p className="community-note">No other athletes are on this leaderboard yet.</p>}
          <div className="leader-list">
            {leaders?.map((entry, index) => (
              <div className={entry.rank === 1 && index === 0 ? "leader-row winner" : "leader-row"} key={entry.userId}>
                <div className={"rank rank-" + entry.rank}>{entry.rank}</div>
                <div className={"avatar avatar-" + communityAvatarTones[index % communityAvatarTones.length]} aria-hidden="true">{getInitials(entry.fullName)}</div>
                <div className="leader-copy"><strong>{entry.fullName}</strong><span>@{entry.handle}</span></div>
                <div className="leader-score"><Icon name="bolt" size={14} /><strong>{entry.points.toLocaleString()}</strong><span>pts</span></div>
                {entry.connection !== "none" && <span className="community-board-relationship">{communityConnectionLabels[entry.connection]}</span>}
              </div>
            ))}
          </div>
          {you && (
            <div className="your-rank" aria-label="Your rank">
              <div className="rank">{you.rank}</div>
              <div className="avatar avatar-green" aria-hidden="true">{getInitials(you.fullName)}</div>
              <div className="leader-copy"><strong>You</strong><span>@{you.handle}</span></div>
              <div className="leader-score"><Icon name="bolt" size={14} /><strong>{you.points.toLocaleString()}</strong><span>pts</span></div>
            </div>
          )}
        </Card>
        <div className="community-side">
          <Card className="squad-card">
            <div className="card-head">
              <div><Label>Your connections</Label><h2 className="section-title">Team progress</h2></div>
            </div>
            <CommunityLoadState {...team} label="team progress" />
            {team.value && (
              <>
                <div className="squad-score"><strong>{team.value.boardPoints.toLocaleString()}</strong><span>team points</span></div>
                <p>Points earned by you and your connections in the last 30 days.</p>
              </>
            )}
            <Button className="secondary-button community-board-team-action" onClick={() => openCommunity("connections")}>View connections</Button>
          </Card>
          <Card className="invite-card">
            <div className="invite-icon"><Icon name="users" /></div>
            <div><strong>Stronger together</strong><p>Invite friends to connect with you on GatorGainz.</p></div>
            <Button className="secondary-button" onClick={() => openCommunity("invite")}>Share invite</Button>
          </Card>
        </div>
      </div>
    </div>
  );
}

function ProfileLevel({ progression, unavailable }: { progression: LevelProgress | undefined; unavailable: boolean }) {
  const next = progression ? progression.level + 1 : null;
  return (
    <div className="profile-level">
      {progression ? (
        <>
          <div><Label>Level {progression.level}</Label><span>{progression.xpIntoLevel.toLocaleString()} / {progression.xpRequiredForNextLevel.toLocaleString()} XP</span></div>
          <div className="profile-progress" role="progressbar" aria-label={`XP toward Level ${next}`}
            aria-valuemin={0} aria-valuemax={progression.xpRequiredForNextLevel} aria-valuenow={progression.xpIntoLevel}>
            <span style={{ width: `${100 * progression.xpIntoLevel / progression.xpRequiredForNextLevel}%` }} />
          </div>
          <small>{(progression.xpRequiredForNextLevel - progression.xpIntoLevel).toLocaleString()} XP to Level {next}</small>
        </>
      ) : <small role="status">{unavailable ? "Level unavailable." : "Loading XP…"}</small>}
    </div>
  );
}

function Profile({ summary, theme, setTheme, user, onLogout, isLoggingOut, logoutError, onAccountUpdated, onSessionExpired }: { summary: AccountSummary; theme: Theme; setTheme: (theme: Theme) => void; user: UserAccount; onLogout: () => void; isLoggingOut: boolean; logoutError: string; onAccountUpdated: (user: UserAccount) => void; onSessionExpired: () => void }) {
  const [showSettings, setShowSettings] = useState(false);
  const [accountSaving, setAccountSaving] = useState(false);
  const totals = summary.data?.totals;
  const goals = summary.data?.goals;
  const progression = summary.data?.progression;
  const average = totals && totals.workouts > 0 ? Math.round(totals.activeMinutes / totals.workouts) : undefined;
  const memberSince = new Date(user.joinedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  let minutesDetail = "Unavailable";
  if (average !== undefined) minutesDetail = `${average} min average`;
  else if (totals) minutesDetail = "No workouts yet";
  let goalsDetail = "Unavailable";
  if (goals) goalsDetail = goals.length ? `${goals.filter((goal) => goal.status === "active").length} in progress` : "No goals yet";
  return (
    <div className="page" aria-busy={summary.status === "loading"}>
      <div className="welcome-row">
        <PageTitle subtitle="Your training journey, all in one place.">Account</PageTitle>
        <button type="button" className="secondary-button" aria-expanded={showSettings} aria-controls="account-settings-panel"
          onClick={() => setShowSettings((visible) => !visible)}>
          <Icon name="settings" size={17} /> Settings
        </button>
      </div>
      <div id="account-settings-panel" hidden={!showSettings}>
        <Card className="settings-panel">
          <div>
            <Label>Appearance</Label>
            <div className="section-title">Choose your app theme</div>
            <p>Use a bright interface or reduce glare with dark mode.</p>
          </div>
          <div className="theme-options" aria-label="App theme">
            <Button className={theme === "light" ? "active" : ""} onClick={() => setTheme("light")}>
              <span className="theme-preview light-preview"><i /><i /><i /></span>
              <span><strong>Light</strong><small>Bright and clear</small></span>
              {theme === "light" && <Icon name="check" size={16} />}
            </Button>
            <Button className={theme === "dark" ? "active" : ""} onClick={() => setTheme("dark")}>
              <span className="theme-preview dark-preview"><i /><i /><i /></span>
              <span><strong>Dark</strong><small>Easy on the eyes</small></span>
              {theme === "dark" && <Icon name="check" size={16} />}
            </Button>
          </div>
          <Button className="secondary-button logout-button" onClick={onLogout} disabled={isLoggingOut || accountSaving}><Icon name="logout" size={17} /> {isLoggingOut ? "Logging out..." : "Log out of GatorGainz"}</Button>
          {logoutError && <div className="auth-message" role="alert">{logoutError}</div>}
        </Card>
        <AccountSettings user={user} onUpdated={onAccountUpdated} onSessionExpired={onSessionExpired}
          onSaving={setAccountSaving} locked={isLoggingOut} />
      </div>
      <SummaryStatus summary={summary} />
      <Card className="profile-hero">
        <div className="profile-avatar">{getInitials(user.fullName)}{progression && <div className="level-badge">{progression.level}</div>}</div>
        <div className="profile-identity">
          <div className="profile-name" data-testid="profile-name">{user.fullName}</div>
          <span>GatorGainz athlete</span>
          <p>Member since {memberSince}.</p>
        </div>
        <ProfileLevel progression={progression} unavailable={summary.status === "error"} />
      </Card>
      <div className="stats-grid profile-stats">
        <StatCard testId="profile-workouts" icon="check" label="Workouts completed" value={formatCount(totals?.workouts)} detail={totals ? `Since ${memberSince}` : "Unavailable"} color="green" />
        <StatCard testId="profile-xp" icon="bolt" label="Total XP" value={formatCount(totals?.points)} detail={totals ? `${totals.scoredWorkouts} scored workout${totals.scoredWorkouts === 1 ? "" : "s"}` : "Unavailable"} color="yellow" />
        <StatCard testId="profile-minutes" icon="clock" label="Training time" value={formatMinutes(totals?.activeMinutes)} detail={minutesDetail} color="blue" />
        <StatCard testId="profile-goals" icon="trophy" label="Goals completed" value={goals ? `${goals.filter((goal) => goal.status === "completed").length} / ${goals.length}` : UNAVAILABLE} detail={goalsDetail} color="coral" />
      </div>
      <div className="profile-grid">
        <Card className="personal-info">
          <div className="card-head"><div><Label>Account</Label><div className="section-title">Personal information</div></div></div>
          <div className="info-grid">
            <div><span>Full name</span><strong>{user.fullName}</strong></div>
            <div><span>Email address</span><strong data-testid="profile-email">{user.email}</strong></div>
            <div><span>Member since</span><strong>{memberSince}</strong></div>
          </div>
        </Card>
        <Card className="achievements">
          <div className="card-head"><div><Label>Goals</Label><div className="section-title">Goal progress</div></div></div>
          {goals === undefined && <p className="empty-message">Goal progress is unavailable.</p>}
          {goals?.length === 0 && <p className="empty-message">No goals yet. Add one from Log workout.</p>}
          {goals && goals.length > 0 && (
            <div className="profile-goals">
              {goals.map((goal) => (
                <div key={goal.id} data-testid="profile-goal">
                  <div><strong>{goal.title}</strong><span>{goal.percentComplete}%</span></div>
                  <small>{goal.completedWorkouts} / {goal.targetWorkouts} workouts · {GOAL_STATUS_LABEL[goal.status]} · {formatDay(goal.startDate)}–{formatDay(goal.targetDate, true)}</small>
                  <div className="goal-bar"><i style={{ width: `${goal.percentComplete}%` }} /></div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

type AccountSummary = ReturnType<typeof useAccountSummary>;

function AuthenticatedApp({ currentUser, theme, setTheme, onLogout, onSessionExpired, onAccountChanged, onAccountUpdated }: { currentUser: UserAccount; theme: Theme; setTheme: (theme: Theme) => void; onLogout: () => Promise<void>; onSessionExpired: () => void; onAccountChanged: () => void; onAccountUpdated: (user: UserAccount) => void }) {
  const [tab, setTab] = useState<Tab>(() => pendingInvite() ? "community" : "home");
  const [communityEntryPoint, setCommunityEntryPoint] = useState<CommunityEntryPoint | null>(() => pendingInvite() ? "connections" : null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [sessionToastPoints, setSessionToastPoints] = useState<number | null>(null);
  const [levelUp, setLevelUp] = useState<number | null>(null);
  const previousLevel = useRef<number | null>(null);
  const summary = useAccountSummary(currentUser.id, { onSessionExpired, onAccountChanged });
  const points = summary.data?.totals.points;
  const level = summary.data?.progression.level;
  const titles = useMemo(() => ({ home: "Overview", log: "Log workout", community: "Community", profile: "Account" }), []);

  useEffect(() => {
    // Superseded browser-only session list from the sample dashboard. Server data replaces it.
    try {
      window.localStorage.removeItem(accountStorageKey(completedSessionsStorageKey, currentUser.id));
    } catch {
      // Storage can be unavailable; nothing private is read from it here.
    }
  }, [currentUser.id]);
  useEffect(() => {
    if (level === undefined) return;
    if (previousLevel.current !== null && level > previousLevel.current) setLevelUp(level);
    previousLevel.current = level;
  }, [level]);
  useEffect(() => {
    if (sessionToastPoints === null && levelUp === null) return;
    const timer = window.setTimeout(() => {
      setSessionToastPoints(null);
      setLevelUp(null);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [sessionToastPoints, levelUp]);

  const { refresh } = summary;

  function navigate(nextTab: Tab) {
    setCommunityEntryPoint(null);
    setTab(nextTab);
  }

  function openCommunity(entryPoint: CommunityEntryPoint) {
    setCommunityEntryPoint(entryPoint);
    setTab("community");
  }

  function completeSession(session: CompletedSession) {
    if (session.created) setSessionToastPoints(session.earned);
    void refresh();
  }
  const accountUpdated = useCallback((saved: UserAccount) => {
    onAccountUpdated(saved);
    // AccountSettings also reports the account on load; refresh only when something changed.
    if (saved.fullName !== currentUser.fullName || saved.email !== currentUser.email) void refresh();
  }, [currentUser.email, currentUser.fullName, onAccountUpdated, refresh]);
  async function logout() {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    setLogoutError("");
    try {
      await onLogout();
    } catch (error) {
      setLogoutError(`Could not log out. ${getAuthErrorMessage(error)}`);
    } finally {
      setIsLoggingOut(false);
    }
  }

  return (
    <>
      <Sidebar tab={tab} setTab={navigate} user={currentUser} level={level} />
      <main className="main-area">
        <TopBar title={titles[tab]} points={points} goCommunity={() => openCommunity("connections")} />
        {tab === "home" && <Dashboard goLog={() => navigate("log")} summary={summary} user={currentUser} />}
        {tab === "log" && <WorkoutLogger userId={currentUser.id} onComplete={completeSession} onGoalsChanged={() => void refresh()} onSessionExpired={onSessionExpired} />}
        {tab === "community" && (communityEntryPoint
          ? <Community key={communityEntryPoint} entryPoint={communityEntryPoint} onBack={() => setCommunityEntryPoint(null)} onSessionExpired={onSessionExpired} />
          : <CommunityBoard openCommunity={openCommunity} onSessionExpired={onSessionExpired} />)}
        {tab === "profile" && <Profile summary={summary} theme={theme} setTheme={setTheme} user={currentUser} onLogout={logout} isLoggingOut={isLoggingOut} logoutError={logoutError} onAccountUpdated={accountUpdated} onSessionExpired={onSessionExpired} />}
        {(levelUp !== null || sessionToastPoints !== null) && (
          <div className="session-toast" role="status"><Icon name="bolt" size={17} />
            {levelUp !== null ? `Level ${levelUp} reached!` : `Session XP +${sessionToastPoints?.toLocaleString()}`}
          </div>
        )}
      </main>
    </>
  );
}

function SessionStatus({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <main className="auth-page">
      <div className="auth-brand"><Logo /><span>Train. Track. Rise.</span></div>
      <Card className="auth-card">
        <div className="auth-icon"><Icon name="lock" size={24} /></div>
        <div className="auth-title">{error ? "Let's reconnect" : "Welcome to GatorGainz"}</div>
        {error
          ? <><div className="auth-message" role="alert">We could not check your session. {error}</div><Button className="primary-button auth-submit" onClick={onRetry}>Try again <Icon name="arrow" size={17} /></Button></>
          : <p className="auth-subtitle" role="status">Checking your session...</p>}
      </Card>
      <div className="auth-stripe"><i /><i /></div>
    </main>
  );
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [authNotice, setAuthNotice] = useState("");
  const [theme, setTheme] = useState<Theme>(() => {
    const savedTheme = window.localStorage.getItem("gatorgainz-theme");
    if (savedTheme === "light" || savedTheme === "dark") return savedTheme;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  useEffect(() => {
    captureInviteFromUrl();
    // Old prototype accounts are not credentials for server accounts.
    try {
      window.localStorage.removeItem("gatorgainz-accounts");
      window.localStorage.removeItem("gatorgainz-current-user");
    } catch {
      // Cookie sessions can still work when browser storage is unavailable.
    }
  }, []);

  useEffect(() => {
    let active = true;
    // Unmount any signed-in screen first, so a different account never inherits its values.
    setCurrentUser(null);
    setIsCheckingSession(true);
    setSessionError("");
    getCurrentUser()
      .then((user) => {
        if (active) setCurrentUser(user);
      })
      .catch((error: unknown) => {
        if (active) setSessionError(getAuthErrorMessage(error));
      })
      .finally(() => {
        if (active) setIsCheckingSession(false);
      });
    return () => { active = false; };
  }, [sessionAttempt]);

  useEffect(() => {
    window.localStorage.setItem("gatorgainz-theme", theme);
  }, [theme]);

  async function logout() {
    await logoutAccount();
    setAuthNotice("");
    setCurrentUser(null);
  }
  /** Any private request answered 401: drop every private display and return to sign-in. */
  const expireSession = useCallback(() => {
    setCurrentUser(null);
    setAuthNotice("Your session expired. Log in again to continue.");
  }, []);
  /** The cookie now belongs to another account (e.g. signed in from another tab): re-check it. */
  const accountChanged = useCallback(() => setSessionAttempt((attempt) => attempt + 1), []);
  const applyAccount = useCallback((saved: UserAccount) => {
    setCurrentUser((current) => current?.id === saved.id ? saved : current);
  }, []);
  function authenticated(user: UserAccount) {
    setAuthNotice("");
    setCurrentUser(user);
  }

  let screen: ReactNode;
  if (isCheckingSession || sessionError) {
    screen = <SessionStatus error={sessionError} onRetry={() => setSessionAttempt((attempt) => attempt + 1)} />;
  } else if (currentUser) {
    screen = <AuthenticatedApp key={currentUser.id} currentUser={currentUser} theme={theme} setTheme={setTheme} onLogout={logout} onSessionExpired={expireSession} onAccountChanged={accountChanged} onAccountUpdated={applyAccount} />;
  } else {
    screen = <AuthScreen notice={authNotice} onAuthenticated={authenticated} />;
  }
  return <div className={`app-shell${currentUser ? "" : " auth-shell"}`} data-theme={theme}>{screen}</div>;
}
