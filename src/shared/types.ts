export type TrackId = 'leetcode' | 'usaco';

export type LeetCodeLevelId = 'easy' | 'medium' | 'hard';
export type UsacoLevelId = 'bronze' | 'silver' | 'gold' | 'platinum';
export type LevelId = LeetCodeLevelId | UsacoLevelId;

export interface TrackLevel {
  id: LevelId;
  name: string;
  limit: number;
}

export interface Track {
  id: TrackId;
  name: string;
  levels: TrackLevel[];
}

export interface Limits {
  leetcode: Record<LeetCodeLevelId, number>;
  usaco: Record<UsacoLevelId, number>;
}

export interface Subgoal {
  id: string;
  name: string;
}

export interface Goal {
  id: string;
  name: string;
  createdAt: string;
  archived: boolean;
  subgoals: Subgoal[];
  linkedTracks: TrackId[];
}

export interface Entry {
  id: string;
  goalId: string;
  subgoalId: string | null;
  date: string;
  hours: number;
  description: string;
  windowId: string | null;
  createdAt: string;
}

export interface Problem {
  id: string;
  trackId: TrackId;
  levelId: LevelId;
  name: string;
  minutes: number;
  date: string;
  url: string;
  createdAt: string;
}

export interface ScheduleBreak {
  start: string;
  minutes: number;
}

export interface ScheduleWindow {
  id: string;
  weekday: number;
  start: string;
  end: string;
  breaks: ScheduleBreak[];
  options: string[];
}

export interface Schedule {
  id: string;
  goalId: string;
  weeklyHours: number | null;
  windows: ScheduleWindow[];
}

export interface Task {
  id: string;
  text: string;
  goalId: string | null;
  week: string;
  done: boolean;
  doneAt: string;
  createdAt: string;
}

export interface StudyData {
  version: 6;
  goals: Goal[];
  entries: Entry[];
  problems: Problem[];
  limits: Limits;
  schedules: Schedule[];
  tasks: Task[];
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export type FieldValidationResult<T> =
  | { ok: true; errors: Record<string, string>; value: T }
  | { ok: false; errors: Record<string, string> };

export type ValidateDataResult =
  | { ok: true; data: StudyData }
  | { ok: false; error: string };

export interface MonthCell {
  date: string;
  day: number;
  inMonth: boolean;
}

export interface MonthSummary {
  hours: number;
  daysWorked: number;
  sessions: number;
}

export interface GoalTotals {
  hours: number;
  sessions: number;
}

export interface SubgoalTotalItem {
  subgoal: Subgoal;
  hours: number;
  sessions: number;
}

export interface SubgoalTotals {
  subs: SubgoalTotalItem[];
  general: GoalTotals;
}

export interface LinkedTrackSummary {
  trackId: TrackId;
  hours: number;
  count: number;
  lastDate: string;
}

export interface GoalSummary {
  hours: number;
  sessions: number;
  entryHours: number;
  linked: LinkedTrackSummary[];
  lastDate: string | null;
}

export type TimeItem =
  | ({ kind: 'entry' } & Entry)
  | {
      kind: 'solve';
      id: string;
      date: string;
      hours: number;
      createdAt: string;
      problem: Problem;
    };

export interface TrackLevelStats {
  count: number;
  over: number;
  median: number;
}

export interface TrackStats {
  count: number;
  over: number;
  within: number;
  levels: Record<string, TrackLevelStats>;
}

export interface NiceScale {
  max: number;
  step: number;
  ticks: number[];
}

export interface PlannedItem {
  kind: 'plan';
  id: string;
  scheduleId: string;
  goalId: string;
  options: string[];
  optional: boolean;
  date: string;
  start: string;
  end: string;
  hours: number;
  breaks: ScheduleBreak[];
  weekday: number;
}

export interface PlannedMonthSummary {
  hours: number;
  daysPlanned: number;
  weeklyHours: number;
}

export interface PlannedWeekSummary {
  hours: number;
  daysPlanned: number;
  weeklyHours: number;
}

export interface WidgetDayItem extends PlannedItem {
  entry: Entry | null;
}

export interface WidgetDay {
  items: WidgetDayItem[];
  planned: number;
  logged: number;
}

export interface WindowLogEntryPayload {
  goalId: string;
  subgoalId: null;
  windowId: string;
  date: string;
  hours: number;
  description: string;
}

export interface TaskProgress {
  done: number;
  total: number;
  pct: number;
}

// ---------- Catalog ----------

export interface LeetCodeCatalogItem {
  id: number;
  t: string;
  s: string;
  d: LeetCodeLevelId;
  p: 0 | 1;
}

export interface UsacoCatalogItem {
  id: number;
  t: string;
  c: string;
  d: UsacoLevelId;
}

export type CatalogItem = LeetCodeCatalogItem | UsacoCatalogItem;

export interface Catalog {
  fetchedAt: string;
  leetcode: LeetCodeCatalogItem[];
  usaco: UsacoCatalogItem[];
}

// ---------- Focus Lock ----------

export interface ActiveLock {
  until: number;
  apps: string[];
}

export interface LockState {
  active: boolean;
  until: number | null;
  apps: string[];
  now: number;
  supported: boolean;
}

export interface LockActionResult {
  ok: boolean;
  error?: string;
  state: LockState;
}

// ---------- Study Timer & Groups ----------

export type TimerStatus = 'idle' | 'studying' | 'break';
export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface StudySession {
  id: string;
  startedAt: number;
  endedAt: number;
  seconds: number;
  subject: string;
  loggedEntryId: string | null;
}

export interface TimerSessionPatch {
  subject?: string | null;
  seconds?: number;
  startedAt?: number;
  endedAt?: number;
}

export interface TimerState {
  day: string;
  dailySeconds: number;
  status: TimerStatus;
  sessionSeconds: number;
  startedAt: number | null;
  sessionStartedAt: number | null;
  subject: string;
  sessions: StudySession[];
}

export interface StudyProfile {
  userId: string;
  secret: string;
  displayName: string;
}

export interface PublicStudyProfile {
  userId: string;
  displayName: string;
}

export interface StudyGroup {
  id: string;
  name: string;
  invite_code: string;
  member_count: number;
  studying_count: number;
}

export interface StudyStore {
  profile: StudyProfile;
  timer: TimerState;
  activeGroupId: string | null;
  groups: StudyGroup[];
  dailyHistory?: Record<string, number>;
  pendingSync: boolean;
  lastSyncedAt: string | null;
  supabaseOverride?: unknown;
}

export interface PublicStudyState {
  version: number;
  profile: PublicStudyProfile;
  timer: TimerState;
  activeGroupId: string | null;
  groups: StudyGroup[];
  dailyHistory?: Record<string, number>;
  supabaseConfigured: boolean;
  lastSyncedAt: string | null;
  pendingSync: boolean;
  syncStatus: SyncStatus;
  syncError: string | null;
}

export interface GroupBoardGroup {
  id: string;
  name: string;
  invite_code: string;
}

export interface GroupBoardMember {
  user_id: string;
  display_name: string;
  study_day: string;
  accumulated_seconds: number;
  status: TimerStatus;
  started_at: string | number | null;
  subject: string;
  updated_at?: string;
}

export interface GroupBoardEntry extends GroupBoardMember {
  effectiveStatus: TimerStatus;
  liveSeconds: number;
}

export interface GroupBoard {
  group: GroupBoardGroup;
  members: GroupBoardMember[];
}

export interface DailyStudyLog {
  user_id: string;
  study_day: string;
  accumulated_seconds: number;
}

export interface DailyStudyLogInput {
  study_day: string;
  accumulated_seconds: number;
}

export interface GroupWeeklyBoard {
  group: GroupBoardGroup;
  week_start: string;
  week_end: string;
  members: GroupBoardMember[];
  logs: DailyStudyLog[];
}

export interface WeeklyMemberRow {
  user_id: string;
  display_name: string;
  effectiveStatus: TimerStatus;
  subject: string;
  dailySecondsByDay: Record<string, number>;
  totalSeconds: number;
}

export interface SyncPayload {
  display_name: string;
  study_day: string;
  accumulated_seconds: number;
  status: TimerStatus;
  started_at: string | null;
  subject: string;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

// ---------- Electron / Web Window API ----------

export interface DataLoadNotice {
  kind: 'unreadable' | 'corrupt';
  message: string;
  path?: string;
}

export interface DataLoadResult {
  data: StudyData;
  notice: DataLoadNotice | null;
  path: string | null;
}

export type SaveResult = { ok: true } | { ok: false; error: string };

export type ExportResult =
  | { canceled: true }
  | { ok: true; path: string }
  | { ok: false; error: string };

export type ImportResult =
  | { canceled: true }
  | { ok: true; data: StudyData; path: string }
  | { ok: false; error: string };

export type CatalogRefreshResult =
  | { ok: true; catalog: Catalog }
  | { ok: false; error: string };

export type WidgetMode = 'today' | 'tasks';

export interface WidgetState {
  pinned: boolean;
  mode: WidgetMode;
  loginAvailable: boolean;
  openAtLogin: boolean;
}

export interface StudySaveResult {
  ok: boolean;
  state?: PublicStudyState;
}

export interface StudyProfileResult {
  ok: boolean;
  error?: string;
  state: PublicStudyState;
}

export interface StudyGroupActionResult {
  ok: boolean;
  error?: string;
  offline?: boolean;
  group?: GroupBoardGroup;
  state: PublicStudyState;
}

export interface StudyGroupsRefreshResult {
  ok: boolean;
  error?: string;
  offline?: boolean;
  groups?: StudyGroup[];
  state: PublicStudyState;
}

export interface StudyBoardResult {
  ok: boolean;
  error?: string;
  offline?: boolean;
  removed?: boolean;
  board?: GroupBoard;
  state: PublicStudyState;
}

export interface StudyWeeklyBoardResult {
  ok: boolean;
  error?: string;
  offline?: boolean;
  removed?: boolean;
  board?: GroupWeeklyBoard;
  state: PublicStudyState;
}

export interface WindowApi {
  platform: string;
  loadData: () => Promise<DataLoadResult>;
  saveData: (data: StudyData) => Promise<SaveResult>;
  onDataChanged: (cb: (data: StudyData) => void) => () => void;
  studyLoad: () => Promise<PublicStudyState | null>;
  studySaveTimer: (timer: TimerState) => Promise<StudySaveResult>;
  onStudyChanged: (cb: (state: PublicStudyState) => void) => () => void;
  exportData?: (data: StudyData) => Promise<ExportResult>;
  importData?: () => Promise<ImportResult>;
  revealDataFile?: () => Promise<void>;
  getCatalog?: () => Promise<Catalog | null>;
  refreshCatalog?: () => Promise<CatalogRefreshResult>;
  openLink?: (url: string) => Promise<{ ok: boolean }>;
  onZoomChanged?: (cb: (factor: number) => void) => () => void;
  openWidget?: () => Promise<void>;
  closeWidget?: () => Promise<void>;
  widgetState?: () => Promise<WidgetState>;
  setWidgetPinned?: (on: boolean) => Promise<WidgetState>;
  setWidgetAtLogin?: (on: boolean) => Promise<WidgetState>;
  setWidgetMode?: (mode: WidgetMode) => Promise<void>;
  openApp?: () => Promise<void>;
  lockState?: () => Promise<LockState>;
  setLockApps?: (apps: string[]) => Promise<LockActionResult>;
  startLock?: (opts: { minutes: number; apps: string[] }) => Promise<LockActionResult>;
  runningApps?: () => Promise<string[]>;
  onLockChanged?: (cb: (state: LockState) => void) => () => void;
  studySetProfile?: (profile: string | { displayName: string }) => Promise<StudyProfileResult>;
  studyCreateGroup?: (payload: { name: string; displayName?: string }) => Promise<StudyGroupActionResult>;
  studyJoinGroup?: (payload: { inviteCode: string; displayName?: string }) => Promise<StudyGroupActionResult>;
  studyLeaveGroup?: (groupId?: string | null) => Promise<StudyGroupActionResult>;
  studyRefreshGroups?: () => Promise<StudyGroupsRefreshResult>;
  studyGetBoard?: (groupId?: string | null) => Promise<StudyBoardResult>;
  studyGetWeeklyBoard?: (payload: { groupId?: string | null; weekStart: string }) => Promise<StudyWeeklyBoardResult>;
}

declare global {
  interface Window {
    api: WindowApi;
  }
}
