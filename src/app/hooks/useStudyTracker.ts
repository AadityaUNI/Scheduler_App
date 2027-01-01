import { useCallback, useEffect, useRef, useState } from 'react';
import * as Logic from '../../shared/logic';
import * as StudyTimer from '../../shared/study-timer';
import type {
  Catalog,
  DataLoadNotice,
  Entry,
  Goal,
  GroupBoard,
  GroupWeeklyBoard,
  LevelId,
  Problem,
  PublicStudyState,
  StudyData,
  StudySession,
  TimerSessionPatch,
  TimerState,
  TrackId,
} from '../../shared/types';

export type GlobalView = 'schedule' | 'goals-log' | 'practice' | 'tasks' | 'groups';
export type ScheduleSubTab = 'plan' | 'timetable';
export type GoalsLogSubTab = 'goals' | 'logged';
export type GroupsBoardMode = 'today' | 'weekly';
export type ThemeMode = 'light' | 'dark';

export interface ToastItem {
  id: string;
  message: string;
  kind?: 'error';
  actionLabel?: string;
  onAction?: () => void;
}

export interface StudyUiState extends PublicStudyState {
  board: GroupBoard | null;
  boardLoading: boolean;
  boardError: string | null;
  weeklyBoard: GroupWeeklyBoard | null;
  weeklyBoardLoading: boolean;
  weeklyBoardError: string | null;
}

export interface EntryModalRequest {
  goalId?: string | null;
  subgoalId?: string | null;
  date?: string;
  entry?: Entry | null;
  initialHours?: number | string;
  initialDescription?: string;
  onSaved?: (entry: Entry) => void;
}

const THEME_KEY = 'study-tracker-theme';

export function newId(prefix: string): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${uuid}`;
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function emptyStudyUiState(): StudyUiState {
  return {
    version: 0,
    profile: { userId: '', displayName: 'Student' },
    timer: StudyTimer.emptyTimer(),
    activeGroupId: null,
    groups: [],
    dailyHistory: {},
    supabaseConfigured: true,
    lastSyncedAt: null,
    pendingSync: false,
    syncStatus: 'idle',
    syncError: null,
    board: null,
    boardLoading: false,
    boardError: null,
    weeklyBoard: null,
    weeklyBoardLoading: false,
    weeklyBoardError: null,
  };
}

function initialTheme(): { theme: ThemeMode; explicit: boolean } {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      return { theme: saved, explicit: true };
    }
  } catch {
    // Ignore storage errors.
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  return { theme: prefersDark ? 'dark' : 'light', explicit: false };
}

export function useStudyTracker() {
  const [data, setData] = useState<StudyData>(() => Logic.emptyData());
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [dataPath, setDataPath] = useState<string>('');
  const [loadNotice, setLoadNotice] = useState<DataLoadNotice | null>(null);
  const [today, setToday] = useState<string>(() => Logic.todayLocal());

  const [view, setView] = useState<GlobalView>('goals-log');
  const [scheduleSubTab, setScheduleSubTab] = useState<ScheduleSubTab>('plan');
  const [goalsLogSubTab, setGoalsLogSubTab] = useState<GoalsLogSubTab>('goals');
  const [practiceSubTab, setPracticeSubTab] = useState<TrackId>('leetcode');

  const initTheme = useRef(initialTheme());
  const [theme, setTheme] = useState<ThemeMode>(initTheme.current.theme);
  const themeExplicitRef = useRef<boolean>(initTheme.current.explicit);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [study, setStudy] = useState<StudyUiState>(() => emptyStudyUiState());
  const [groupsBoardMode, setGroupsBoardMode] = useState<GroupsBoardMode>('today');
  const [weeklyWeekStart, setWeeklyWeekStart] = useState<string>(() =>
    Logic.weekStart(StudyTimer.studyDayKey())
  );
  const [entryModal, setEntryModal] = useState<EntryModalRequest | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const studyRef = useRef(study);
  studyRef.current = study;
  const viewRef = useRef(view);
  viewRef.current = view;
  const todayRef = useRef(today);
  todayRef.current = today;
  const groupsBoardModeRef = useRef<GroupsBoardMode>(groupsBoardMode);
  groupsBoardModeRef.current = groupsBoardMode;
  const weeklyWeekStartRef = useRef<string>(weeklyWeekStart);
  weeklyWeekStartRef.current = weeklyWeekStart;
  const activeGroupIdRef = useRef<string | null>(study.activeGroupId);
  activeGroupIdRef.current = study.activeGroupId;
  const weeklyBoardReqRef = useRef(0);
  const prevCurStudyWeekRef = useRef<string>(Logic.weekStart(study.timer.day));

  const inFlightTimerSavesRef = useRef(0);
  const subjectFocusedRef = useRef(false);
  const subjectDraftRef = useRef('');
  const [subjectDraft, setSubjectDraft] = useState('');
  const subjectSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastZoomRef = useRef<number | null>(null);
  const zoomToastIdRef = useRef<string | null>(null);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (
      message: string,
      opts?: 'error' | { kind?: 'error'; actionLabel?: string; onAction?: () => void; duration?: number }
    ) => {
      const normalized = typeof opts === 'string' ? { kind: opts } : opts || {};
      const id = newId('toast');
      const duration = normalized.duration ?? (normalized.kind === 'error' ? 6000 : normalized.actionLabel ? 6500 : 2400);
      setToasts((prev) => [
        ...prev,
        {
          id,
          message,
          kind: normalized.kind,
          actionLabel: normalized.actionLabel,
          onAction: normalized.onAction,
        },
      ]);
      setTimeout(() => removeToast(id), duration);
      return id;
    },
    [removeToast]
  );

  // Sync macOS body class and optional saved theme attribute.
  useEffect(() => {
    document.body.classList.toggle('mac', window.api?.platform === 'darwin');
    if (themeExplicitRef.current) {
      document.documentElement.dataset.theme = theme;
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    themeExplicitRef.current = true;
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  const applyStudyState = useCallback((payload: PublicStudyState | null | undefined, { allowTimer = true } = {}) => {
    if (!payload || typeof payload !== 'object') return;
    setStudy((prev) => {
      if (typeof payload.version === 'number' && payload.version < prev.version) return prev;
      const onlyMeta =
        inFlightTimerSavesRef.current > 0 &&
        typeof payload.version === 'number' &&
        payload.version <= prev.version;
      const nextVersion =
        typeof payload.version === 'number' ? Math.max(prev.version, payload.version) : prev.version;

      let nextTimer = prev.timer;
      if (allowTimer && !onlyMeta && payload.timer) {
        const normalized = StudyTimer.normalizeTimer(payload.timer, Date.now());
        if (subjectFocusedRef.current || subjectSaveTimerRef.current !== null) {
          nextTimer = StudyTimer.setTimerSubject(normalized, subjectDraftRef.current, Date.now());
        } else {
          nextTimer = normalized;
          subjectDraftRef.current = normalized.subject;
        }
      }

      const nextGroups = Array.isArray(payload.groups) ? payload.groups : prev.groups;
      const nextActiveGroupId =
        (payload.activeGroupId !== undefined ? payload.activeGroupId : prev.activeGroupId) ||
        nextGroups[0]?.id ||
        null;

      return {
        ...prev,
        version: nextVersion,
        profile: payload.profile || prev.profile,
        activeGroupId: nextActiveGroupId,
        groups: nextGroups,
        dailyHistory: payload.dailyHistory !== undefined ? payload.dailyHistory : prev.dailyHistory,
        supabaseConfigured:
          payload.supabaseConfigured !== undefined ? payload.supabaseConfigured : prev.supabaseConfigured,
        lastSyncedAt: payload.lastSyncedAt !== undefined ? payload.lastSyncedAt : prev.lastSyncedAt,
        pendingSync: payload.pendingSync !== undefined ? payload.pendingSync : prev.pendingSync,
        syncStatus: payload.syncStatus !== undefined ? payload.syncStatus : prev.syncStatus,
        syncError: payload.syncError !== undefined ? payload.syncError : prev.syncError,
        timer: nextTimer,
      };
    });
  }, []);

  const persistData = useCallback(
    async (next: StudyData) => {
      if (!window.api?.saveData) return;
      const res = await window.api.saveData(next);
      if (res && !res.ok) showToast(`Couldn't save: ${res.error}`, 'error');
    },
    [showToast]
  );

  // Immediately update UI state and persist to disk.
  const commitData = useCallback(
    (updater: StudyData | ((prev: StudyData) => StudyData)) => {
      setData((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        dataRef.current = next;
        void persistData(next);
        return next;
      });
    },
    [persistData]
  );

  const saveStudyTimer = useCallback(
    async (timer: TimerState) => {
      if (!window.api?.studySaveTimer) return null;
      inFlightTimerSavesRef.current += 1;
      try {
        const res = await window.api.studySaveTimer(timer);
        if (res?.ok && res.state) {
          applyStudyState(res.state, { allowTimer: inFlightTimerSavesRef.current === 1 });
        }
        return res;
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      } finally {
        inFlightTimerSavesRef.current = Math.max(0, inFlightTimerSavesRef.current - 1);
      }
    },
    [applyStudyState]
  );

  const refreshActiveBoard = useCallback(
    async ({ silent = false, groupId: explicitId }: { silent?: boolean; groupId?: string | null } = {}) => {
      if (!window.api?.studyGetBoard) return;
      const cur = studyRef.current;
      if (!cur.groups.length) return;
      const targetId =
        explicitId || activeGroupIdRef.current || cur.activeGroupId || cur.groups[0]?.id || null;
      if (!targetId) return;

      if (!silent) {
        setStudy((prev) => ({
          ...prev,
          activeGroupId: targetId,
          boardLoading: true,
          boardError: null,
        }));
      }

      try {
        const res = await window.api.studyGetBoard(targetId);
        if (res?.state) applyStudyState(res.state, { allowTimer: false });
        if (res?.ok && res.board) {
          setStudy((prev) => ({
            ...prev,
            boardLoading: false,
            board: res.board || null,
            boardError: null,
          }));
        } else if (res?.removed) {
          const msg = res.error || 'You are no longer a member of that group.';
          setStudy((prev) => ({ ...prev, boardLoading: false, board: null, boardError: msg }));
          showToast(msg, 'error');
        } else if (res?.error) {
          setStudy((prev) => ({ ...prev, boardLoading: false, boardError: res.error || null }));
          if (!silent) showToast(res.error, 'error');
        } else {
          setStudy((prev) => ({ ...prev, boardLoading: false }));
        }
      } catch (err) {
        setStudy((prev) => ({
          ...prev,
          boardLoading: false,
          boardError: (err as Error).message,
        }));
      }
    },
    [applyStudyState, showToast]
  );

  // Fetches weekly study hours for the active group and week while discarding stale responses.
  const refreshWeeklyBoard = useCallback(
    async (
      weekStart?: string,
      { silent = false, groupId: explicitId }: { silent?: boolean; groupId?: string | null } = {}
    ) => {
      if (!window.api?.studyGetWeeklyBoard) return;
      const cur = studyRef.current;
      if (!cur.groups.length) return;
      const targetId =
        explicitId || activeGroupIdRef.current || cur.activeGroupId || cur.groups[0]?.id || null;
      if (!targetId) return;

      const normalizedWeek = Logic.weekStart(
        Logic.isValidISODate(weekStart) ? weekStart : weeklyWeekStartRef.current
      );
      const reqId = ++weeklyBoardReqRef.current;

      if (!silent) {
        setStudy((prev) => ({
          ...prev,
          activeGroupId: targetId,
          weeklyBoardLoading: true,
          weeklyBoardError: null,
        }));
      }

      try {
        const res = await window.api.studyGetWeeklyBoard({
          groupId: targetId,
          weekStart: normalizedWeek,
        });
        const currentActiveId =
          activeGroupIdRef.current || studyRef.current.activeGroupId || studyRef.current.groups[0]?.id || null;
        if (
          reqId !== weeklyBoardReqRef.current ||
          targetId !== currentActiveId ||
          normalizedWeek !== weeklyWeekStartRef.current
        ) {
          return;
        }
        if (res?.state) {
          activeGroupIdRef.current = res.state.activeGroupId || res.state.groups?.[0]?.id || null;
          applyStudyState(res.state, { allowTimer: false });
        }
        if (res?.ok && res.board) {
          setStudy((prev) => ({
            ...prev,
            weeklyBoardLoading: false,
            weeklyBoard: res.board || null,
            weeklyBoardError: null,
          }));
        } else if (res?.removed) {
          const msg = res.error || 'You are no longer a member of that group.';
          setStudy((prev) => ({
            ...prev,
            weeklyBoardLoading: false,
            weeklyBoard: null,
            weeklyBoardError: msg,
          }));
          showToast(msg, 'error');
        } else if (res?.error) {
          setStudy((prev) => ({
            ...prev,
            weeklyBoardLoading: false,
            weeklyBoardError: res.error || null,
          }));
          if (!silent) showToast(res.error, 'error');
        } else {
          setStudy((prev) => ({ ...prev, weeklyBoardLoading: false }));
        }
      } catch (err) {
        const currentActiveId =
          activeGroupIdRef.current || studyRef.current.activeGroupId || studyRef.current.groups[0]?.id || null;
        if (
          reqId !== weeklyBoardReqRef.current ||
          targetId !== currentActiveId ||
          normalizedWeek !== weeklyWeekStartRef.current
        ) {
          return;
        }
        setStudy((prev) => ({
          ...prev,
          weeklyBoardLoading: false,
          weeklyBoardError: (err as Error).message,
        }));
      }
    },
    [applyStudyState, showToast]
  );

  // Follow 6:00 AM week rollover if the user was viewing "This week".
  const curStudyWeek = Logic.weekStart(study.timer.day);
  useEffect(() => {
    if (weeklyWeekStart === prevCurStudyWeekRef.current && curStudyWeek !== prevCurStudyWeekRef.current) {
      weeklyWeekStartRef.current = curStudyWeek;
      setWeeklyWeekStart(curStudyWeek);
      setStudy((prev) => ({ ...prev, weeklyBoard: null, weeklyBoardError: null }));
      if (groupsBoardModeRef.current === 'weekly' && studyRef.current.groups.length > 0) {
        void refreshWeeklyBoard(curStudyWeek, { silent: true });
      }
    }
    prevCurStudyWeekRef.current = curStudyWeek;
  }, [curStudyWeek, weeklyWeekStart, refreshWeeklyBoard]);

  const changeGroupsBoardMode = useCallback(
    (mode: GroupsBoardMode) => {
      groupsBoardModeRef.current = mode;
      setGroupsBoardMode(mode);
      if (!studyRef.current.groups.length) return;
      const cur = studyRef.current;
      const targetId = activeGroupIdRef.current || cur.activeGroupId || cur.groups[0]?.id || null;
      if (mode === 'weekly') {
        const hasMatch = Boolean(
          targetId &&
          cur.weeklyBoard &&
          cur.weeklyBoard.group.id === targetId &&
          cur.weeklyBoard.week_start === weeklyWeekStartRef.current
        );
        void refreshWeeklyBoard(weeklyWeekStartRef.current, { silent: hasMatch });
      } else {
        const hasMatch = Boolean(targetId && cur.board && cur.board.group.id === targetId);
        void refreshActiveBoard({ silent: hasMatch });
      }
    },
    [refreshActiveBoard, refreshWeeklyBoard]
  );

  const changeWeeklyWeekStart = useCallback(
    (weekStart: string) => {
      const nextWeek = Logic.weekStart(
        Logic.isValidISODate(weekStart) ? weekStart : Logic.weekStart(studyRef.current.timer.day)
      );
      weeklyWeekStartRef.current = nextWeek;
      setWeeklyWeekStart(nextWeek);
      setStudy((prev) => ({
        ...prev,
        weeklyBoard: prev.weeklyBoard?.week_start === nextWeek ? prev.weeklyBoard : null,
        weeklyBoardError: null,
      }));
      if (studyRef.current.groups.length > 0 && groupsBoardModeRef.current === 'weekly') {
        void refreshWeeklyBoard(nextWeek);
      }
    },
    [refreshWeeklyBoard]
  );

  // Navigate across the 5 global tabs and optional sub-tab.
  const navigateTo = useCallback(
    (nextView: GlobalView, subTab?: ScheduleSubTab | GoalsLogSubTab | TrackId) => {
      setView(nextView);
      if (nextView === 'schedule' && (subTab === 'plan' || subTab === 'timetable')) {
        setScheduleSubTab(subTab);
      } else if (nextView === 'goals-log' && (subTab === 'goals' || subTab === 'logged')) {
        setGoalsLogSubTab(subTab);
      } else if (nextView === 'practice' && (subTab === 'leetcode' || subTab === 'usaco')) {
        setPracticeSubTab(subTab);
      } else if (nextView === 'groups' && studyRef.current.groups.length > 0) {
        if (groupsBoardModeRef.current === 'weekly') {
          void refreshWeeklyBoard(weeklyWeekStartRef.current, { silent: true });
        } else {
          void refreshActiveBoard({ silent: true });
        }
      }
    },
    [refreshActiveBoard, refreshWeeklyBoard]
  );

  // Initial load + IPC subscriptions.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!window.api) return;
      const [res, cat, rawStudy] = await Promise.all([
        window.api.loadData(),
        typeof window.api.getCatalog === 'function' ? window.api.getCatalog() : Promise.resolve(null),
        typeof window.api.studyLoad === 'function' ? window.api.studyLoad() : Promise.resolve(null),
      ]);
      if (cancelled) return;
      if (res) {
        setData(res.data);
        dataRef.current = res.data;
        setDataPath(res.path || '');
        if (res.notice) setLoadNotice(res.notice);
      }
      if (cat) setCatalog(cat);
      if (rawStudy) {
        const s =
          typeof rawStudy === 'object' && 'state' in rawStudy
            ? (rawStudy as unknown as { state: PublicStudyState }).state
            : rawStudy;
        activeGroupIdRef.current = s?.activeGroupId || s?.groups?.[0]?.id || null;
        if (s?.timer?.day && Logic.isValidISODate(s.timer.day)) {
          const loadedWeek = Logic.weekStart(s.timer.day);
          prevCurStudyWeekRef.current = loadedWeek;
          weeklyWeekStartRef.current = loadedWeek;
          setWeeklyWeekStart(loadedWeek);
        }
        applyStudyState(s);
        subjectDraftRef.current = s?.timer?.subject || '';
        setSubjectDraft(s?.timer?.subject || '');
      }
    })();

    const unsubData = window.api?.onDataChanged?.((next) => {
      setData(next);
      dataRef.current = next;
    });
    const unsubStudy = window.api?.onStudyChanged?.((payload) => {
      applyStudyState(payload);
    });
    const unsubZoom = window.api?.onZoomChanged?.((factor) => {
      document.documentElement.style.setProperty('--titlebar-h', `${52 / factor}px`);
      if (lastZoomRef.current !== null && factor !== lastZoomRef.current) {
        if (zoomToastIdRef.current) removeToast(zoomToastIdRef.current);
        zoomToastIdRef.current = showToast(`Zoom ${Math.round(factor * 100)}%`);
      }
      lastZoomRef.current = factor;
    });

    return () => {
      cancelled = true;
      if (typeof unsubData === 'function') unsubData();
      if (typeof unsubStudy === 'function') unsubStudy();
      if (typeof unsubZoom === 'function') unsubZoom();
    };
  }, [applyStudyState, removeToast, showToast]);

  // 1s study timer tick (checks 6:00 AM rollover), 10s board poll, 60s midnight check.
  const [, setTickNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const timerTick = setInterval(() => {
      const nowMs = Date.now();
      const curStudy = studyRef.current;
      const curTimer = curStudy.timer;
      const rolled = StudyTimer.rolloverTimer(curTimer, nowMs);
      if (rolled.day !== curTimer.day) {
        setStudy((prev) => ({
          ...prev,
          dailyHistory: StudyTimer.recordTimerInHistory(prev.dailyHistory, curTimer, nowMs),
          timer: rolled,
        }));
        void saveStudyTimer(rolled);
      } else {
        const boardMembers =
          groupsBoardModeRef.current === 'weekly'
            ? curStudy.weeklyBoard?.members
            : curStudy.board?.members;
        const friendStudying =
          viewRef.current === 'groups' &&
          Boolean(
            boardMembers?.some(
              (m) => m.study_day === rolled.day && m.status === 'studying'
            )
          );
        if (curTimer.status !== 'idle' || friendStudying) {
          setTickNow(nowMs);
        }
      }
    }, 1000);

    const boardPoll = setInterval(() => {
      const s = studyRef.current;
      if (!s.groups.length) return;
      if (viewRef.current === 'groups') {
        if (groupsBoardModeRef.current === 'weekly') {
          void refreshWeeklyBoard(weeklyWeekStartRef.current, { silent: true });
        } else {
          void refreshActiveBoard({ silent: true });
        }
      } else if (s.timer.status === 'studying') {
        void refreshActiveBoard({ silent: true });
      }
    }, 10 * 1000);

    const dayTick = setInterval(() => {
      const nowDay = Logic.todayLocal();
      if (nowDay !== todayRef.current) {
        setToday(nowDay);
      }
    }, 60 * 1000);

    return () => {
      clearInterval(timerTick);
      clearInterval(boardPoll);
      clearInterval(dayTick);
    };
  }, [refreshActiveBoard, refreshWeeklyBoard, saveStudyTimer]);

  // ---------- Goal & Entry Actions ----------

  const addGoal = useCallback(
    (name: string): boolean => {
      const res = Logic.validateGoalName(name);
      if (!res.ok) return false;
      const goal: Goal = {
        id: newId('g'),
        name: res.value,
        createdAt: todayRef.current,
        archived: false,
        subgoals: [],
        linkedTracks: [],
      };
      commitData((prev) => ({ ...prev, goals: [goal, ...prev.goals] }));
      showToast('Goal added');
      return true;
    },
    [commitData, showToast]
  );

  const renameGoal = useCallback(
    (goalId: string, name: string) => {
      commitData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) => (g.id === goalId ? { ...g, name } : g)),
      }));
    },
    [commitData]
  );

  const toggleArchiveGoal = useCallback(
    (goalId: string) => {
      const target = dataRef.current.goals.find((g) => g.id === goalId);
      if (!target) return;
      const nextArchived = !target.archived;
      commitData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) => (g.id === goalId ? { ...g, archived: nextArchived } : g)),
      }));
      showToast(nextArchived ? 'Goal archived' : 'Goal restored');
    },
    [commitData, showToast]
  );

  const deleteGoal = useCallback(
    (goalId: string) => {
      commitData((prev) => ({
        ...prev,
        goals: prev.goals.filter((g) => g.id !== goalId),
        entries: prev.entries.filter((e) => e.goalId !== goalId),
        schedules: prev.schedules
          .filter((s) => s.goalId !== goalId)
          .map((s) => ({
            ...s,
            windows: s.windows.map((w) => ({
              ...w,
              options: Logic.windowOptions(w).filter((id) => id !== goalId),
            })),
          })),
        tasks: prev.tasks.map((t) => (t.goalId === goalId ? { ...t, goalId: null } : t)),
      }));
      showToast('Goal deleted');
    },
    [commitData, showToast]
  );

  const addSubgoal = useCallback(
    (goalId: string, name: string) => {
      commitData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) =>
          g.id === goalId ? { ...g, subgoals: [...g.subgoals, { id: newId('s'), name }] } : g
        ),
      }));
      showToast(`Added ${name}`);
    },
    [commitData, showToast]
  );

  const renameSubgoal = useCallback(
    (goalId: string, subId: string, name: string) => {
      commitData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) =>
          g.id === goalId
            ? { ...g, subgoals: g.subgoals.map((s) => (s.id === subId ? { ...s, name } : s)) }
            : g
        ),
      }));
    },
    [commitData]
  );

  const deleteSubgoal = useCallback(
    (goalId: string, subId: string, subName: string) => {
      commitData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) =>
          g.id === goalId ? { ...g, subgoals: g.subgoals.filter((s) => s.id !== subId) } : g
        ),
        entries: prev.entries.map((e) =>
          e.goalId === goalId && e.subgoalId === subId
            ? { ...e, subgoalId: null, description: e.description || subName }
            : e
        ),
      }));
      showToast('Sub-goal deleted');
    },
    [commitData, showToast]
  );

  const setTrackLink = useCallback(
    (goalId: string, trackId: TrackId, on: boolean) => {
      const goal = dataRef.current.goals.find((g) => g.id === goalId);
      if (!goal) return;
      const trackName = Logic.getTrack(trackId)?.name || trackId;
      commitData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) => {
          if (g.id !== goalId) return g;
          const set = new Set(g.linkedTracks);
          if (on) set.add(trackId);
          else set.delete(trackId);
          const nextTracks = Logic.TRACKS.map((t) => t.id).filter((id) => set.has(id));
          return { ...g, linkedTracks: nextTracks };
        }),
      }));
      showToast(
        on
          ? `${trackName} solves now count towards ${goal.name}`
          : `${trackName} solves no longer count towards ${goal.name}`
      );
    },
    [commitData, showToast]
  );

  const openEntryModal = useCallback(
    (req: EntryModalRequest) => {
      if (!dataRef.current.goals.length) {
        showToast('Add a goal first, then log hours against it.');
        navigateTo('goals-log', 'goals');
        return;
      }
      setEntryModal(req);
    },
    [navigateTo, showToast]
  );

  const submitEntryModal = useCallback(
    (values: { goalId: string; subgoalId: string | null; date: string; hours: number; description: string }) => {
      const req = entryModal;
      if (!req) return;
      const targetGoal = dataRef.current.goals.find((g) => g.id === values.goalId);
      const subName = values.subgoalId
        ? targetGoal?.subgoals.find((s) => s.id === values.subgoalId)?.name || null
        : null;

      if (req.entry) {
        const editId = req.entry.id;
        commitData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) => (e.id === editId ? { ...e, ...values } : e)),
        }));
        showToast('Entry updated');
      } else {
        const created: Entry = {
          id: newId('e'),
          goalId: values.goalId,
          subgoalId: values.subgoalId,
          date: values.date,
          hours: values.hours,
          description: values.description,
          windowId: null,
          createdAt: new Date().toISOString(),
        };
        commitData((prev) => ({ ...prev, entries: [...prev.entries, created] }));
        req.onSaved?.(created);
        showToast(`Logged ${Logic.formatHours(values.hours)} h${subName ? ` to ${subName}` : ''}`);
      }
      setEntryModal(null);
    },
    [commitData, entryModal, showToast]
  );

  const deleteEntry = useCallback(
    (entryId: string) => {
      commitData((prev) => ({
        ...prev,
        entries: prev.entries.filter((e) => e.id !== entryId),
      }));
      showToast('Entry deleted');
    },
    [commitData, showToast]
  );

  // ---------- Practice Actions ----------

  const saveProblem = useCallback(
    (
      trackId: TrackId,
      values: { name: string; levelId: LevelId; minutes: number; date: string; url: string },
      editingProblem?: Problem | null
    ) => {
      if (editingProblem) {
        commitData((prev) => ({
          ...prev,
          problems: prev.problems.map((p) => (p.id === editingProblem.id ? { ...p, ...values } : p)),
        }));
      } else {
        const created: Problem = {
          id: newId('p'),
          trackId,
          ...values,
          createdAt: new Date().toISOString(),
        };
        commitData((prev) => ({ ...prev, problems: [...prev.problems, created] }));
      }
      const limit = (dataRef.current.limits[trackId] as Record<string, number>)[values.levelId];
      const levelName = Logic.getLevel(trackId, values.levelId)?.name || values.levelId;
      const verdict =
        values.minutes > limit
          ? `${Logic.formatMinutes(values.minutes - limit)} over the ${levelName} limit`
          : `within the ${levelName} limit`;
      showToast(`${editingProblem ? 'Solve updated' : 'Solve logged'}: ${verdict}`);
    },
    [commitData, showToast]
  );

  const deleteProblem = useCallback(
    (problemId: string) => {
      commitData((prev) => ({
        ...prev,
        problems: prev.problems.filter((p) => p.id !== problemId),
      }));
      showToast('Solve deleted');
    },
    [commitData, showToast]
  );

  const updateLimit = useCallback(
    (trackId: TrackId, levelId: string, minutes: number) => {
      commitData((prev) => ({
        ...prev,
        limits: {
          ...prev.limits,
          [trackId]: {
            ...prev.limits[trackId],
            [levelId]: minutes,
          },
        },
      }));
    },
    [commitData]
  );

  const refreshCatalog = useCallback(async () => {
    if (!window.api?.refreshCatalog) return;
    setRefreshingCatalog(true);
    try {
      const res = await window.api.refreshCatalog();
      if (res.ok) {
        setCatalog(res.catalog);
        showToast(
          `Problem list updated: ${res.catalog.leetcode.length.toLocaleString('en-AU')} LeetCode, ${res.catalog.usaco.length} USACO`
        );
      } else {
        showToast(res.error, 'error');
      }
    } finally {
      setRefreshingCatalog(false);
    }
  }, [showToast]);

  // ---------- Backup Actions ----------

  const exportData = useCallback(async () => {
    if (!window.api?.exportData) return;
    const res = await window.api.exportData(dataRef.current);
    if ('canceled' in res && res.canceled) return;
    if ('ok' in res && res.ok) showToast('Data exported');
    else if ('error' in res) showToast(`Couldn't export: ${res.error}`, 'error');
  }, [showToast]);

  const importDataFile = useCallback(async () => {
    if (!window.api?.importData) return null;
    return window.api.importData();
  }, []);

  const applyImportedData = useCallback(
    (next: StudyData) => {
      commitData(next);
      showToast('Data imported');
    },
    [commitData, showToast]
  );

  // ---------- Study Timer & Groups Actions ----------

  const clearPendingSubjectSave = useCallback(() => {
    if (subjectSaveTimerRef.current) {
      clearTimeout(subjectSaveTimerRef.current);
      subjectSaveTimerRef.current = null;
    }
  }, []);

  // Sync subject draft from external timer updates when the input is idle.
  useEffect(() => {
    if (!subjectFocusedRef.current && subjectSaveTimerRef.current === null) {
      subjectDraftRef.current = study.timer.subject;
      setSubjectDraft(study.timer.subject);
    }
  }, [study.timer.subject]);

  const handleSubjectFocus = useCallback((focused: boolean) => {
    subjectFocusedRef.current = focused;
    if (!focused) {
      const hadPending = subjectSaveTimerRef.current !== null;
      clearPendingSubjectSave();
      const nowMs = Date.now();
      const next = StudyTimer.setTimerSubject(studyRef.current.timer, subjectDraftRef.current, nowMs);
      subjectDraftRef.current = next.subject;
      setSubjectDraft(next.subject);
      if (hadPending || next.subject !== studyRef.current.timer.subject) {
        setStudy((prev) => ({ ...prev, timer: next }));
        void saveStudyTimer(next);
      }
    }
  }, [clearPendingSubjectSave, saveStudyTimer]);

  const handleSubjectChange = useCallback(
    (value: string) => {
      const raw = value.slice(0, StudyTimer.SUBJECT_MAX);
      subjectDraftRef.current = raw;
      setSubjectDraft(raw);
      clearPendingSubjectSave();
      subjectSaveTimerRef.current = setTimeout(() => {
        subjectSaveTimerRef.current = null;
        const latest = StudyTimer.setTimerSubject(studyRef.current.timer, subjectDraftRef.current, Date.now());
        setStudy((prev) => ({ ...prev, timer: latest }));
        void saveStudyTimer(latest);
      }, 400);
    },
    [clearPendingSubjectSave, saveStudyTimer]
  );

  const logStudySession = useCallback(
    (session: StudySession) => {
      openEntryModal({
        date: studyRef.current.timer.day,
        initialHours: StudyTimer.secondsToLogHours(session.seconds),
        initialDescription: session.subject || 'Study session',
        onSaved: (newEntry) => {
          const curTimer = studyRef.current.timer;
          const nextTimer: TimerState = {
            ...curTimer,
            sessions: curTimer.sessions.map((s) =>
              s.id === session.id ? { ...s, loggedEntryId: newEntry.id } : s
            ),
          };
          setStudy((prev) => ({ ...prev, timer: nextTimer }));
          void saveStudyTimer(nextTimer);
        },
      });
    },
    [openEntryModal, saveStudyTimer]
  );

  const startStudy = useCallback(() => {
    clearPendingSubjectSave();
    const nowMs = Date.now();
    const base = StudyTimer.setTimerSubject(studyRef.current.timer, subjectDraftRef.current, nowMs);
    const next = StudyTimer.startTimer(base, {}, nowMs);
    subjectDraftRef.current = next.subject;
    setSubjectDraft(next.subject);
    setStudy((prev) => ({ ...prev, timer: next }));
    void saveStudyTimer(next);
  }, [clearPendingSubjectSave, saveStudyTimer]);

  const pauseStudy = useCallback(() => {
    clearPendingSubjectSave();
    const nowMs = Date.now();
    const base = StudyTimer.setTimerSubject(studyRef.current.timer, subjectDraftRef.current, nowMs);
    const next = StudyTimer.pauseTimer(base, nowMs);
    subjectDraftRef.current = next.subject;
    setSubjectDraft(next.subject);
    setStudy((prev) => ({ ...prev, timer: next }));
    void saveStudyTimer(next);
  }, [clearPendingSubjectSave, saveStudyTimer]);

  const resumeStudy = useCallback(() => {
    clearPendingSubjectSave();
    const nowMs = Date.now();
    const base = StudyTimer.setTimerSubject(studyRef.current.timer, subjectDraftRef.current, nowMs);
    const next = StudyTimer.resumeTimer(base, nowMs);
    subjectDraftRef.current = next.subject;
    setSubjectDraft(next.subject);
    setStudy((prev) => ({ ...prev, timer: next }));
    void saveStudyTimer(next);
  }, [clearPendingSubjectSave, saveStudyTimer]);

  const stopStudy = useCallback(() => {
    clearPendingSubjectSave();
    const nowMs = Date.now();
    const base = StudyTimer.setTimerSubject(studyRef.current.timer, subjectDraftRef.current, nowMs);
    const { timer: next, session } = StudyTimer.stopTimer(base, {}, nowMs);
    subjectDraftRef.current = next.subject;
    setSubjectDraft(next.subject);
    setStudy((prev) => ({ ...prev, timer: next }));
    void saveStudyTimer(next);
    if (session && session.seconds >= 60) {
      showToast(`Saved ${StudyTimer.formatShortDuration(session.seconds)} session`, {
        actionLabel: 'Log to goal',
        onAction: () => logStudySession(session),
      });
    } else if (session) {
      showToast(`Saved ${StudyTimer.formatShortDuration(session.seconds)} session`);
    }
  }, [clearPendingSubjectSave, logStudySession, saveStudyTimer, showToast]);

  const selectStudyGroup = useCallback(
    (groupId: string) => {
      if (!groupId) return;
      activeGroupIdRef.current = groupId;
      setStudy((prev) => ({
        ...prev,
        activeGroupId: groupId,
        board: prev.board?.group?.id === groupId ? prev.board : null,
        boardError: null,
        weeklyBoard: prev.weeklyBoard?.group?.id === groupId ? prev.weeklyBoard : null,
        weeklyBoardError: null,
      }));
      if (groupsBoardModeRef.current === 'weekly') {
        void refreshWeeklyBoard(weeklyWeekStartRef.current, { groupId });
      } else {
        void refreshActiveBoard({ groupId });
      }
    },
    [refreshActiveBoard, refreshWeeklyBoard]
  );

  const createGroup = useCallback(
    async (name: string) => {
      if (!window.api?.studyCreateGroup) return { ok: false, error: 'Unavailable.' };
      const out = await window.api.studyCreateGroup({ name });
      if (out?.state) applyStudyState(out.state, { allowTimer: false });
      if (out?.ok && out.group) {
        activeGroupIdRef.current = out.group.id;
        setStudy((prev) => ({
          ...prev,
          activeGroupId: out.group!.id,
          board: null,
          boardError: null,
          weeklyBoard: null,
          weeklyBoardError: null,
        }));
        if (groupsBoardModeRef.current === 'weekly') {
          void refreshWeeklyBoard(weeklyWeekStartRef.current, { silent: true, groupId: out.group.id });
        } else {
          void refreshActiveBoard({ silent: true, groupId: out.group.id });
        }
        showToast(`Created "${out.group.name}" · Code ${out.group.invite_code}`);
      }
      return out;
    },
    [applyStudyState, refreshActiveBoard, refreshWeeklyBoard, showToast]
  );

  const joinGroup = useCallback(
    async (inviteCode: string) => {
      if (!window.api?.studyJoinGroup) return { ok: false, error: 'Unavailable.' };
      const out = await window.api.studyJoinGroup({ inviteCode });
      if (out?.state) applyStudyState(out.state, { allowTimer: false });
      if (out?.ok && out.group) {
        activeGroupIdRef.current = out.group.id;
        setStudy((prev) => ({
          ...prev,
          activeGroupId: out.group!.id,
          board: null,
          boardError: null,
          weeklyBoard: null,
          weeklyBoardError: null,
        }));
        if (groupsBoardModeRef.current === 'weekly') {
          void refreshWeeklyBoard(weeklyWeekStartRef.current, { silent: true, groupId: out.group.id });
        } else {
          void refreshActiveBoard({ silent: true, groupId: out.group.id });
        }
        showToast(`Joined "${out.group.name}"`);
      }
      return out;
    },
    [applyStudyState, refreshActiveBoard, refreshWeeklyBoard, showToast]
  );

  const leaveGroup = useCallback(
    async (groupId: string, groupName: string) => {
      if (!window.api?.studyLeaveGroup) return;
      const res = await window.api.studyLeaveGroup(groupId);
      if (res?.state) applyStudyState(res.state, { allowTimer: false });
      if (res?.ok) {
        const nextActive = res.state?.activeGroupId || res.state?.groups?.[0]?.id || null;
        activeGroupIdRef.current = nextActive;
        setStudy((prev) => ({
          ...prev,
          board: null,
          boardError: null,
          weeklyBoard: null,
          weeklyBoardError: null,
        }));
        if (res.state?.groups?.length) {
          if (groupsBoardModeRef.current === 'weekly') {
            void refreshWeeklyBoard(weeklyWeekStartRef.current, { silent: true, groupId: nextActive });
          } else {
            void refreshActiveBoard({ silent: true, groupId: nextActive });
          }
        }
        showToast(`Left "${groupName}"`);
      } else {
        showToast(res?.error || 'Could not leave group.', 'error');
      }
    },
    [applyStudyState, refreshActiveBoard, refreshWeeklyBoard, showToast]
  );

  const updateDisplayName = useCallback(
    async (displayName: string) => {
      if (!window.api?.studySetProfile) return { ok: false, error: 'Unavailable.' };
      const res = await window.api.studySetProfile({ displayName });
      if (res?.state) applyStudyState(res.state, { allowTimer: false });
      if (res?.ok) {
        if (studyRef.current.groups.length) {
          if (groupsBoardModeRef.current === 'weekly') {
            void refreshWeeklyBoard(weeklyWeekStartRef.current, { silent: true });
          } else {
            void refreshActiveBoard({ silent: true });
          }
        }
        showToast('Display name updated');
      }
      return res;
    },
    [applyStudyState, refreshActiveBoard, refreshWeeklyBoard, showToast]
  );

  const editStudySession = useCallback(
    (sessionId: string, patch: TimerSessionPatch): { ok: true } | { ok: false; error: string } => {
      try {
        const next = StudyTimer.editTimerSession(studyRef.current.timer, sessionId, patch, Date.now());
        setStudy((prev) => ({ ...prev, timer: next }));
        void saveStudyTimer(next);
        showToast('Session updated');
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    [saveStudyTimer, showToast]
  );

  const deleteStudySession = useCallback(
    (sessionId: string) => {
      const next = StudyTimer.deleteTimerSession(studyRef.current.timer, sessionId, Date.now());
      setStudy((prev) => ({ ...prev, timer: next }));
      void saveStudyTimer(next);
      showToast('Session deleted');
    },
    [saveStudyTimer, showToast]
  );

  return {
    data,
    catalog,
    dataPath,
    loadNotice,
    clearLoadNotice: () => setLoadNotice(null),
    today,
    view,
    scheduleSubTab,
    setScheduleSubTab,
    goalsLogSubTab,
    setGoalsLogSubTab,
    practiceSubTab,
    setPracticeSubTab,
    navigateTo,
    theme,
    toggleTheme,
    toasts,
    removeToast,
    showToast,
    refreshingCatalog,
    study,
    groupsBoardMode,
    changeGroupsBoardMode,
    weeklyWeekStart,
    changeWeeklyWeekStart,
    inFlightTimerSavesRef,
    entryModal,
    closeEntryModal: () => setEntryModal(null),
    openEntryModal,
    submitEntryModal,
    commitData,
    addGoal,
    renameGoal,
    toggleArchiveGoal,
    deleteGoal,
    addSubgoal,
    renameSubgoal,
    deleteSubgoal,
    setTrackLink,
    deleteEntry,
    saveProblem,
    deleteProblem,
    updateLimit,
    refreshCatalog,
    exportData,
    importDataFile,
    applyImportedData,
    startStudy,
    pauseStudy,
    resumeStudy,
    stopStudy,
    subjectDraft,
    handleSubjectFocus,
    handleSubjectChange,
    logStudySession,
    selectStudyGroup,
    refreshActiveBoard,
    refreshWeeklyBoard,
    createGroup,
    joinGroup,
    leaveGroup,
    updateDisplayName,
    editStudySession,
    deleteStudySession,
  };
}
