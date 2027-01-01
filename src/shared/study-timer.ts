import * as Logic from './logic';
import type {
  DailyStudyLog,
  DailyStudyLogInput,
  FieldValidationResult,
  GroupBoardMember,
  StudyGroup,
  StudySession,
  StudyStore,
  SupabaseConfig,
  SyncPayload,
  TimerSessionPatch,
  TimerState,
  TimerStatus,
  ValidationResult,
  WeeklyMemberRow,
} from './types';

export const RESET_HOUR = 6;
export const MAX_DAY_SECONDS = 24 * 3600;
export const MAX_HISTORY_DAYS = 180;
export const DISPLAY_NAME_MAX = 32;
export const GROUP_NAME_MAX = 48;
export const SUBJECT_MAX = 60;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const STATUSES = new Set<TimerStatus>(['idle', 'studying', 'break']);

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function asDate(now?: Date | number): Date {
  if (now instanceof Date) return now;
  if (typeof now === 'number' && Number.isFinite(now)) return new Date(now);
  return new Date();
}

// Local YYYY-MM-DD (never UTC toISOString).
export function toLocalISODate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// Study day rolls over at 06:00 local time; 00:00–05:59 belongs to the previous calendar day.
export function studyDayKey(now?: Date | number, resetHour = RESET_HOUR): string {
  const d = asDate(now);
  const shifted = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    d.getHours() - resetHour,
    d.getMinutes(),
    d.getSeconds()
  );
  return toLocalISODate(shifted);
}

// Epoch ms when the given study day (YYYY-MM-DD) starts (at local 06:00:00).
export function studyDayBoundaryMs(studyDayISO: string, resetHour = RESET_HOUR): number {
  const m = ISO_RE.exec(String(studyDayISO || ''));
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], resetHour, 0, 0, 0).getTime();
}

// Epoch ms of the next 06:00 local reset after `now`.
export function nextResetAt(now?: Date | number, resetHour = RESET_HOUR): number {
  const d = asDate(now);
  const todayReset = new Date(d.getFullYear(), d.getMonth(), d.getDate(), resetHour, 0, 0, 0);
  if (d.getTime() < todayReset.getTime()) return todayReset.getTime();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, resetHour, 0, 0, 0).getTime();
}

// "Thu 1 Jan"
export function formatStudyDayLabel(studyDayISO: string): string {
  const m = ISO_RE.exec(String(studyDayISO || ''));
  if (!m) return '';
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function cleanSubject(s: unknown): string {
  return String(s == null ? '' : s).trim().replace(/\s+/g, ' ').slice(0, SUBJECT_MAX);
}

function clampSeconds(n: unknown): number {
  const v = Math.floor(Number(n) || 0);
  if (!Number.isFinite(v) || v < 0) return 0;
  return Math.min(MAX_DAY_SECONDS, v);
}

export function emptyTimer(nowMs = Date.now(), resetHour = RESET_HOUR): TimerState {
  return {
    day: studyDayKey(nowMs, resetHour),
    dailySeconds: 0,
    status: 'idle',
    sessionSeconds: 0,
    startedAt: null,
    sessionStartedAt: null,
    subject: '',
    sessions: [],
  };
}

function normalizeSession(raw: unknown): StudySession | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const seconds = clampSeconds(s.seconds);
  if (seconds < 1) return null;
  const endedAt = typeof s.endedAt === 'number' && Number.isFinite(s.endedAt) ? s.endedAt : 0;
  const startedAt = typeof s.startedAt === 'number' && Number.isFinite(s.startedAt)
    ? s.startedAt
    : Math.max(0, endedAt - seconds * 1000);
  return {
    id: typeof s.id === 'string' && s.id ? s.id : `sess_${endedAt}_${seconds}`,
    startedAt,
    endedAt,
    seconds,
    subject: cleanSubject(s.subject),
    loggedEntryId: typeof s.loggedEntryId === 'string' && s.loggedEntryId ? s.loggedEntryId : null,
  };
}

function parseTimerRaw(raw: unknown, nowMs = Date.now(), resetHour = RESET_HOUR): TimerState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyTimer(nowMs, resetHour);
  const r = raw as Record<string, unknown>;
  const day = typeof r.day === 'string' && Logic.isValidISODate(r.day) ? r.day : studyDayKey(nowMs, resetHour);
  const status: TimerStatus = typeof r.status === 'string' && STATUSES.has(r.status as TimerStatus)
    ? (r.status as TimerStatus)
    : 'idle';
  const startedAt = status === 'studying' && typeof r.startedAt === 'number' && Number.isFinite(r.startedAt)
    ? r.startedAt
    : null;
  const effectiveStatus: TimerStatus = status === 'studying' && !startedAt ? 'idle' : status;
  const sessionStartedAt = effectiveStatus !== 'idle' && typeof r.sessionStartedAt === 'number' && Number.isFinite(r.sessionStartedAt)
    ? r.sessionStartedAt
    : startedAt;
  const sessions = Array.isArray(r.sessions)
    ? r.sessions.map(normalizeSession).filter((x): x is StudySession => x !== null).slice(0, 100)
    : [];

  return {
    day,
    dailySeconds: clampSeconds(r.dailySeconds),
    status: effectiveStatus,
    sessionSeconds: effectiveStatus === 'idle' ? 0 : clampSeconds(r.sessionSeconds),
    startedAt,
    sessionStartedAt,
    subject: cleanSubject(r.subject),
    sessions,
  };
}

export function normalizeTimer(raw: unknown, nowMs = Date.now(), resetHour = RESET_HOUR): TimerState {
  return rolloverTimer(parseTimerRaw(raw, nowMs, resetHour), nowMs, resetHour);
}

// Ensures the timer belongs to the current 6:00 AM study day.
export function rolloverTimer(
  timer: TimerState | null | undefined,
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): TimerState {
  const curDay = studyDayKey(nowMs, resetHour);
  const base = timer || emptyTimer(nowMs, resetHour);

  if (base.day === curDay) {
    const startedAt = base.status === 'studying' && base.startedAt !== null && Number.isFinite(base.startedAt)
      ? Math.min(base.startedAt, nowMs)
      : null;
    return {
      ...base,
      status: base.status === 'studying' && !startedAt ? 'idle' : base.status,
      startedAt,
    };
  }

  // Study day has rolled over past 06:00.
  const boundary = studyDayBoundaryMs(curDay, resetHour);
  if (
    base.status === 'studying'
    && base.startedAt !== null
    && Number.isFinite(base.startedAt)
    && base.startedAt <= nowMs
    && (nowMs - base.startedAt) <= MAX_DAY_SECONDS * 1000
  ) {
    const carriedStart = Math.max(base.startedAt, boundary);
    return {
      day: curDay,
      dailySeconds: 0,
      status: 'studying',
      sessionSeconds: 0,
      startedAt: carriedStart,
      sessionStartedAt: carriedStart,
      subject: cleanSubject(base.subject),
      sessions: [],
    };
  }

  return emptyTimer(nowMs, resetHour);
}

export function currentSessionSeconds(timer: TimerState, nowMs = Date.now(), resetHour = RESET_HOUR): number {
  const t = rolloverTimer(timer, nowMs, resetHour);
  if (t.status === 'idle') return 0;
  const running = t.status === 'studying' && t.startedAt !== null && Number.isFinite(t.startedAt)
    ? Math.max(0, Math.floor((nowMs - t.startedAt) / 1000))
    : 0;
  return clampSeconds(t.sessionSeconds + running);
}

export function todayTotalSeconds(timer: TimerState, nowMs = Date.now(), resetHour = RESET_HOUR): number {
  const t = rolloverTimer(timer, nowMs, resetHour);
  return clampSeconds(t.dailySeconds + currentSessionSeconds(t, nowMs, resetHour));
}

export function startTimer(
  timer: TimerState,
  opts: { subject?: string } = {},
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): TimerState {
  const t = rolloverTimer(timer, nowMs, resetHour);
  const subject = opts.subject !== undefined ? cleanSubject(opts.subject) : t.subject;

  if (t.status === 'studying') {
    return { ...t, subject };
  }
  if (t.status === 'break') {
    return { ...t, status: 'studying', startedAt: nowMs, subject };
  }
  return {
    ...t,
    status: 'studying',
    sessionSeconds: 0,
    startedAt: nowMs,
    sessionStartedAt: nowMs,
    subject,
  };
}

export function pauseTimer(timer: TimerState, nowMs = Date.now(), resetHour = RESET_HOUR): TimerState {
  const t = rolloverTimer(timer, nowMs, resetHour);
  if (t.status !== 'studying') return t;
  return {
    ...t,
    status: 'break',
    sessionSeconds: currentSessionSeconds(t, nowMs, resetHour),
    startedAt: null,
  };
}

export function resumeTimer(timer: TimerState, nowMs = Date.now(), resetHour = RESET_HOUR): TimerState {
  const t = rolloverTimer(timer, nowMs, resetHour);
  if (t.status !== 'break') return t;
  return {
    ...t,
    status: 'studying',
    startedAt: nowMs,
  };
}

export function stopTimer(
  timer: TimerState,
  opts: { id?: string } = {},
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): { timer: TimerState; session: StudySession | null } {
  const t = rolloverTimer(timer, nowMs, resetHour);
  if (t.status === 'idle') return { timer: t, session: null };

  const elapsed = currentSessionSeconds(t, nowMs, resetHour);
  const dailySeconds = clampSeconds(t.dailySeconds + elapsed);
  let session: StudySession | null = null;
  let sessions = t.sessions.slice();

  if (elapsed >= 1) {
    session = {
      id: opts.id || `sess_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
      startedAt: t.sessionStartedAt !== null && Number.isFinite(t.sessionStartedAt)
        ? t.sessionStartedAt
        : (nowMs - elapsed * 1000),
      endedAt: nowMs,
      seconds: elapsed,
      subject: t.subject,
      loggedEntryId: null,
    };
    sessions = [session, ...sessions].slice(0, 100);
  }

  return {
    timer: {
      ...t,
      dailySeconds,
      status: 'idle',
      sessionSeconds: 0,
      startedAt: null,
      sessionStartedAt: null,
      sessions,
    },
    session,
  };
}

export function setTimerSubject(
  timer: TimerState,
  subject: string,
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): TimerState {
  const t = rolloverTimer(timer, nowMs, resetHour);
  return { ...t, subject: cleanSubject(subject) };
}

// Edits a completed timer session while keeping timings and dailySeconds consistent.
export function editTimerSession(
  timer: TimerState,
  sessionId: string,
  patch: TimerSessionPatch,
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): TimerState {
  const t = normalizeTimer(timer, nowMs, resetHour);
  const idx = t.sessions.findIndex((s) => s.id === sessionId);
  if (idx === -1) return t;

  const existing = t.sessions[idx];
  const nextSubject = patch.subject !== undefined ? cleanSubject(patch.subject) : existing.subject;

  let nextStartedAt = existing.startedAt;
  let nextEndedAt = existing.endedAt;
  let nextSeconds = existing.seconds;

  const hasStart = patch.startedAt !== undefined;
  const hasEnd = patch.endedAt !== undefined;
  const hasSeconds = patch.seconds !== undefined;

  if (hasStart && hasEnd) {
    if (!Number.isFinite(patch.startedAt) || !Number.isFinite(patch.endedAt) || patch.endedAt! <= patch.startedAt!) {
      throw new Error('End time must be after start time.');
    }
    const computed = clampSeconds((patch.endedAt! - patch.startedAt!) / 1000);
    if (computed < 1) {
      throw new Error('Session duration must be at least 1 second.');
    }
    nextStartedAt = patch.startedAt!;
    nextSeconds = computed;
    nextEndedAt = nextStartedAt + nextSeconds * 1000;
  } else if (hasSeconds) {
    if (typeof patch.seconds !== 'number' || !Number.isFinite(patch.seconds) || patch.seconds <= 0) {
      throw new Error('Session duration must be greater than 0.');
    }
    nextSeconds = Math.min(MAX_DAY_SECONDS, Math.max(1, Math.round(patch.seconds)));
    if (hasEnd) {
      if (!Number.isFinite(patch.endedAt)) throw new Error('Invalid end time.');
      nextEndedAt = patch.endedAt!;
      nextStartedAt = nextEndedAt - nextSeconds * 1000;
    } else {
      if (hasStart && !Number.isFinite(patch.startedAt)) throw new Error('Invalid start time.');
      nextStartedAt = hasStart ? patch.startedAt! : existing.startedAt;
      nextEndedAt = nextStartedAt + nextSeconds * 1000;
    }
  } else if (hasStart) {
    if (!Number.isFinite(patch.startedAt) || existing.endedAt <= patch.startedAt!) {
      throw new Error('Start time must be before end time.');
    }
    const computed = clampSeconds((existing.endedAt - patch.startedAt!) / 1000);
    if (computed < 1) {
      throw new Error('Session duration must be at least 1 second.');
    }
    nextStartedAt = patch.startedAt!;
    nextSeconds = computed;
    nextEndedAt = nextStartedAt + nextSeconds * 1000;
  } else if (hasEnd) {
    if (!Number.isFinite(patch.endedAt) || patch.endedAt! <= existing.startedAt) {
      throw new Error('End time must be after start time.');
    }
    const computed = clampSeconds((patch.endedAt! - existing.startedAt) / 1000);
    if (computed < 1) {
      throw new Error('Session duration must be at least 1 second.');
    }
    nextEndedAt = patch.endedAt!;
    nextSeconds = computed;
    nextStartedAt = nextEndedAt - nextSeconds * 1000;
  } else {
    nextEndedAt = nextStartedAt + nextSeconds * 1000;
  }

  const delta = nextSeconds - existing.seconds;
  const dailySeconds = Math.max(0, Math.min(MAX_DAY_SECONDS, t.dailySeconds + delta));
  const updated: StudySession = {
    ...existing,
    subject: nextSubject,
    startedAt: nextStartedAt,
    endedAt: nextEndedAt,
    seconds: nextSeconds,
  };
  const sessions = t.sessions.slice();
  sessions[idx] = updated;

  return {
    ...t,
    dailySeconds,
    sessions,
  };
}

// Removes a completed timer session and subtracts its duration from dailySeconds.
export function deleteTimerSession(
  timer: TimerState,
  sessionId: string,
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): TimerState {
  const t = normalizeTimer(timer, nowMs, resetHour);
  const target = t.sessions.find((s) => s.id === sessionId);
  if (!target) return t;

  const sessions = t.sessions.filter((s) => s.id !== sessionId);
  const dailySeconds = Math.max(0, Math.min(MAX_DAY_SECONDS, t.dailySeconds - target.seconds));
  return {
    ...t,
    dailySeconds,
    sessions,
  };
}

// Payload sent to Supabase RPCs.
export function syncPayload(
  timer: TimerState,
  displayName?: string,
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): SyncPayload {
  const t = rolloverTimer(timer, nowMs, resetHour);
  const accumulated = timerAccumulatedSeconds(t);
  return {
    display_name: String(displayName || '').trim().slice(0, DISPLAY_NAME_MAX) || 'Student',
    study_day: t.day,
    accumulated_seconds: accumulated,
    status: t.status,
    started_at: t.status === 'studying' && t.startedAt !== null && Number.isFinite(t.startedAt)
      ? new Date(t.startedAt).toISOString()
      : null,
    subject: t.subject || '',
  };
}

// ---------- Daily History & Weekly Aggregation ----------

export function timerAccumulatedSeconds(timer: TimerState): number {
  return clampSeconds(timer.dailySeconds + (timer.status === 'idle' ? 0 : timer.sessionSeconds));
}

export function finalizedDaySeconds(
  timer: TimerState,
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): { day: string; seconds: number } {
  const curDay = studyDayKey(nowMs, resetHour);
  if (timer.day === curDay) {
    return { day: timer.day, seconds: todayTotalSeconds(timer, nowMs, resetHour) };
  }
  const base = timerAccumulatedSeconds(timer);
  if (
    timer.status === 'studying'
    && timer.startedAt !== null
    && Number.isFinite(timer.startedAt)
    && timer.startedAt <= nowMs
    && (nowMs - timer.startedAt) <= MAX_DAY_SECONDS * 1000
  ) {
    const nextBoundary = Logic.isValidISODate(timer.day)
      ? studyDayBoundaryMs(Logic.addDays(timer.day, 1), resetHour)
      : NaN;
    const end = Number.isFinite(nextBoundary) ? Math.min(nowMs, nextBoundary) : nowMs;
    const extra = Math.max(0, Math.floor((end - timer.startedAt) / 1000));
    return { day: timer.day, seconds: clampSeconds(base + extra) };
  }
  return { day: timer.day, seconds: base };
}

export function normalizeDailyHistory(raw: unknown, maxDays = MAX_HISTORY_DAYS): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: Array<[string, number]> = [];
  for (const [day, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!Logic.isValidISODate(day)) continue;
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    entries.push([day, clampSeconds(val)]);
  }
  entries.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  const out: Record<string, number> = {};
  for (const [day, secs] of entries.slice(0, Math.max(0, maxDays))) {
    out[day] = secs;
  }
  return out;
}

export function recordTimerInHistory(
  history: Record<string, number> | undefined,
  timer: TimerState,
  nowMs = Date.now(),
  resetHour = RESET_HOUR
): Record<string, number> {
  const next = normalizeDailyHistory(history);
  if (!Logic.isValidISODate(timer.day)) return next;

  const curDay = studyDayKey(nowMs, resetHour);
  if (timer.day === curDay) {
    const secs = timerAccumulatedSeconds(timer);
    if (secs > 0 || Object.prototype.hasOwnProperty.call(next, timer.day)) {
      next[timer.day] = secs;
    }
  } else {
    const finalized = finalizedDaySeconds(timer, nowMs, resetHour);
    if (finalized.seconds > 0 || Object.prototype.hasOwnProperty.call(next, finalized.day)) {
      next[finalized.day] = finalized.seconds;
    }
  }
  return normalizeDailyHistory(next);
}

export function historyLogEntries(
  history: Record<string, number> | undefined,
  timer: TimerState,
  nowMs = Date.now(),
  maxEntries = 90
): DailyStudyLogInput[] {
  const merged = normalizeDailyHistory(history);
  const current = syncPayload(timer, undefined, nowMs);
  if (current.accumulated_seconds > 0 || Object.prototype.hasOwnProperty.call(merged, current.study_day)) {
    merged[current.study_day] = current.accumulated_seconds;
  }
  return Object.keys(merged)
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .slice(0, Math.max(0, maxEntries))
    .map((study_day) => ({
      study_day,
      accumulated_seconds: merged[study_day],
    }));
}

export function weekDays(weekStartISO: string): string[] {
  const base = Logic.isValidISODate(weekStartISO) ? weekStartISO : Logic.todayLocal();
  const monday = Logic.weekStart(base);
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    days.push(Logic.addDays(monday, i));
  }
  return days;
}

// ---------- Group member live leaderboard ----------

export interface MemberStatusInput {
  study_day: string;
  accumulated_seconds: number;
  status: TimerStatus | string;
  started_at: string | number | null;
  display_name?: string;
}

export function memberEffectiveStatus(
  member: MemberStatusInput | null | undefined,
  currentStudyDay: string
): TimerStatus {
  if (!member || member.study_day !== currentStudyDay) return 'idle';
  return STATUSES.has(member.status as TimerStatus) ? (member.status as TimerStatus) : 'idle';
}

export function memberLiveSeconds(
  member: MemberStatusInput | null | undefined,
  currentStudyDay: string,
  nowMs = Date.now()
): number {
  if (!member || member.study_day !== currentStudyDay) return 0;
  const base = clampSeconds(member.accumulated_seconds);
  if (member.status === 'studying' && member.started_at !== null && member.started_at !== '') {
    const startedMs = typeof member.started_at === 'number'
      ? member.started_at
      : Date.parse(member.started_at);
    if (Number.isFinite(startedMs)) {
      const delta = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
      return clampSeconds(base + delta);
    }
  }
  return base;
}

const STATUS_RANK: Record<TimerStatus, number> = { studying: 2, break: 1, idle: 0 };

export function sortMembers<T extends MemberStatusInput>(
  members: T[] | null | undefined,
  currentStudyDay: string,
  nowMs = Date.now()
): Array<T & { effectiveStatus: TimerStatus; liveSeconds: number }> {
  return (Array.isArray(members) ? members : [])
    .map((m) => ({
      ...m,
      effectiveStatus: memberEffectiveStatus(m, currentStudyDay),
      liveSeconds: memberLiveSeconds(m, currentStudyDay, nowMs),
    }))
    .sort((a, b) => {
      if (b.liveSeconds !== a.liveSeconds) return b.liveSeconds - a.liveSeconds;
      const sa = STATUS_RANK[a.effectiveStatus] || 0;
      const sb = STATUS_RANK[b.effectiveStatus] || 0;
      if (sb !== sa) return sb - sa;
      return String(a.display_name || '').localeCompare(String(b.display_name || ''), undefined, { sensitivity: 'base' });
    });
}

export function buildWeeklyMemberRows(opts: {
  members: GroupBoardMember[];
  logs: DailyStudyLog[];
  weekStart: string;
  currentStudyDay: string;
  nowMs?: number;
  selfUserId?: string;
  selfTimer?: TimerState;
  selfDailyHistory?: Record<string, number>;
}): WeeklyMemberRow[] {
  const days = weekDays(opts.weekStart);
  const nowMs = opts.nowMs ?? Date.now();
  const logsMap: Record<string, Record<string, number>> = {};
  for (const log of Array.isArray(opts.logs) ? opts.logs : []) {
    if (!log || typeof log.user_id !== 'string' || typeof log.study_day !== 'string') continue;
    if (!logsMap[log.user_id]) logsMap[log.user_id] = {};
    logsMap[log.user_id][log.study_day] = clampSeconds(log.accumulated_seconds);
  }

  return (Array.isArray(opts.members) ? opts.members : [])
    .map((member) => {
      const isSelf = Boolean(opts.selfUserId && member.user_id === opts.selfUserId && opts.selfTimer);
      const memberLogs = logsMap[member.user_id] || {};
      const dailySecondsByDay: Record<string, number> = {};
      let totalSeconds = 0;

      for (const day of days) {
        let secs = 0;
        if (day === opts.currentStudyDay) {
          secs = isSelf && opts.selfTimer
            ? todayTotalSeconds(opts.selfTimer, nowMs)
            : memberLiveSeconds(member, opts.currentStudyDay, nowMs);
        } else {
          if (Object.prototype.hasOwnProperty.call(memberLogs, day)) {
            secs = memberLogs[day];
          } else if (member.study_day === day) {
            secs = clampSeconds(member.accumulated_seconds);
          }
          if (isSelf && opts.selfDailyHistory && Object.prototype.hasOwnProperty.call(opts.selfDailyHistory, day)) {
            secs = clampSeconds(opts.selfDailyHistory[day]);
          }
        }
        dailySecondsByDay[day] = secs;
        totalSeconds += secs;
      }

      let effectiveStatus: TimerStatus;
      let subject: string;
      if (isSelf && opts.selfTimer) {
        const selfRolled = rolloverTimer(opts.selfTimer, nowMs);
        effectiveStatus = selfRolled.day === opts.currentStudyDay ? selfRolled.status : 'idle';
        subject = selfRolled.day === opts.currentStudyDay ? selfRolled.subject : '';
      } else {
        effectiveStatus = memberEffectiveStatus(member, opts.currentStudyDay);
        subject = member.subject || '';
      }

      return {
        user_id: member.user_id,
        display_name: member.display_name,
        effectiveStatus,
        subject,
        dailySecondsByDay,
        totalSeconds,
      };
    })
    .sort((a, b) => {
      if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
      const sa = STATUS_RANK[a.effectiveStatus] || 0;
      const sb = STATUS_RANK[b.effectiveStatus] || 0;
      if (sb !== sa) return sb - sa;
      return String(a.display_name || '').localeCompare(String(b.display_name || ''), undefined, { sensitivity: 'base' });
    });
}

// ---------- Formatting ----------

export function formatClockHMS(totalSeconds: number): string {
  const s = clampSeconds(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
}

export function formatShortDuration(totalSeconds: number): string {
  const s = clampSeconds(totalSeconds);
  if (s === 0) return '0m';
  if (s < 60) return `${s}s`;
  const totalMin = Math.floor(s / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function formatTimeOfDay(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '';
  const d = new Date(epochMs);
  const h = d.getHours();
  const m = d.getMinutes();
  const h12 = h % 12 || 12;
  return `${h12}:${pad2(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

// Converts elapsed seconds into a valid Goal entry hours value (0.01..24).
export function secondsToLogHours(seconds: number): number {
  const s = clampSeconds(seconds);
  const rounded = Math.round(((s / 3600) + Number.EPSILON) * 100) / 100;
  return Math.min(24, Math.max(0.01, rounded));
}

// ---------- Validation ----------

export function validateDisplayName(name: unknown): ValidationResult<string> {
  const trimmed = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (!trimmed) return { ok: false, error: 'Enter your display name.' };
  if (trimmed.length > DISPLAY_NAME_MAX) {
    return { ok: false, error: `Keep your name under ${DISPLAY_NAME_MAX} characters.` };
  }
  return { ok: true, value: trimmed };
}

export function validateGroupName(name: unknown): ValidationResult<string> {
  const trimmed = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (!trimmed) return { ok: false, error: 'Enter a group name.' };
  if (trimmed.length > GROUP_NAME_MAX) {
    return { ok: false, error: `Keep the group name under ${GROUP_NAME_MAX} characters.` };
  }
  return { ok: true, value: trimmed };
}

export function normalizeInviteCode(code: unknown): string {
  const clean = String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

export function validateInviteCode(code: unknown): ValidationResult<string> {
  const clean = String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 4 || clean.length > 12) {
    return { ok: false, error: 'Enter the invite code from your friend (e.g. K7M-4NP).' };
  }
  return { ok: true, value: normalizeInviteCode(clean) };
}

export function validateSupabaseConfig(
  cfg: { url?: unknown; anonKey?: unknown } = {}
): FieldValidationResult<SupabaseConfig> {
  const errors: Record<string, string> = {};
  const u = String(cfg.url == null ? '' : cfg.url).trim().replace(/\/+$/, '');
  const k = String(cfg.anonKey == null ? '' : cfg.anonKey).trim();

  if (!u) {
    errors.url = 'Enter your Supabase Project URL.';
  } else {
    try {
      const parsed = new URL(u);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        errors.url = 'Project URL must start with https://';
      }
    } catch {
      errors.url = 'Enter a valid URL (e.g. https://xyz.supabase.co).';
    }
  }

  if (!k) {
    errors.anonKey = 'Enter your Supabase publishable or anon key.';
  } else if (k.startsWith('sb_secret_')) {
    errors.anonKey = 'Never use a secret key here — use the publishable key (sb_publishable_...).';
  } else if (k.length < 20) {
    errors.anonKey = 'That key looks too short.';
  }

  const ok = Object.keys(errors).length === 0;
  return ok ? { ok: true, errors, value: { url: u, anonKey: k } } : { ok: false, errors };
}

// ---------- Study Store normalization ----------

function randomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function normalizeGroupMeta(g: unknown): StudyGroup | null {
  if (!g || typeof g !== 'object') return null;
  const raw = g as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Study Group',
    invite_code: typeof raw.invite_code === 'string' ? raw.invite_code : '',
    member_count: Number.isFinite(Number(raw.member_count)) ? Number(raw.member_count) : 1,
    studying_count: Number.isFinite(Number(raw.studying_count)) ? Number(raw.studying_count) : 0,
  };
}

export function emptyStudyStore(nowMs = Date.now()): StudyStore {
  return {
    profile: {
      userId: randomUuid(),
      secret: randomUuid(),
      displayName: 'Student',
    },
    timer: emptyTimer(nowMs),
    activeGroupId: null,
    groups: [],
    dailyHistory: {},
    pendingSync: false,
    lastSyncedAt: null,
  };
}

// Normalizes persisted study-groups.json data while tolerating legacy supabaseOverride.
export function normalizeStudyStore(
  raw: unknown,
  nowMs = Date.now()
): { store: StudyStore; needsSave: boolean; rolledOver: boolean } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { store: emptyStudyStore(nowMs), needsSave: true, rolledOver: false };
  }
  const obj = raw as Record<string, unknown>;
  const p = obj.profile && typeof obj.profile === 'object' ? (obj.profile as Record<string, unknown>) : {};
  const hasUserId = typeof p.userId === 'string' && p.userId.length >= 1 && p.userId.length <= 80;
  const hasSecret = typeof p.secret === 'string' && p.secret.length >= 16 && p.secret.length <= 128;
  const nameCheck = validateDisplayName(p.displayName);

  const seenIds = new Set<string>();
  const groups: StudyGroup[] = [];
  if (Array.isArray(obj.groups)) {
    for (const item of obj.groups) {
      const norm = normalizeGroupMeta(item);
      if (norm && !seenIds.has(norm.id)) {
        seenIds.add(norm.id);
        groups.push(norm);
      }
    }
  }

  const activeGroupId =
    typeof obj.activeGroupId === 'string' && seenIds.has(obj.activeGroupId)
      ? obj.activeGroupId
      : groups[0]?.id || null;

  const rawTimerObj = obj.timer && typeof obj.timer === 'object' && !Array.isArray(obj.timer)
    ? (obj.timer as Record<string, unknown>)
    : null;
  const rawTimerDay = rawTimerObj && typeof rawTimerObj.day === 'string' && Logic.isValidISODate(rawTimerObj.day)
    ? rawTimerObj.day
    : null;

  let dailyHistory = normalizeDailyHistory(obj.dailyHistory);
  if (rawTimerDay) {
    const preRollover = parseTimerRaw(obj.timer, nowMs, RESET_HOUR);
    if (preRollover.day !== studyDayKey(nowMs, RESET_HOUR)) {
      dailyHistory = recordTimerInHistory(dailyHistory, preRollover, nowMs, RESET_HOUR);
    }
  }

  const timer = normalizeTimer(obj.timer, nowMs);
  dailyHistory = recordTimerInHistory(dailyHistory, timer, nowMs, RESET_HOUR);
  const rolledOver = Boolean(rawTimerDay && rawTimerDay !== timer.day);

  const store: StudyStore = {
    profile: {
      userId: hasUserId ? (p.userId as string) : randomUuid(),
      secret: hasSecret ? (p.secret as string) : randomUuid(),
      displayName: nameCheck.ok ? nameCheck.value : 'Student',
    },
    timer,
    activeGroupId,
    groups,
    dailyHistory,
    pendingSync: Boolean(obj.pendingSync) && groups.length > 0,
    lastSyncedAt: typeof obj.lastSyncedAt === 'string' ? obj.lastSyncedAt : null,
  };
  if (obj.supabaseOverride !== undefined) {
    store.supabaseOverride = obj.supabaseOverride;
  }
  return { store, needsSave: !hasUserId || !hasSecret, rolledOver };
}
