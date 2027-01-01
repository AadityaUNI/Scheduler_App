import type {
  CatalogItem,
  Entry,
  FieldValidationResult,
  Goal,
  GoalSummary,
  GoalTotals,
  LeetCodeCatalogItem,
  LeetCodeLevelId,
  Limits,
  MonthCell,
  MonthSummary,
  NiceScale,
  PlannedItem,
  PlannedMonthSummary,
  PlannedWeekSummary,
  Problem,
  Schedule,
  ScheduleBreak,
  ScheduleWindow,
  StudyData,
  SubgoalTotals,
  Task,
  TaskProgress,
  TimeItem,
  Track,
  TrackId,
  TrackLevel,
  TrackLevelStats,
  TrackStats,
  UsacoCatalogItem,
  UsacoLevelId,
  ValidateDataResult,
  ValidationResult,
  WidgetDay,
  WindowLogEntryPayload,
} from './types';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
// Monday-start, matching monthGrid and the calendar header.
export const WEEKDAYS_MON = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const TIME_RE = /^(\d{2}):(\d{2})$/;
const TIME_STEP = 15;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
] as const;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type DateParts = Pick<Date, 'getFullYear' | 'getMonth' | 'getDate'>;

// ---------- Dates (always local calendar dates, never UTC) ----------

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// Local YYYY-MM-DD for a Date. Deliberately avoids toISOString(), which is UTC.
export function toISODate(d: DateParts): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayLocal(now?: DateParts): string {
  return toISODate(now || new Date());
}

export function daysInMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate();
}

export function isValidISODate(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo - 1);
}

// Parses YYYY-MM-DD as a local date. Never use new Date('YYYY-MM-DD') (UTC).
export function parseISODate(s: string): Date {
  const m = ISO_RE.exec(s);
  if (!m) throw new Error(`Invalid date: ${s}`);
  return new Date(+m[1], +m[2] - 1, +m[3]);
}

export function addDays(iso: string, n: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

// "Wed 14 Oct 2026"
export function formatDateLong(iso: string): string {
  const d = parseISODate(iso);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatMonthYear(year: number, month0: number): string {
  return `${MONTHS_LONG[month0]} ${year}`;
}

// ---------- Hours ----------

export function roundHours(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// 2 -> "2", 2.5 -> "2.5", 0.25 + 0.5 + 1.25 -> "2"
export function formatHours(n: number): string {
  return String(roundHours(n));
}

export function sumHours(entries: ReadonlyArray<{ hours: number }>): number {
  return roundHours(entries.reduce((acc, e) => acc + Number(e.hours), 0));
}

// 0 = none, 1 = under 1h, 2 = 1-3h, 3 = 3-5h, 4 = 5h+
export function heatLevel(hours: number | undefined): 0 | 1 | 2 | 3 | 4 {
  if (!(hours !== undefined && hours > 0)) return 0;
  if (hours < 1) return 1;
  if (hours < 3) return 2;
  if (hours < 5) return 3;
  return 4;
}

// ---------- Entries ----------

// Latest date first; same date -> most recently created first.
export function compareEntries(
  a: { date: string; createdAt?: string },
  b: { date: string; createdAt?: string }
): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  const ca = a.createdAt || '';
  const cb = b.createdAt || '';
  if (ca !== cb) return ca < cb ? 1 : -1;
  return 0;
}

export function sortEntries<T extends { date: string; createdAt?: string }>(entries: ReadonlyArray<T>): T[] {
  return entries.slice().sort(compareEntries);
}

export function entriesForGoal(entries: ReadonlyArray<Entry>, goalId: string): Entry[] {
  return sortEntries(entries.filter((e) => e.goalId === goalId));
}

export function goalTotals(entries: ReadonlyArray<Entry>, goalId: string): GoalTotals {
  const own = entries.filter((e) => e.goalId === goalId);
  return { hours: sumHours(own), sessions: own.length };
}

interface DatedHoursItem {
  date: string;
  hours: number;
  goalId?: string | null;
}

function filterByGoal<T extends DatedHoursItem>(entries: ReadonlyArray<T>, goalId?: string | null): ReadonlyArray<T> {
  return goalId ? entries.filter((e) => e.goalId === goalId) : entries;
}

// { 'YYYY-MM-DD': hours } across all goals, or a single goal when goalId is set.
export function dailyTotals(entries: ReadonlyArray<DatedHoursItem>, goalId?: string | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of filterByGoal(entries, goalId)) {
    out[e.date] = roundHours((out[e.date] || 0) + Number(e.hours));
  }
  return out;
}

// Consecutive days with at least one entry, ending today (or yesterday if today is empty).
export function calcStreak(entries: ReadonlyArray<DatedHoursItem>, today: string, goalId?: string | null): number {
  const totals = dailyTotals(entries, goalId);
  let day = totals[today] ? today : addDays(today, -1);
  let streak = 0;
  while (totals[day]) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}

export function monthSummary(
  entries: ReadonlyArray<DatedHoursItem>,
  year: number,
  month0: number,
  goalId?: string | null
): MonthSummary {
  const prefix = `${year}-${pad2(month0 + 1)}-`;
  const inMonth = filterByGoal(entries, goalId).filter((e) => e.date.startsWith(prefix));
  const days = new Set(inMonth.map((e) => e.date));
  return { hours: sumHours(inMonth), daysWorked: days.size, sessions: inMonth.length };
}

// Weeks (Monday-start) covering the month. Each cell: { date, day, inMonth }.
export function monthGrid(year: number, month0: number): MonthCell[][] {
  const first = new Date(year, month0, 1);
  const lead = (first.getDay() + 6) % 7; // Mon = 0 ... Sun = 6
  const total = daysInMonth(year, month0);
  const cellCount = Math.ceil((lead + total) / 7) * 7;
  const start = new Date(year, month0, 1 - lead);
  const weeks: MonthCell[][] = [];
  for (let i = 0; i < cellCount; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    if (i % 7 === 0) weeks.push([]);
    weeks[weeks.length - 1].push({
      date: toISODate(d),
      day: d.getDate(),
      inMonth: d.getMonth() === month0,
    });
  }
  return weeks;
}

// ---------- Practice tracks (LeetCode, USACO) ----------

// Fixed in code; only the per-level time limits (minutes) live in the data file.
export const TRACKS: Track[] = [
  {
    id: 'leetcode',
    name: 'LeetCode',
    levels: [
      { id: 'easy', name: 'Easy', limit: 15 },
      { id: 'medium', name: 'Medium', limit: 25 },
      { id: 'hard', name: 'Hard', limit: 45 },
    ],
  },
  {
    id: 'usaco',
    name: 'USACO',
    levels: [
      { id: 'bronze', name: 'Bronze', limit: 45 },
      { id: 'silver', name: 'Silver', limit: 60 },
      { id: 'gold', name: 'Gold', limit: 90 },
      { id: 'platinum', name: 'Platinum', limit: 120 },
    ],
  },
];
export const MAX_MINUTES = 24 * 60;

export function getTrack(trackId: string): Track | null {
  return TRACKS.find((t) => t.id === trackId) || null;
}

export function getLevel(trackId: string, levelId: string): TrackLevel | null {
  const t = getTrack(trackId);
  return t ? t.levels.find((l) => l.id === levelId) || null : null;
}

export function defaultLimits(): Limits {
  const lc: Record<LeetCodeLevelId, number> = { easy: 15, medium: 25, hard: 45 };
  const us: Record<UsacoLevelId, number> = { bronze: 45, silver: 60, gold: 90, platinum: 120 };
  return { leetcode: lc, usaco: us };
}

function isValidMinutes(m: unknown): m is number {
  return typeof m === 'number' && Number.isFinite(m) && m > 0 && m <= MAX_MINUTES;
}

// Fills any missing or invalid limits with the defaults.
export function normalizeLimits(limits: unknown): Limits {
  const out = defaultLimits();
  if (!limits || typeof limits !== 'object') return out;
  const raw = limits as Record<string, unknown>;
  for (const t of TRACKS) {
    const src = raw[t.id];
    if (!src || typeof src !== 'object') continue;
    const srcMap = src as Record<string, unknown>;
    const dstMap = out[t.id] as Record<string, number>;
    for (const l of t.levels) {
      const val = srcMap[l.id];
      if (isValidMinutes(val)) dstMap[l.id] = val;
    }
  }
  return out;
}

export function limitFor(limits: Limits, problem: Pick<Problem, 'trackId' | 'levelId'>): number {
  const trackLimits = limits[problem.trackId] as Record<string, number>;
  return trackLimits[problem.levelId];
}

export function isOverLimit(problem: Pick<Problem, 'trackId' | 'levelId' | 'minutes'>, limits: Limits): boolean {
  return problem.minutes > limitFor(limits, problem);
}

// Oldest first, the order solves are plotted in.
export function chronological<T extends { date: string; createdAt?: string }>(items: ReadonlyArray<T>): T[] {
  return items.slice().sort((a, b) => -compareEntries(a, b));
}

export function median(nums: ReadonlyArray<number>): number {
  if (!nums.length) return 0;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Totals for a track, overall and per level.
export function trackStats(problems: ReadonlyArray<Problem>, trackId: TrackId, limits: Limits): TrackStats {
  const track = getTrack(trackId);
  if (!track) return { count: 0, over: 0, within: 0, levels: {} };
  const own = problems.filter((p) => p.trackId === trackId);
  const over = own.filter((p) => isOverLimit(p, limits)).length;
  const levels: Record<string, TrackLevelStats> = {};
  for (const l of track.levels) {
    const mine = own.filter((p) => p.levelId === l.id);
    levels[l.id] = {
      count: mine.length,
      over: mine.filter((p) => isOverLimit(p, limits)).length,
      median: roundHours(median(mine.map((p) => p.minutes))),
    };
  }
  return { count: own.length, over, within: own.length - over, levels };
}

// Clean y-axis: a round max and evenly spaced ticks from 0.
export function niceScale(maxValue: number, targetTicks?: number): NiceScale {
  const target = targetTicks || 5;
  const max = maxValue > 0 ? maxValue : 1;
  const rough = max / target;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) || pow * 10;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(roundHours(v));
  return { max: top, step, ticks };
}

export function formatMinutes(m: number): string {
  const r = roundHours(m);
  if (r < 60) return `${r}m`;
  const h = Math.floor(r / 60);
  const rest = roundHours(r - h * 60);
  return rest ? `${h}h ${rest}m` : `${h}h`;
}

// ---------- Validation ----------

export function validateGoalName(name: unknown): ValidationResult<string> {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return { ok: false, error: 'Give the goal a name.' };
  if (trimmed.length > 120) return { ok: false, error: 'Keep the name under 120 characters.' };
  return { ok: true, value: trimmed };
}

export interface ValidateEntryInput {
  date: unknown;
  hours: unknown;
  description?: unknown;
  subgoalId?: unknown;
}

export interface ValidatedEntryValue {
  date: string;
  hours: number;
  description: string;
  subgoalId: string | null;
}

// Accepts raw form values (strings) or numbers.
export function validateEntry({
  date,
  hours,
  description,
  subgoalId,
}: ValidateEntryInput): FieldValidationResult<ValidatedEntryValue> {
  const errors: Record<string, string> = {};
  if (!isValidISODate(date)) errors.date = 'Pick a valid date.';

  const h = typeof hours === 'string' && hours.trim() === '' ? NaN : Number(hours);
  if (!Number.isFinite(h)) errors.hours = 'Enter the number of hours.';
  else if (h <= 0) errors.hours = 'Hours must be more than 0.';
  else if (h > 24) errors.hours = 'A day only has 24 hours.';

  // A description is optional when the hours go to a sub-goal.
  const desc = typeof description === 'string' ? description.trim() : '';
  const sub = typeof subgoalId === 'string' && subgoalId ? subgoalId : null;
  if (!desc && !sub) errors.description = 'Describe what you actually did.';

  const ok = Object.keys(errors).length === 0;
  return ok
    ? { ok: true, errors, value: { date: date as string, hours: h, description: desc, subgoalId: sub } }
    : { ok: false, errors };
}

function parseMinutes(minutes: unknown): number {
  return typeof minutes === 'string' && minutes.trim() === '' ? NaN : Number(minutes);
}

export interface ValidateProblemInput {
  name: unknown;
  levelId: unknown;
  minutes: unknown;
  date: unknown;
  url?: unknown;
}

export interface ValidatedProblemValue {
  name: string;
  levelId: string;
  minutes: number;
  date: string;
  url: string;
}

// Accepts raw form values. levelId must belong to the track.
export function validateProblem(
  trackId: string,
  { name, levelId, minutes, date, url }: ValidateProblemInput
): FieldValidationResult<ValidatedProblemValue> {
  const errors: Record<string, string> = {};
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) errors.name = 'Enter the problem name.';
  else if (n.length > 200) errors.name = 'Keep the name under 200 characters.';

  const lvl = typeof levelId === 'string' ? getLevel(trackId, levelId) : null;
  if (!lvl) errors.levelId = 'Pick a difficulty.';

  const m = parseMinutes(minutes);
  if (!Number.isFinite(m)) errors.minutes = 'Enter how many minutes it took.';
  else if (m <= 0) errors.minutes = 'Minutes must be more than 0.';
  else if (m > MAX_MINUTES) errors.minutes = 'That is more than a whole day.';

  if (!isValidISODate(date)) errors.date = 'Pick a valid date.';

  // The link is optional.
  const link = typeof url === 'string' ? url.trim() : '';
  if (link && !isHttpUrl(link)) errors.url = 'Enter a full link starting with https://';

  const ok = Object.keys(errors).length === 0;
  return ok
    ? { ok: true, errors, value: { name: n, levelId: lvl!.id, minutes: m, date: date as string, url: link } }
    : { ok: false, errors };
}

export function validateLimit(minutes: unknown): ValidationResult<number> {
  const m = parseMinutes(minutes);
  if (!Number.isFinite(m) || m <= 0) return { ok: false, error: 'Limit must be more than 0 minutes.' };
  if (m > MAX_MINUTES) return { ok: false, error: 'Limit must be under a day.' };
  return { ok: true, value: m };
}

// ---------- Problem catalog (picker) ----------

export function catalogUrl(trackId: TrackId, item: CatalogItem): string {
  return trackId === 'leetcode'
    ? `https://leetcode.com/problems/${(item as LeetCodeCatalogItem).s}/`
    : `https://usaco.org/index.php?page=viewproblem2&cpid=${item.id}`;
}

// What gets stored as the solve's name.
export function catalogLabel(trackId: TrackId, item: CatalogItem): string {
  return trackId === 'leetcode'
    ? `${item.id}. ${item.t}`
    : `${item.t} (${(item as UsacoCatalogItem).c})`;
}

// Best matches first: exact number, number prefix, title prefix, word prefix, substring.
export function searchCatalog<T extends CatalogItem>(
  trackId: TrackId,
  list: ReadonlyArray<T> | null | undefined,
  query: string,
  limit?: number
): T[] {
  const max = limit || 8;
  const q = String(query || '').trim().toLowerCase().replace(/\.$/, '');
  if (!q || !Array.isArray(list)) return [];
  const isNum = /^\d+$/.test(q);
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of list) {
    const title = item.t.toLowerCase();
    const idStr = String(item.id);
    let score = 0;
    if (isNum && idStr === q) score = 100;
    else if (isNum && trackId === 'leetcode' && idStr.startsWith(q)) score = 80 - idStr.length;
    else if (title === q) score = 70;
    else if (title.startsWith(q)) score = 60;
    else if (title.split(/[^a-z0-9]+/).some((w: string) => w && w.startsWith(q))) score = 40;
    else if (title.includes(q)) score = 20;
    else if (trackId === 'usaco' && (item as UsacoCatalogItem).c.toLowerCase().includes(q)) score = 10;
    if (score) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.id - b.item.id);
  return scored.slice(0, max).map((s) => s.item);
}

export function isHttpUrl(s: unknown): s is string {
  if (typeof s !== 'string' || !s.trim()) return false;
  try {
    const u = new URL(s.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// ---------- Weekly schedule (repeating Mon–Sun template) ----------

// 0 = Monday … 6 = Sunday. Same mapping as monthGrid.
export function isoWeekday(iso: string): number {
  return (parseISODate(iso).getDay() + 6) % 7;
}

// Minutes from 00:00. 24:00 is allowed for an end time only.
export function parseTimeMinutes(
  s: unknown,
  { allowMidnight = false, step = TIME_STEP }: { allowMidnight?: boolean; step?: number } = {}
): number | null {
  if (typeof s !== 'string') return null;
  const m = TIME_RE.exec(s);
  if (!m) return null;
  const h = +m[1], min = +m[2];
  if (min % step !== 0) return null;
  if (h === 24 && min === 0) return allowMidnight ? 24 * 60 : null;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function formatClock(minutes: number): string {
  const m = ((minutes % (24 * 60)) + (24 * 60)) % (24 * 60);
  if (minutes === 24 * 60) return '24:00';
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

// Start times 00:00–23:45; end times 00:15–24:00.
export function timeChoices(kind?: 'start' | 'end'): string[] {
  const out: string[] = [];
  const start = kind === 'end' ? TIME_STEP : 0;
  const last = kind === 'end' ? 24 * 60 : 24 * 60 - TIME_STEP;
  for (let t = start; t <= last; t += TIME_STEP) out.push(formatClock(t));
  return out;
}

export function windowHours(start: string, end: string): number {
  const a = parseTimeMinutes(start);
  const b = parseTimeMinutes(end, { allowMidnight: true });
  if (a == null || b == null || b <= a) return 0;
  return roundHours((b - a) / 60);
}

export function windowsOverlap(
  a: Pick<ScheduleWindow, 'weekday' | 'start' | 'end'>,
  b: Pick<ScheduleWindow, 'weekday' | 'start' | 'end'>
): boolean {
  if (a.weekday !== b.weekday) return false;
  const a0 = parseTimeMinutes(a.start);
  const a1 = parseTimeMinutes(a.end, { allowMidnight: true });
  const b0 = parseTimeMinutes(b.start);
  const b1 = parseTimeMinutes(b.end, { allowMidnight: true });
  if (a0 == null || a1 == null || b0 == null || b1 == null) return false;
  return a0 < b1 && b0 < a1;
}

export function placedHours(
  schedule: { windows?: ReadonlyArray<Pick<ScheduleWindow, 'start' | 'end'> & { breaks?: ReadonlyArray<ScheduleBreak> }> }
): number {
  return roundHours((schedule.windows || []).reduce((acc, w) => acc + windowStudyHours(w), 0));
}

// A plan's own target, or (with no target set) the hours its windows add up to.
export function effectiveWeeklyHours(
  schedule: { weeklyHours: number | null; windows?: ReadonlyArray<Pick<ScheduleWindow, 'start' | 'end'> & { breaks?: ReadonlyArray<ScheduleBreak> }> }
): number {
  return schedule.weeklyHours == null ? placedHours(schedule) : schedule.weeklyHours;
}

export function isAutoTarget(schedule: Pick<Schedule, 'weeklyHours'>): boolean {
  return schedule.weeklyHours == null;
}

// With { optional: true }, a blank value means "no target" (null).
export function validateWeeklyHours(
  hours: unknown,
  { optional = false }: { optional?: boolean } = {}
): ValidationResult<number | null> {
  const blank = hours == null || (typeof hours === 'string' && hours.trim() === '');
  if (blank && optional) return { ok: true, value: null };
  const h = blank ? NaN : Number(hours);
  if (!Number.isFinite(h)) return { ok: false, error: 'Enter the number of hours.' };
  if (h <= 0) return { ok: false, error: 'Hours must be more than 0.' };
  if (h > 168) return { ok: false, error: 'A week only has 168 hours.' };
  return { ok: true, value: roundHours(h) };
}

export interface ValidatedWindowValue {
  weekday: number;
  start: string;
  end: string;
  hours: number;
}

export function validateWindow({
  weekday,
  start,
  end,
}: {
  weekday: unknown;
  start: unknown;
  end: unknown;
}): FieldValidationResult<ValidatedWindowValue> {
  const errors: Record<string, string> = {};
  const day = Number(weekday);
  if (!Number.isInteger(day) || day < 0 || day > 6) errors.weekday = 'Pick a day.';
  const a = parseTimeMinutes(start);
  const b = parseTimeMinutes(end, { allowMidnight: true });
  if (a == null) errors.start = 'Pick a start time.';
  if (b == null) errors.end = 'Pick an end time.';
  if (a != null && b != null && b <= a) errors.end = 'End must be after start.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    errors,
    value: { weekday: day, start: start as string, end: end as string, hours: roundHours((b! - a!) / 60) },
  };
}

// True if `next` overlaps an existing window on the same day of this schedule.
export function windowConflicts(
  windows: ReadonlyArray<Pick<ScheduleWindow, 'id' | 'weekday' | 'start' | 'end'>> | undefined,
  next: Pick<ScheduleWindow, 'weekday' | 'start' | 'end'>,
  exceptId?: string | null
): boolean {
  return (windows || []).some((w) => (exceptId == null || w.id !== exceptId) && windowsOverlap(w, next));
}

// "13:30" -> "1:30pm", "16:00" -> "4pm", "00:00" / "24:00" -> "12am".
export function formatClock12(hhmm: string): string {
  const m = parseTimeMinutes(hhmm, { allowMidnight: true });
  if (m == null) return String(hhmm);
  const h24 = Math.floor(m / 60) % 24;
  const min = m % 60;
  const h12 = h24 % 12 || 12;
  return `${h12}${min ? `:${pad2(min)}` : ''}${h24 < 12 ? 'am' : 'pm'}`;
}

// Calendar-style range: "1–4:30pm" when both ends share am/pm, else "11am–1pm".
export function formatTimeRange(start: string, end: string): string {
  const a = formatClock12(start);
  const b = formatClock12(end);
  const sa = a.slice(-2);
  return sa === b.slice(-2) ? `${a.slice(0, -2)}–${b}` : `${a}–${b}`;
}

// Change one end of a window while keeping it valid and clamped to 00:00–24:00.
export function adjustWindow(
  win: Pick<ScheduleWindow, 'start' | 'end'>,
  kind: 'start' | 'end',
  value: string
): { start: string; end: string } | null {
  const a = parseTimeMinutes(win.start);
  const b = parseTimeMinutes(win.end, { allowMidnight: true });
  const len = a != null && b != null && b > a ? b - a : 60;
  if (kind === 'start') {
    const s = parseTimeMinutes(value);
    if (s == null) return null;
    let e = b == null ? s + len : b;
    if (e <= s) e = Math.min(s + len, 24 * 60);
    return { start: formatClock(s), end: formatClock(e) };
  }
  const e = parseTimeMinutes(value, { allowMidnight: true });
  if (e == null || e === 0) return null;
  let s = a == null ? e - len : a;
  if (s >= e) s = Math.max(e - len, 0);
  return { start: formatClock(s), end: formatClock(e) };
}

// ---------- Breaks inside a scheduled window ----------

const BREAK_STEP = 5;
export const BREAK_LENGTHS = [5, 10, 15, 20, 30] as const;

function breakRange(b: unknown): [number, number] | null {
  if (!b || typeof b !== 'object') return null;
  const raw = b as { start?: unknown; minutes?: unknown };
  const s = parseTimeMinutes(raw.start, { step: BREAK_STEP });
  const len = Number(raw.minutes);
  if (s == null || !Number.isInteger(len) || len <= 0 || len % BREAK_STEP !== 0) return null;
  return [s, s + len];
}

export function breakMinutes(win: { breaks?: ReadonlyArray<ScheduleBreak> }): number {
  return (win.breaks || []).reduce((acc, b) => acc + (Number(b.minutes) || 0), 0);
}

// Time actually spent working in a window: its length minus its breaks.
export function windowStudyHours(win: { start: string; end: string; breaks?: ReadonlyArray<ScheduleBreak> }): number {
  return roundHours(Math.max(windowHours(win.start, win.end) - breakMinutes(win) / 60, 0));
}

// 3.1667 -> "3h 10m", 2 -> "2h", 0.5 -> "30m".
export function formatDuration(hours: number): string {
  const total = Math.round(Number(hours) * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// Checks a window's breaks; on success value is the breaks sorted by start.
export function validateBreaks(
  win: Pick<ScheduleWindow, 'start' | 'end'>,
  breaks: unknown
): ValidationResult<ScheduleBreak[]> {
  const a = parseTimeMinutes(win.start);
  const b = parseTimeMinutes(win.end, { allowMidnight: true });
  if (a == null || b == null) return { ok: false, error: 'The time window is invalid.' };
  if (!Array.isArray(breaks)) return { ok: false, error: 'Breaks must be a list.' };
  const ranges: Array<{ r: [number, number]; value: ScheduleBreak }> = [];
  for (const br of breaks) {
    const r = breakRange(br);
    if (!r) return { ok: false, error: 'A break has an invalid time or length.' };
    if (r[0] <= a || r[1] >= b) return { ok: false, error: 'A break has to fit inside the time window.' };
    ranges.push({ r, value: { start: formatClock(r[0]), minutes: r[1] - r[0] } });
  }
  ranges.sort((x, y) => x.r[0] - y.r[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].r[0] < ranges[i - 1].r[1]) return { ok: false, error: 'Two breaks overlap.' };
  }
  return { ok: true, value: ranges.map((x) => x.value) };
}

// Keeps the breaks that still fit after a window's times change (earliest win).
export function fitBreaks(
  win: Pick<ScheduleWindow, 'start' | 'end'>,
  breaks: ReadonlyArray<ScheduleBreak> | undefined
): ScheduleBreak[] {
  const kept: ScheduleBreak[] = [];
  const sorted = [...(breaks || [])].sort((x, y) => (x.start < y.start ? -1 : 1));
  for (const br of sorted) {
    if (validateBreaks(win, [...kept, br]).ok) kept.push({ start: br.start, minutes: br.minutes });
  }
  return kept;
}

// Breaks for a window whose times changed from `from` to `to`.
export function moveBreaks(
  from: Pick<ScheduleWindow, 'start' | 'end'>,
  to: Pick<ScheduleWindow, 'start' | 'end'>,
  breaks: ReadonlyArray<ScheduleBreak> | undefined
): ScheduleBreak[] {
  const fa = parseTimeMinutes(from.start);
  const fb = parseTimeMinutes(from.end, { allowMidnight: true });
  const ta = parseTimeMinutes(to.start);
  const tb = parseTimeMinutes(to.end, { allowMidnight: true });
  let list: ReadonlyArray<ScheduleBreak> = breaks || [];
  if (fa != null && fb != null && ta != null && tb != null && fb - fa === tb - ta && ta !== fa) {
    const d = ta - fa;
    list = list.map((b) => ({
      start: formatClock((parseTimeMinutes(b.start, { step: BREAK_STEP }) ?? 0) + d),
      minutes: b.minutes,
    }));
  }
  return fitBreaks(to, list);
}

// Offsets (minutes) offered for shifting a whole window.
export const SHIFT_OFFSETS = [-180, -120, -90, -60, -45, -30, -15, 15, 30, 45, 60, 90, 120, 180] as const;

// -90 -> "-1h 30m", 45 -> "+45m".
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  return `${sign}${formatDuration(Math.abs(minutes) / 60)}`;
}

// Move a whole window (start, end and its breaks) by `delta` minutes.
export function shiftWindow(
  win: { start: string; end: string; breaks?: ReadonlyArray<ScheduleBreak> },
  delta: number
): { start: string; end: string; breaks: ScheduleBreak[] } | null {
  const a = parseTimeMinutes(win.start);
  const b = parseTimeMinutes(win.end, { allowMidnight: true });
  const d = Number(delta);
  if (a == null || b == null || !Number.isInteger(d) || d % TIME_STEP !== 0) return null;
  if (a + d < 0 || b + d > 24 * 60) return null;
  const breaks = (win.breaks || []).map((br) => ({
    start: formatClock((parseTimeMinutes(br.start, { step: BREAK_STEP }) ?? 0) + d),
    minutes: br.minutes,
  }));
  return { start: formatClock(a + d), end: formatClock(b + d), breaks };
}

// Where a new break of `minutes` could go: on the hour mark first, else anywhere free.
export function suggestBreak(
  win: { start: string; end: string; breaks?: ReadonlyArray<ScheduleBreak> },
  minutes = 10
): ScheduleBreak | null {
  const a = parseTimeMinutes(win.start);
  const b = parseTimeMinutes(win.end, { allowMidnight: true });
  if (a == null || b == null) return null;
  const tryAt = (t: number): ScheduleBreak | null => {
    const br: ScheduleBreak = { start: formatClock(t), minutes };
    return validateBreaks(win, [...(win.breaks || []), br]).ok ? br : null;
  };
  for (let t = a + 60; t < b; t += 60) {
    const br = tryAt(t);
    if (br) return br;
  }
  for (let t = a + BREAK_STEP; t < b; t += BREAK_STEP) {
    const br = tryAt(t);
    if (br) return br;
  }
  return null;
}

// Start times a break can take inside a window (5-minute steps).
export function breakStartChoices(win: Pick<ScheduleWindow, 'start' | 'end'>): string[] {
  const a = parseTimeMinutes(win.start);
  const b = parseTimeMinutes(win.end, { allowMidnight: true });
  const out: string[] = [];
  if (a == null || b == null) return out;
  for (let t = a + BREAK_STEP; t + BREAK_STEP < b; t += BREAK_STEP) out.push(formatClock(t));
  return out;
}

// Swap everything planned on weekday a with weekday b, across every plan.
export function swapWeekdays(schedules: ReadonlyArray<Schedule> | undefined, a: number, b: number): Schedule[] {
  return (schedules || []).map((s) => ({
    ...s,
    windows: (s.windows || []).map((w) => {
      if (w.weekday === a) return { ...w, weekday: b };
      if (w.weekday === b) return { ...w, weekday: a };
      return w;
    }),
  }));
}

export function schedulesForGoal(schedules: ReadonlyArray<Schedule> | undefined, goalId: string): Schedule[] {
  return (schedules || []).filter((s) => s.goalId === goalId);
}

// Other goals you could do in that window instead of its own goal.
export function windowOptions(win: { options?: unknown }): string[] {
  return Array.isArray(win.options) ? (win.options as string[]) : [];
}

interface PlanWindowLike {
  id: string;
  weekday: number;
  start: string;
  end: string;
  breaks?: ReadonlyArray<ScheduleBreak>;
  options?: ReadonlyArray<string>;
}

interface PlanScheduleLike {
  id: string;
  goalId: string;
  weeklyHours: number | null;
  windows?: ReadonlyArray<PlanWindowLike>;
}

interface PlanGoalLike {
  id: string;
  name: string;
  archived?: boolean;
}

export interface PlanDataInput {
  goals?: ReadonlyArray<PlanGoalLike>;
  schedules?: ReadonlyArray<PlanScheduleLike>;
  entries?: ReadonlyArray<Entry>;
}

// goalId narrows to one goal (plus windows that list it as an OR option with 0 hours).
export function plannedItems(data: PlanDataInput, date: string, goalId?: string | null): PlannedItem[] {
  const wd = isoWeekday(date);
  const items: PlannedItem[] = [];
  for (const s of data.schedules || []) {
    const goal = (data.goals || []).find((g) => g.id === s.goalId);
    if (!goal) continue;
    for (const w of s.windows || []) {
      if (w.weekday !== wd) continue;
      const options = windowOptions(w);
      const optional = !!goalId && s.goalId !== goalId;
      if (optional && !options.includes(goalId!)) continue;
      items.push({
        kind: 'plan',
        id: w.id,
        scheduleId: s.id,
        goalId: s.goalId,
        options,
        optional,
        date,
        start: w.start,
        end: w.end,
        hours: optional ? 0 : windowStudyHours(w),
        breaks: [...(w.breaks || [])],
        weekday: w.weekday,
      });
    }
  }
  items.sort((a, b) => {
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    return a.goalId < b.goalId ? -1 : 1;
  });
  return items;
}

export function plannedDailyTotals(data: PlanDataInput, goalId?: string | null): Record<number, number> {
  const out: Record<number, number> = {};
  for (let wd = 0; wd < 7; wd++) {
    let hours = 0;
    const list = goalId
      ? (data.schedules || []).filter((s) => s.goalId === goalId)
      : (data.schedules || []);
    for (const s of list) {
      for (const w of s.windows || []) {
        if (w.weekday === wd) hours += windowStudyHours(w);
      }
    }
    if (hours) out[wd] = roundHours(hours);
  }
  return out;
}

export function plannedHoursOn(data: PlanDataInput, iso: string, goalId?: string | null): number {
  return sumHours(plannedItems(data, iso, goalId));
}

export function plannedWeekSummary(data: PlanDataInput, goalId?: string | null): PlannedWeekSummary {
  const days = plannedDailyTotals(data, goalId);
  const list = goalId
    ? (data.schedules || []).filter((s) => s.goalId === goalId)
    : (data.schedules || []);
  return {
    hours: roundHours(Object.values(days).reduce((acc, h) => acc + h, 0)),
    daysPlanned: Object.keys(days).length,
    weeklyHours: roundHours(list.reduce((acc, s) => acc + effectiveWeeklyHours(s), 0)),
  };
}

export function plannedMonthSummary(
  data: PlanDataInput,
  year: number,
  month0: number,
  goalId?: string | null
): PlannedMonthSummary {
  const grid = monthGrid(year, month0).flat().filter((c) => c.inMonth);
  let hours = 0;
  let daysPlanned = 0;
  for (const c of grid) {
    const h = plannedHoursOn(data, c.date, goalId);
    if (h) {
      hours = roundHours(hours + h);
      daysPlanned++;
    }
  }
  const list = goalId
    ? (data.schedules || []).filter((s) => s.goalId === goalId)
    : (data.schedules || []);
  const weeklyHours = roundHours(list.reduce((acc, s) => acc + effectiveWeeklyHours(s), 0));
  return { hours, daysPlanned, weeklyHours };
}

// ---------- Desktop widget: ticking off planned windows ----------

// The entry a window was ticked off with on a date, if any.
export function windowEntry(
  entries: ReadonlyArray<Entry> | undefined,
  windowId: string,
  date: string
): Entry | null {
  return (entries || []).find((e) => e.windowId === windowId && e.date === date) || null;
}

// A day's planned windows (archived goals left out), with entry and totals.
export function widgetDay(data: PlanDataInput, date: string): WidgetDay {
  const live = new Set((data.goals || []).filter((g) => !g.archived).map((g) => g.id));
  const items = plannedItems(data, date)
    .filter((it) => live.has(it.goalId))
    .map((it) => ({
      ...it,
      options: it.options.filter((id) => live.has(id)),
      entry: windowEntry(data.entries, it.id, date),
    }));
  return {
    items,
    planned: sumHours(items),
    logged: roundHours(items.reduce((acc, it) => acc + (it.entry ? it.entry.hours : 0), 0)),
  };
}

// Entry fields for ticking off a planned window, logged to goalId or an OR option.
export function windowLogEntry(item: PlannedItem, goalId?: string | null): WindowLogEntryPayload {
  return {
    goalId: goalId || item.goalId,
    subgoalId: null,
    windowId: item.id,
    date: item.date,
    hours: item.hours,
    description: `Planned session, ${formatTimeRange(item.start, item.end)}`,
  };
}

// ---------- Goals: sub-goals and linked solves ----------

export function subgoalTotals(entries: ReadonlyArray<Entry>, goal: Goal): SubgoalTotals {
  const own = entries.filter((e) => e.goalId === goal.id);
  const subs = (goal.subgoals || []).map((s) => {
    const mine = own.filter((e) => e.subgoalId === s.id);
    return { subgoal: s, hours: sumHours(mine), sessions: mine.length };
  });
  const general = own.filter((e) => !e.subgoalId);
  return { subs, general: { hours: sumHours(general), sessions: general.length } };
}

function solveHours(p: Pick<Problem, 'minutes'>): number {
  return p.minutes / 60;
}

// Everything that counts towards a goal: its entries plus solves from linked tracks.
export function goalSummary(data: Pick<StudyData, 'entries' | 'problems'>, goal: Goal): GoalSummary {
  const entries = data.entries.filter((e) => e.goalId === goal.id);
  const linked = (goal.linkedTracks || []).map((trackId) => {
    const solves = data.problems.filter((p) => p.trackId === trackId);
    return {
      trackId,
      hours: roundHours(solves.reduce((acc, p) => acc + solveHours(p), 0)),
      count: solves.length,
      lastDate: solves.reduce((max, p) => (p.date > max ? p.date : max), ''),
    };
  });
  const entryHours = sumHours(entries);
  const linkedHours = linked.reduce((acc, l) => acc + l.hours, 0);
  const lastDate = [...entries.map((e) => e.date), ...linked.map((l) => l.lastDate)]
    .reduce((max, d) => (d > max ? d : max), '');
  return {
    hours: roundHours(entryHours + linkedHours),
    sessions: entries.length + linked.reduce((acc, l) => acc + l.count, 0),
    entryHours,
    linked,
    lastDate: lastDate || null,
  };
}

// Hour-bearing items for the calendar: entries plus linked solves (each solve counted once).
export function timeItems(
  data: Pick<StudyData, 'goals' | 'entries' | 'problems'>,
  goalId?: string | null,
  part?: string | null
): TimeItem[] {
  let entries = data.entries;
  let tracks: Set<TrackId>;
  if (goalId) {
    const goal = data.goals.find((g) => g.id === goalId);
    entries = entries.filter((e) => e.goalId === goalId);
    tracks = new Set(goal ? goal.linkedTracks || [] : []);
    if (part) {
      if (part === 'direct') {
        entries = entries.filter((e) => !e.subgoalId);
        tracks = new Set();
      } else if (part.startsWith('sub:')) {
        const subId = part.slice(4);
        entries = entries.filter((e) => e.subgoalId === subId);
        tracks = new Set();
      } else if (part.startsWith('track:')) {
        const trackId = part.slice(6) as TrackId;
        entries = [];
        tracks = new Set(tracks.has(trackId) ? [trackId] : []);
      }
    }
  } else {
    tracks = new Set(data.goals.flatMap((g) => g.linkedTracks || []));
  }
  const solves: TimeItem[] = data.problems
    .filter((p) => tracks.has(p.trackId))
    .map((p) => ({
      kind: 'solve' as const,
      id: p.id,
      date: p.date,
      hours: solveHours(p),
      createdAt: p.createdAt,
      problem: p,
    }));
  return [...entries.map((e) => ({ kind: 'entry' as const, ...e })), ...solves];
}

export function validateSubgoalName(name: unknown, goal: Goal, exceptId?: string | null): ValidationResult<string> {
  const res = validateGoalName(name);
  if (!res.ok) return { ok: false, error: res.error.replace('the goal', 'the sub-goal') };
  const clash = (goal.subgoals || []).some(
    (s) => s.id !== exceptId && s.name.toLowerCase() === res.value.toLowerCase()
  );
  if (clash) return { ok: false, error: 'This goal already has a sub-goal with that name.' };
  return res;
}

// ---------- Weekly tasks ----------

export const TASK_MAX = 200;

export function weekStart(iso: string): string {
  return addDays(iso, -isoWeekday(iso));
}

// "8 – 14 Dec", or "29 Dec – 4 Jan 2027" across a year.
export function formatWeekRange(monday: string): string {
  const a = parseISODate(monday);
  const b = parseISODate(addDays(monday, 6));
  const left = a.getMonth() === b.getMonth() ? `${a.getDate()}` : `${a.getDate()} ${MONTHS[a.getMonth()]}`;
  const year = a.getFullYear() !== b.getFullYear() ? ` ${b.getFullYear()}` : '';
  return `${left} – ${b.getDate()} ${MONTHS[b.getMonth()]}${year}`;
}

export function validateTaskText(text: unknown): ValidationResult<string> {
  const trimmed = typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
  if (!trimmed) return { ok: false, error: 'Write the task first.' };
  if (trimmed.length > TASK_MAX) return { ok: false, error: `Keep tasks under ${TASK_MAX} characters.` };
  return { ok: true, value: trimmed };
}

// Open tasks first in creation order, then finished ones in completion order.
export function tasksForWeek(tasks: ReadonlyArray<Task> | undefined, week: string): Task[] {
  const list = (tasks || []).filter((t) => t.week === week);
  const open = list
    .filter((t) => !t.done)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const done = list
    .filter((t) => t.done)
    .sort((a, b) => (a.doneAt < b.doneAt ? -1 : a.doneAt > b.doneAt ? 1 : 0));
  return [...open, ...done];
}

export function taskProgress(tasks: ReadonlyArray<Pick<Task, 'done'>>): TaskProgress {
  const done = tasks.filter((t) => t.done).length;
  return { done, total: tasks.length, pct: tasks.length ? Math.round((done / tasks.length) * 100) : 0 };
}

// Checks the shape of a loaded or imported data file and upgrades v1–v5 to v6.
export function validateData(raw: unknown): ValidateDataResult {
  const fail = (error: string): ValidateDataResult => ({ ok: false, error });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail('The file is not a Study Tracker data file.');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.goals) || !Array.isArray(obj.entries)) {
    return fail('The file is missing "goals" or "entries".');
  }
  if (obj.problems !== undefined && !Array.isArray(obj.problems)) {
    return fail('"problems" must be a list.');
  }

  const goalIds = new Set<string>();
  const subIds = new Map<string, Set<string>>();
  for (const g of obj.goals as Array<Record<string, unknown>>) {
    if (!g || typeof g.id !== 'string' || typeof g.name !== 'string') {
      return fail('A goal is missing its id or name.');
    }
    if (goalIds.has(g.id)) return fail(`Duplicate goal id "${g.id}".`);
    goalIds.add(g.id);
    if (g.subgoals !== undefined && !Array.isArray(g.subgoals)) {
      return fail(`Goal "${g.name}" has invalid sub-goals.`);
    }
    const ids = new Set<string>();
    for (const s of (g.subgoals as Array<Record<string, unknown>> | undefined) || []) {
      if (!s || typeof s.id !== 'string' || typeof s.name !== 'string') {
        return fail(`A sub-goal of "${g.name}" is missing its id or name.`);
      }
      if (ids.has(s.id)) return fail(`Duplicate sub-goal id "${s.id}".`);
      ids.add(s.id);
    }
    subIds.set(g.id, ids);
  }

  for (const e of obj.entries as Array<Record<string, unknown>>) {
    if (!e || typeof e.id !== 'string') return fail('An entry is missing its id.');
    if (typeof e.goalId !== 'string' || !goalIds.has(e.goalId)) {
      return fail(`Entry "${e.id}" points to a goal that doesn't exist.`);
    }
    if (!isValidISODate(e.date)) return fail(`Entry "${e.id}" has an invalid date.`);
    if (typeof e.hours !== 'number' || !(e.hours > 0) || e.hours > 24) {
      return fail(`Entry "${e.id}" has invalid hours.`);
    }
    if (typeof e.description !== 'string') return fail(`Entry "${e.id}" has no description.`);
  }

  const problems = (obj.problems as Array<Record<string, unknown>> | undefined) || [];
  for (const p of problems) {
    if (!p || typeof p.id !== 'string') return fail('A solved problem is missing its id.');
    if (typeof p.trackId !== 'string' || typeof p.levelId !== 'string' || !getLevel(p.trackId, p.levelId)) {
      return fail(`Problem "${p.id}" has an unknown site or difficulty.`);
    }
    if (typeof p.name !== 'string' || !p.name.trim()) return fail(`Problem "${p.id}" has no name.`);
    if (!isValidMinutes(p.minutes)) return fail(`Problem "${p.id}" has invalid minutes.`);
    if (!isValidISODate(p.date)) return fail(`Problem "${p.id}" has an invalid date.`);
  }

  if (obj.schedules !== undefined && !Array.isArray(obj.schedules)) {
    return fail('"schedules" must be a list.');
  }
  const rawSchedules = (obj.schedules as Array<Record<string, unknown>> | undefined) || [];
  const scheduleIds = new Set<string>();
  const scheduledGoals = new Set<string>();
  const cleanSchedules: Schedule[] = [];

  for (const s of rawSchedules) {
    if (!s || typeof s.id !== 'string') return fail('A schedule is missing its id.');
    if (scheduleIds.has(s.id)) return fail(`Duplicate schedule id "${s.id}".`);
    scheduleIds.add(s.id);
    if (typeof s.goalId !== 'string' || !goalIds.has(s.goalId)) continue; // goal gone: drop the plan
    if (scheduledGoals.has(s.goalId)) return fail('A goal can only have one weekly plan.');
    scheduledGoals.add(s.goalId);
    const hoursRes = validateWeeklyHours(s.weeklyHours, { optional: true });
    if (!hoursRes.ok) return fail(`Schedule "${s.id}" has invalid weekly hours.`);
    if (!Array.isArray(s.windows)) return fail(`Schedule "${s.id}" has invalid windows.`);

    const winIds = new Set<string>();
    const windows: ScheduleWindow[] = [];
    for (const w of s.windows as Array<Record<string, unknown>>) {
      if (!w || typeof w.id !== 'string') return fail(`A window on schedule "${s.id}" is missing its id.`);
      if (winIds.has(w.id)) return fail(`Duplicate window id "${w.id}".`);
      winIds.add(w.id);
      const wr = validateWindow({ weekday: w.weekday, start: w.start, end: w.end });
      if (!wr.ok) return fail(`Schedule "${s.id}" has an invalid time window.`);
      const br = validateBreaks(
        { start: wr.value.start, end: wr.value.end },
        w.breaks === undefined ? [] : w.breaks
      );
      if (!br.ok) return fail(`Schedule "${s.id}" has an invalid break: ${br.error}`);
      if (w.options !== undefined && !Array.isArray(w.options)) {
        return fail(`Schedule "${s.id}" has invalid options.`);
      }
      // OR options: other existing goals, once each; deleted goals drop out.
      const options = [...new Set(windowOptions(w))].filter((id) => id !== s.goalId && goalIds.has(id));
      const next: ScheduleWindow = {
        id: w.id,
        weekday: wr.value.weekday,
        start: wr.value.start,
        end: wr.value.end,
        breaks: br.value,
        options,
      };
      if (windowConflicts(windows, next)) return fail(`Schedule "${s.id}" has overlapping windows.`);
      windows.push(next);
    }
    cleanSchedules.push({ id: s.id, goalId: s.goalId, weeklyHours: hoursRes.value, windows });
  }

  if (obj.tasks !== undefined && !Array.isArray(obj.tasks)) {
    return fail('"tasks" must be a list.');
  }
  const taskIds = new Set<string>();
  const rawTasks = (obj.tasks as Array<Record<string, unknown>> | undefined) || [];
  for (const t of rawTasks) {
    if (!t || typeof t.id !== 'string') return fail('A task is missing its id.');
    if (taskIds.has(t.id)) return fail(`Duplicate task id "${t.id}".`);
    taskIds.add(t.id);
    if (!validateTaskText(t.text).ok) return fail(`Task "${t.id}" has no text.`);
    if (!isValidISODate(t.week)) return fail(`Task "${t.id}" has an invalid week.`);
  }

  return {
    ok: true,
    data: {
      version: 6,
      goals: (obj.goals as Array<Record<string, unknown>>).map((g) => ({
        id: g.id as string,
        name: g.name as string,
        createdAt: typeof g.createdAt === 'string' ? g.createdAt : '',
        archived: !!g.archived,
        subgoals: ((g.subgoals as Array<Record<string, unknown>> | undefined) || []).map((s) => ({
          id: s.id as string,
          name: s.name as string,
        })),
        linkedTracks: Array.isArray(g.linkedTracks)
          ? TRACKS.map((t) => t.id).filter((id) => (g.linkedTracks as unknown[]).includes(id))
          : [],
      })),
      entries: (obj.entries as Array<Record<string, unknown>>).map((e) => ({
        id: e.id as string,
        goalId: e.goalId as string,
        // A sub-goal that no longer exists falls back to the goal itself.
        subgoalId: typeof e.subgoalId === 'string' && subIds.get(e.goalId as string)?.has(e.subgoalId)
          ? e.subgoalId
          : null,
        date: e.date as string,
        hours: e.hours as number,
        description: e.description as string,
        windowId: typeof e.windowId === 'string' && e.windowId ? e.windowId : null,
        createdAt: typeof e.createdAt === 'string' ? e.createdAt : '',
      })),
      problems: problems.map((p) => ({
        id: p.id as string,
        trackId: p.trackId as Problem['trackId'],
        levelId: p.levelId as Problem['levelId'],
        name: p.name as string,
        minutes: p.minutes as number,
        date: p.date as string,
        url: isHttpUrl(p.url) ? p.url.trim() : '',
        createdAt: typeof p.createdAt === 'string' ? p.createdAt : '',
      })),
      limits: normalizeLimits(obj.limits),
      schedules: cleanSchedules,
      tasks: rawTasks.map((t) => {
        const textRes = validateTaskText(t.text);
        return {
          id: t.id as string,
          text: textRes.ok ? textRes.value : '',
          // A deleted goal leaves its tasks behind, with no goal.
          goalId: typeof t.goalId === 'string' && goalIds.has(t.goalId) ? t.goalId : null,
          week: weekStart(t.week as string),
          done: !!t.done,
          doneAt: t.done && typeof t.doneAt === 'string' ? t.doneAt : '',
          createdAt: typeof t.createdAt === 'string' ? t.createdAt : '',
        };
      }),
    },
  };
}

export function emptyData(): StudyData {
  return {
    version: 6,
    goals: [],
    entries: [],
    problems: [],
    limits: defaultLimits(),
    schedules: [],
    tasks: [],
  };
}
