import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppWindow,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  ListChecks,
  Lock,
  MoreHorizontal,
  Plus,
  X,
} from 'lucide-react';
import * as F from '../shared/focus-lock';
import * as L from '../shared/logic';
import * as ST from '../shared/study-timer';
import type {
  LockState,
  PublicStudyState,
  StudyData,
  TimerState,
  WidgetDayItem,
  WidgetMode,
  WidgetState,
} from '../shared/types';

const LOCK_MIN_KEY = 'study-tracker-lock-minutes';
const MODE_KEY = 'study-tracker-widget-mode';
const GOAL_COLORS = 8;

type LockPick = number | 'window' | 'custom';

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable; preference simply won't persist.
  }
}

function minutesNow(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function clockAt(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  return `${h % 12 || 12}:${L.pad2(d.getMinutes())}${h < 12 ? 'am' : 'pm'}`;
}

function studyMetaText(timer: TimerState, sessSec: number): string {
  if (timer.status === 'studying') return `Studying · ${ST.formatShortDuration(sessSec)}`;
  if (timer.status === 'break') return `On break · ${ST.formatShortDuration(sessSec)}`;
  const count = Array.isArray(timer.sessions) ? timer.sessions.length : 0;
  return count ? `${count} session${count === 1 ? '' : 's'} today` : 'Ready to study';
}

function unwrapStudyPayload(raw: unknown): PublicStudyState | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = 'state' in raw ? (raw as { state?: unknown }).state : raw;
  if (!candidate || typeof candidate !== 'object') return null;
  return candidate as PublicStudyState;
}

function newId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function WidgetApp() {
  const api = window.api;
  const WEB = api?.platform === 'web';
  const lockSupportedAtInit =
    !WEB && (!api?.platform || api.platform === 'win32') && typeof api?.lockState === 'function';
  const studyTimerSupported = !WEB && typeof api?.studyLoad === 'function';

  const [data, setData] = useState<StudyData>(() => L.emptyData());
  const [today, setToday] = useState<string>(() => L.todayLocal());
  const [date, setDate] = useState<string>(() => L.todayLocal());
  const [week, setWeek] = useState<string>(() => L.weekStart(L.todayLocal()));
  const [mode, setModeState] = useState<WidgetMode>('today');
  const [choosing, setChoosing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Options menu state
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuState, setMenuState] = useState<WidgetState | null>(null);

  // Tasks input
  const [taskInput, setTaskInput] = useState('');

  // Focus Lock state
  const [lockEnabled, setLockEnabled] = useState<boolean>(lockSupportedAtInit);
  const [lock, setLock] = useState<LockState | null>(null);
  const [lockPanel, setLockPanel] = useState(false);
  const [lockMin, setLockMin] = useState<number>(50);
  const [lockPick, setLockPick] = useState<LockPick>(50);
  const [lockConfirm, setLockConfirm] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const [lockAppInput, setLockAppInput] = useState('');
  const [runningApps, setRunningApps] = useState<string[]>([]);

  // Study timer state
  const [study, setStudy] = useState<PublicStudyState | null>(null);
  const [subjectDraft, setSubjectDraft] = useState('');

  const listRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const lockBtnRef = useRef<HTMLButtonElement | null>(null);
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const lockAddRef = useRef<HTMLInputElement | null>(null);
  const widgetTimerRef = useRef<HTMLElement | null>(null);
  const subjectInputRef = useRef<HTMLInputElement | null>(null);

  const studyRef = useRef<PublicStudyState | null>(null);
  studyRef.current = study;
  const inFlightTimerSavesRef = useRef(0);
  const subjectSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const subjectDraftRef = useRef(subjectDraft);
  subjectDraftRef.current = subjectDraft;

  const lockOn = Boolean(lockEnabled && lock && lock.active);
  const lockLeft = lockOn && lock?.until ? lock.until - nowMs : 0;
  const lockApps = lock ? lock.apps : [];

  const goalById = useCallback(
    (id: string) => data.goals.find((g) => g.id === id),
    [data.goals]
  );

  const goalColor = useCallback(
    (id: string) => `gc${Math.max(data.goals.findIndex((g) => g.id === id), 0) % GOAL_COLORS}`,
    [data.goals]
  );

  // Sync body class for mode-tasks styling
  useEffect(() => {
    document.body.classList.toggle('mode-tasks', mode === 'tasks');
    return () => {
      document.body.classList.remove('mode-tasks');
    };
  }, [mode]);

  // Apply incoming study payload while preserving optimistic saves & focused subject typing
  const applyStudyPayload = useCallback(
    (rawPayload: unknown, { isSaveReply = false }: { isSaveReply?: boolean } = {}) => {
      if (!studyTimerSupported) return;
      const payload = unwrapStudyPayload(rawPayload);
      if (!payload) return;

      const ts = Date.now();
      const prev = studyRef.current;
      if (!prev) {
        const normalized = ST.normalizeTimer(payload.timer, ts);
        const next: PublicStudyState = { ...payload, timer: normalized };
        studyRef.current = next;
        setStudy(next);
        setSubjectDraft(normalized.subject || '');
        return;
      }

      const incomingVer = typeof payload.version === 'number' ? payload.version : 0;
      const currentVer = typeof prev.version === 'number' ? prev.version : 0;
      if (incomingVer < currentVer) return;

      const preserveLocalTimer =
        inFlightTimerSavesRef.current > 0 && (isSaveReply || incomingVer <= currentVer);
      let nextTimer = preserveLocalTimer
        ? prev.timer
        : payload.timer
          ? ST.normalizeTimer(payload.timer, ts)
          : prev.timer;

      const subjectFocused =
        Boolean(subjectInputRef.current && document.activeElement === subjectInputRef.current);
      if (!preserveLocalTimer && (subjectFocused || subjectSaveTimerRef.current !== null)) {
        nextTimer = ST.setTimerSubject(nextTimer, subjectDraftRef.current, ts);
      } else if (!preserveLocalTimer) {
        setSubjectDraft(nextTimer.subject || '');
      }

      const next: PublicStudyState = { ...prev, ...payload, timer: nextTimer };
      studyRef.current = next;
      setStudy(next);
    },
    [studyTimerSupported]
  );

  const saveStudyTimer = useCallback(
    async (nextTimer: TimerState) => {
      if (!studyTimerSupported || !studyRef.current || !api?.studySaveTimer) return;
      const optimistic: PublicStudyState = { ...studyRef.current, timer: nextTimer };
      studyRef.current = optimistic;
      setStudy(optimistic);
      inFlightTimerSavesRef.current += 1;
      let decremented = false;
      try {
        const res = await api.studySaveTimer(nextTimer);
        inFlightTimerSavesRef.current = Math.max(0, inFlightTimerSavesRef.current - 1);
        decremented = true;
        if (res && res.ok && res.state) {
          applyStudyPayload(res.state, { isSaveReply: true });
        }
      } catch {
        // Keep optimistic local timer state; main process tracks sync status.
      } finally {
        if (!decremented) {
          inFlightTimerSavesRef.current = Math.max(0, inFlightTimerSavesRef.current - 1);
        }
      }
    },
    [api, applyStudyPayload, studyTimerSupported]
  );

  // Initial load + subscriptions
  useEffect(() => {
    let alive = true;

    async function init() {
      const [res, ws, lk, studyRes] = await Promise.all([
        api.loadData(),
        !WEB && api.widgetState ? api.widgetState() : Promise.resolve(null),
        lockSupportedAtInit && api.lockState ? api.lockState() : Promise.resolve(null),
        studyTimerSupported && api.studyLoad ? api.studyLoad() : Promise.resolve(null),
      ]);
      if (!alive) return;

      setData(res.data);

      if (lk && lk.supported === false) {
        setLockEnabled(false);
        setLock(null);
        setLockPanel(false);
      } else if (lk) {
        setLock(lk);
      }

      if (studyTimerSupported && studyRes) {
        applyStudyPayload(studyRes);
      }

      if (lockSupportedAtInit && (!lk || lk.supported !== false)) {
        const savedMin = Number(readStorage(LOCK_MIN_KEY));
        if (F.validateMinutes(savedMin).ok) {
          setLockMin(savedMin);
          setLockPick((F.PRESETS as readonly number[]).includes(savedMin) ? savedMin : 'custom');
        }
      }

      let initialMode = ws?.mode;
      if (WEB) {
        const storedMode = readStorage(MODE_KEY);
        if (storedMode === 'tasks' || storedMode === 'today') {
          initialMode = storedMode;
        }
      }
      if (initialMode === 'tasks') setModeState('tasks');

      if (res.notice) {
        setNotice(
          res.notice.kind === 'corrupt'
            ? "Your data file couldn't be read. Open the app for details."
            : "Your data file couldn't be opened, so nothing can be saved."
        );
      }
    }

    void init();

    const unsubData = typeof api?.onDataChanged === 'function'
      ? api.onDataChanged((nextData) => setData(nextData))
      : undefined;

    const unsubLock =
      lockSupportedAtInit && typeof api?.onLockChanged === 'function'
        ? api.onLockChanged((nextLock) => {
            if (nextLock && nextLock.supported === false) {
              setLockEnabled(false);
              setLock(null);
              setLockPanel(false);
              return;
            }
            setLock(nextLock);
          })
        : undefined;

    const unsubStudy =
      studyTimerSupported && typeof api?.onStudyChanged === 'function'
        ? api.onStudyChanged((payload) => applyStudyPayload(payload))
        : undefined;

    return () => {
      alive = false;
      if (typeof unsubData === 'function') unsubData();
      if (typeof unsubLock === 'function') unsubLock();
      if (typeof unsubStudy === 'function') unsubStudy();
      if (subjectSaveTimerRef.current !== null) {
        clearTimeout(subjectSaveTimerRef.current);
        subjectSaveTimerRef.current = null;
      }
    };
  }, [api, applyStudyPayload, lockSupportedAtInit, studyTimerSupported, WEB]);

  // Day/midnight tick (60s) + visibilitychange
  const tickDay = useCallback(() => {
    const nowDay = L.todayLocal();
    setToday((prevToday) => {
      if (nowDay !== prevToday) {
        setDate((d) => (d === prevToday ? nowDay : d));
        setWeek((w) => (w === L.weekStart(prevToday) ? L.weekStart(nowDay) : w));
      }
      return nowDay;
    });
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    const id = setInterval(tickDay, 60 * 1000);
    const onVis = () => {
      if (!document.hidden) tickDay();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [tickDay]);

  // 1s live timer tick while Focus Lock or Study Timer is active
  useEffect(() => {
    const needTick = lockOn || (studyTimerSupported && Boolean(study?.timer));
    if (!needTick) return;
    const id = setInterval(() => {
      const ts = Date.now();
      setNowMs(ts);
      const curStudy = studyRef.current;
      if (studyTimerSupported && curStudy?.timer) {
        const rolled = ST.rolloverTimer(curStudy.timer, ts);
        if (rolled.day !== curStudy.timer.day) {
          void saveStudyTimer(rolled);
        }
      }
    }, 1000);
    return () => clearInterval(id);
  }, [lockOn, saveStudyTimer, study?.timer, studyTimerSupported]);

  // ---------- Actions ----------

  const save = useCallback(
    async (nextData: StudyData, previous: StudyData) => {
      setData(nextData);
      const res = await api.saveData(nextData);
      if (res.ok) {
        setError(null);
      } else {
        setData(previous);
        setError(`Couldn't save: ${res.error}`);
      }
    },
    [api]
  );

  const shiftDay = useCallback(
    (n: number) => {
      if (mode === 'tasks') setWeek((w) => L.addDays(w, n * 7));
      else setDate((d) => L.addDays(d, n));
      setChoosing(null);
      setLockPanel(false);
    },
    [mode]
  );

  const closeMenu = useCallback(({ focus = false }: { focus?: boolean } = {}) => {
    setMenuOpen(false);
    setMenuState(null);
    if (focus) menuBtnRef.current?.focus();
  }, []);

  const openMenu = useCallback(async () => {
    const ws = WEB || !api.widgetState ? null : await api.widgetState();
    setMenuState(ws);
    setMenuOpen(true);
    setTimeout(() => {
      const first = menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
      first?.focus();
    }, 0);
  }, [WEB, api]);

  const setMode = useCallback(
    async (nextMode: WidgetMode) => {
      if (nextMode === mode) return;
      setModeState(nextMode);
      setChoosing(null);
      setLockPanel(false);
      if (nextMode === 'tasks') setWeek(L.weekStart(today));
      if (WEB) {
        writeStorage(MODE_KEY, nextMode);
      } else {
        await api.setWidgetMode?.(nextMode);
      }
    },
    [WEB, api, mode, today]
  );

  const openLockPanel = useCallback(async () => {
    if (!lockEnabled) return;
    closeMenu();
    setLockPanel(true);
    setLockConfirm(false);
    setLockError(null);
    setChoosing(null);
    setTimeout(() => {
      if (lockOn) {
        listRef.current?.querySelector<HTMLButtonElement>('[data-action="lock"]')?.focus();
      } else {
        lockAddRef.current?.focus();
      }
    }, 0);
    if (api.runningApps) {
      const running = await api.runningApps();
      setRunningApps(running);
    }
  }, [api, closeMenu, lockEnabled, lockOn]);

  const closeLockPanel = useCallback(() => {
    setLockPanel(false);
    setLockConfirm(false);
    setLockError(null);
    setTimeout(() => lockBtnRef.current?.focus(), 0);
  }, []);

  // Click outside menu + keyboard shortcuts
  useEffect(() => {
    const onDocMouseDown = (ev: MouseEvent) => {
      if (!menuOpen) return;
      const target = ev.target as Node | null;
      if (target && (menuRef.current?.contains(target) || menuBtnRef.current?.contains(target))) return;
      closeMenu();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (menuOpen) {
          closeMenu({ focus: true });
        } else if (lockConfirm) {
          setLockConfirm(false);
        } else if (lockPanel) {
          closeLockPanel();
        } else if (choosing) {
          const id = choosing;
          setChoosing(null);
          setTimeout(() => {
            listRef.current
              ?.querySelector<HTMLButtonElement>(`[data-action="toggle"][data-win="${id}"]`)
              ?.focus();
          }, 0);
        }
        return;
      }
      const targetEl = ev.target as HTMLElement | null;
      if (menuOpen || targetEl?.tagName === 'INPUT') return;
      if (ev.key === 'ArrowLeft') shiftDay(-1);
      else if (ev.key === 'ArrowRight') shiftDay(1);
    };

    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [choosing, closeLockPanel, closeMenu, lockConfirm, lockPanel, menuOpen, shiftDay]);

  // ---------- Window logging ----------

  const logWindow = (it: WidgetDayItem, goalId?: string) => {
    const nextData: StudyData = {
      ...data,
      entries: [
        ...data.entries,
        {
          id: newId('e'),
          ...L.windowLogEntry(it, goalId),
          createdAt: new Date().toISOString(),
        },
      ],
    };
    setChoosing(null);
    void save(nextData, data);
  };

  const unlogWindow = (it: WidgetDayItem) => {
    if (!it.entry) return;
    const nextData: StudyData = {
      ...data,
      entries: data.entries.filter((e) => e.id !== it.entry!.id),
    };
    void save(nextData, data);
  };

  const toggleWindow = (it: WidgetDayItem) => {
    if (date > today) return;
    if (it.entry) {
      unlogWindow(it);
    } else if (it.options.length) {
      const next = choosing === it.id ? null : it.id;
      setChoosing(next);
      if (next) {
        setTimeout(() => {
          listRef.current
            ?.querySelector<HTMLButtonElement>(`[data-action="log-to"][data-win="${it.id}"]`)
            ?.focus();
        }, 0);
      }
    } else {
      logWindow(it);
    }
  };

  // ---------- Tasks ----------

  const toggleTask = (id: string) => {
    const nextData: StudyData = {
      ...data,
      tasks: data.tasks.map((t) =>
        t.id !== id ? t : { ...t, done: !t.done, doneAt: t.done ? '' : new Date().toISOString() }
      ),
    };
    void save(nextData, data);
  };

  const handleAddTask = (ev: React.FormEvent) => {
    ev.preventDefault();
    const res = L.validateTaskText(taskInput);
    if (!res.ok) {
      addInputRef.current?.focus();
      return;
    }
    const nextData: StudyData = {
      ...data,
      tasks: [
        ...(data.tasks || []),
        {
          id: newId('t'),
          text: res.value,
          goalId: null,
          week,
          done: false,
          doneAt: '',
          createdAt: new Date().toISOString(),
        },
      ],
    };
    setTaskInput('');
    setTimeout(() => {
      if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    }, 0);
    void save(nextData, data);
  };

  // ---------- Focus lock helpers ----------

  const currentWindow = (): WidgetDayItem | undefined => {
    const now = minutesNow();
    return L.widgetDay(data, today).items.find(
      (it) =>
        now >= L.parseTimeMinutes(it.start)! &&
        now < L.parseTimeMinutes(it.end, { allowMidnight: true })!
    );
  };

  const minutesUntilEnd = (it: WidgetDayItem): number => {
    const d = new Date();
    const endMin = L.parseTimeMinutes(it.end, { allowMidnight: true })!;
    const secs = endMin * 60 - (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds());
    return Math.max(1, Math.ceil(secs / 60));
  };

  const effectiveLockMinutes = (): number => {
    if (lockPick === 'window') {
      const it = currentWindow();
      return it ? minutesUntilEnd(it) : lockMin;
    }
    return lockMin;
  };

  const startLabel = (): string => {
    const m = effectiveLockMinutes();
    if (!F.validateMinutes(m).ok) return 'Start lock';
    if (lockConfirm) return `Sure? Locked until ${clockAt(nowMs + m * 60000)}`;
    return `Lock for ${L.formatDuration(m / 60)}`;
  };

  const saveLockApps = async (apps: string[]) => {
    if (!api.setLockApps) return;
    const res = await api.setLockApps(apps);
    setLock(res.state);
    setLockError(res.ok ? null : res.error || null);
  };

  const handleAddLockApp = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const r = F.validateApp(lockAppInput);
    if (!r.ok) {
      setLockError(r.error);
    } else if (lockApps.length >= F.MAX_APPS) {
      setLockError(`You can block up to ${F.MAX_APPS} apps.`);
    } else {
      setLockAppInput('');
      setLockError(null);
      await saveLockApps([...lockApps, r.value]);
    }
    setLockConfirm(false);
    lockAddRef.current?.focus();
  };

  const handleRemoveLockApp = async (exe: string) => {
    await saveLockApps(lockApps.filter((a) => a !== exe));
    setLockConfirm(false);
    lockAddRef.current?.focus();
  };

  const handleStartLock = async () => {
    const minutes = effectiveLockMinutes();
    const v = F.validateMinutes(minutes);
    if (!v.ok) {
      setLockError(v.error);
      setLockConfirm(false);
      return;
    }
    if (!lockConfirm) {
      setLockConfirm(true);
      setLockError(null);
      return;
    }
    if (!api.startLock) return;
    const res = await api.startLock({ minutes, apps: lockApps });
    setLock(res.state);
    setLockConfirm(false);
    if (!res.ok) {
      setLockError(res.error || null);
      return;
    }
    if (lockPick !== 'window') {
      writeStorage(LOCK_MIN_KEY, String(minutes));
    }
    setLockPanel(false);
    setTimeout(() => lockBtnRef.current?.focus(), 0);
  };

  // ---------- Study timer actions ----------

  const handleStudyAction = (action: 'timer-start' | 'timer-pause' | 'timer-resume' | 'timer-stop') => {
    if (!studyTimerSupported || !study?.timer) return;
    if (subjectSaveTimerRef.current !== null) {
      clearTimeout(subjectSaveTimerRef.current);
      subjectSaveTimerRef.current = null;
    }
    const ts = Date.now();
    const baseTimer = ST.setTimerSubject(study.timer, subjectDraft, ts);

    let nextTimer: TimerState | null = null;
    if (action === 'timer-start') nextTimer = ST.startTimer(baseTimer, { subject: subjectDraft }, ts);
    else if (action === 'timer-pause') nextTimer = ST.pauseTimer(baseTimer, ts);
    else if (action === 'timer-resume') nextTimer = ST.resumeTimer(baseTimer, ts);
    else if (action === 'timer-stop') nextTimer = ST.stopTimer(baseTimer, {}, ts).timer;

    if (nextTimer) void saveStudyTimer(nextTimer);
  };

  const handleSubjectChange = (val: string) => {
    setSubjectDraft(val);
    if (!study?.timer) return;
    const nextTimer = ST.setTimerSubject(study.timer, val, Date.now());
    setStudy((prev) => (prev ? { ...prev, timer: nextTimer } : prev));

    if (subjectSaveTimerRef.current !== null) clearTimeout(subjectSaveTimerRef.current);
    subjectSaveTimerRef.current = setTimeout(() => {
      subjectSaveTimerRef.current = null;
      if (studyRef.current?.timer) {
        void saveStudyTimer(ST.setTimerSubject(studyRef.current.timer, val, Date.now()));
      }
    }, 350);
  };

  const flushSubjectSave = (val: string) => {
    if (!studyRef.current?.timer) return;
    if (subjectSaveTimerRef.current !== null) {
      clearTimeout(subjectSaveTimerRef.current);
      subjectSaveTimerRef.current = null;
      void saveStudyTimer(ST.setTimerSubject(studyRef.current.timer, val, Date.now()));
    }
  };

  // ---------- Computed view values ----------

  const isTasksMode = mode === 'tasks';
  const unit = isTasksMode ? 'week' : 'day';
  const modeLabel = isTasksMode ? "Back to today's schedule" : "Show this week's tasks";

  const renderDayLabel = () => {
    if (isTasksMode) {
      const cur = L.weekStart(today);
      const diff = Math.round(
        (L.parseISODate(week).getTime() - L.parseISODate(cur).getTime()) / 86400000
      );
      const rel = diff === 0 ? 'This week' : diff === -7 ? 'Last week' : diff === 7 ? 'Next week' : null;
      const range = L.formatWeekRange(week);
      return rel ? (
        <>
          <b>{rel}</b>
          <span>{range}</span>
        </>
      ) : (
        <b>{range}</b>
      );
    }
    const d = L.parseISODate(date);
    const short = d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
    const diff = Math.round(
      (d.getTime() - L.parseISODate(today).getTime()) / 86400000
    );
    const rel = diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : null;
    return rel ? (
      <>
        <b>{rel}</b>
        <span>{short}</span>
      </>
    ) : (
      <b>{short}</b>
    );
  };

  const dayData = L.widgetDay(data, date);
  const weekTasks = L.tasksForWeek(data.tasks, week);
  const taskProg = L.taskProgress(weekTasks);
  const dayPct = dayData.planned ? Math.min(100, Math.round((dayData.logged / dayData.planned) * 100)) : 0;

  const showFoot =
    !(lockEnabled && lockPanel) &&
    (Boolean(error) || (isTasksMode ? weekTasks.length > 0 : dayData.items.length > 0));

  const footPct = isTasksMode ? taskProg.pct : dayPct;

  const studyTimer = study?.timer ? ST.rolloverTimer(study.timer, nowMs) : null;
  const studyTotalSec = studyTimer ? ST.todayTotalSeconds(studyTimer, nowMs) : 0;
  const studySessSec = studyTimer ? ST.currentSessionSeconds(studyTimer, nowMs) : 0;

  const curWin = lockEnabled && lockPanel && !lockOn ? currentWindow() : undefined;

  return (
    <>
      <header className="bar">
        <button
          type="button"
          className="ib"
          data-action="prev"
          aria-label={`Previous ${unit}`}
          title={`Previous ${unit}`}
          onClick={() => shiftDay(-1)}
        >
          <ChevronLeft strokeWidth={1.8} aria-hidden="true" />
        </button>
        <div className="day" id="day" aria-live="polite">
          {renderDayLabel()}
        </div>
        <button
          type="button"
          className="ib"
          data-action="next"
          aria-label={`Next ${unit}`}
          title={`Next ${unit}`}
          onClick={() => shiftDay(1)}
        >
          <ChevronRight strokeWidth={1.8} aria-hidden="true" />
        </button>
        <div className="bar-fill" />
        {lockEnabled && (
          <button
            ref={lockBtnRef}
            type="button"
            className={`ib${lockOn ? ' locked' : ''}`}
            data-action="lock"
            id="lock-btn"
            aria-pressed={lockPanel || lockOn}
            aria-label="Focus lock"
            title="Focus lock"
            onClick={() => (lockPanel ? closeLockPanel() : void openLockPanel())}
          >
            <Lock strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="ib"
          data-action="mode"
          id="mode-btn"
          aria-pressed={isTasksMode}
          aria-label={modeLabel}
          title={modeLabel}
          onClick={() => void setMode(isTasksMode ? 'today' : 'tasks')}
        >
          {isTasksMode ? (
            <Clock strokeWidth={1.8} aria-hidden="true" />
          ) : (
            <ListChecks strokeWidth={1.8} aria-hidden="true" />
          )}
        </button>
        <button
          ref={menuBtnRef}
          type="button"
          className="ib"
          data-action="menu"
          id="menu-btn"
          aria-label="Options"
          title="Options"
          aria-haspopup="true"
          aria-expanded={menuOpen}
          onClick={() => (menuOpen ? closeMenu() : void openMenu())}
        >
          <MoreHorizontal strokeWidth={1.8} aria-hidden="true" />
        </button>
        {!WEB && (
          <>
            <button
              type="button"
              className="ib"
              data-action="open-app"
              aria-label="Open Study Tracker"
              title="Open Study Tracker"
              onClick={() => void api.openApp?.()}
            >
              <AppWindow strokeWidth={1.8} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ib ib-close"
              data-action="close"
              aria-label="Close widget"
              title="Close widget"
              onClick={() => void api.closeWidget?.()}
            >
              <X strokeWidth={1.8} aria-hidden="true" />
            </button>
          </>
        )}
      </header>

      {studyTimerSupported && (
        <section
          ref={widgetTimerRef}
          className="wt-bar"
          id="widget-timer"
          aria-label="Study timer"
          hidden={!studyTimer}
        >
          {studyTimer && (
            <>
              <div className="wt-top">
                <span className={`wt-dot ${studyTimer.status}`} id="wt-dot" aria-hidden="true" />
                <div className="wt-info">
                  <div className="wt-clock" id="wt-clock">
                    {ST.formatClockHMS(studyTotalSec)}
                  </div>
                  <div className="wt-meta" id="wt-meta">
                    {studyMetaText(studyTimer, studySessSec)}
                  </div>
                </div>
                <div className="wt-actions" id="wt-actions" data-status={studyTimer.status}>
                  {studyTimer.status === 'studying' && (
                    <>
                      <button
                        type="button"
                        className="wt-btn"
                        data-action="timer-pause"
                        onClick={() => handleStudyAction('timer-pause')}
                      >
                        Pause
                      </button>
                      <button
                        type="button"
                        className="wt-btn"
                        data-action="timer-stop"
                        onClick={() => handleStudyAction('timer-stop')}
                      >
                        Stop
                      </button>
                    </>
                  )}
                  {studyTimer.status === 'break' && (
                    <>
                      <button
                        type="button"
                        className="wt-btn wt-btn-primary"
                        data-action="timer-resume"
                        onClick={() => handleStudyAction('timer-resume')}
                      >
                        Resume
                      </button>
                      <button
                        type="button"
                        className="wt-btn"
                        data-action="timer-stop"
                        onClick={() => handleStudyAction('timer-stop')}
                      >
                        Stop
                      </button>
                    </>
                  )}
                  {studyTimer.status === 'idle' && (
                    <button
                      type="button"
                      className="wt-btn wt-btn-primary"
                      data-action="timer-start"
                      onClick={() => handleStudyAction('timer-start')}
                    >
                      Start
                    </button>
                  )}
                </div>
              </div>
              <input
                ref={subjectInputRef}
                id="wt-subject"
                className="wt-subject"
                type="text"
                maxLength={ST.SUBJECT_MAX}
                placeholder="Subject (optional)…"
                aria-label="Study subject"
                value={subjectDraft}
                onChange={(e) => handleSubjectChange(e.target.value)}
                onBlur={(e) => {
                  if (e.relatedTarget && widgetTimerRef.current?.contains(e.relatedTarget as Node)) {
                    return;
                  }
                  flushSubjectSave(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    flushSubjectSave(e.currentTarget.value);
                    e.currentTarget.blur();
                  }
                }}
              />
            </>
          )}
        </section>
      )}

      <div ref={menuRef} className="menu" id="menu" role="menu" hidden={!menuOpen}>
        {menuOpen && (
          <>
            {!WEB && menuState && (
              <>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={menuState.pinned}
                  data-action="pin"
                  onClick={async () => {
                    if (api.setWidgetPinned) {
                      setMenuState(await api.setWidgetPinned(!menuState.pinned));
                    }
                  }}
                >
                  <span className="chk">
                    {menuState.pinned && <Check strokeWidth={2.4} aria-hidden="true" />}
                  </span>
                  Keep on top
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={menuState.openAtLogin}
                  data-action="login"
                  disabled={!menuState.loginAvailable}
                  onClick={async () => {
                    if (api.setWidgetAtLogin) {
                      setMenuState(await api.setWidgetAtLogin(!menuState.openAtLogin));
                    }
                  }}
                >
                  <span className="chk">
                    {menuState.openAtLogin && <Check strokeWidth={2.4} aria-hidden="true" />}
                  </span>
                  <span>
                    Open when I sign in
                    {!menuState.loginAvailable && <small>Only in the installed app</small>}
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              role="menuitem"
              data-action="today"
              onClick={() => {
                closeMenu();
                setLockPanel(false);
                setDate(today);
                setWeek(L.weekStart(today));
              }}
            >
              <span className="chk" />
              {isTasksMode ? 'Back to this week' : 'Back to today'}
            </button>
          </>
        )}
      </div>

      {lockEnabled && (
        <div className="lockbar" id="lockbar" role="status" hidden={!lockOn || lockPanel}>
          {lockOn && lock && (
            <>
              <Lock strokeWidth={2} aria-hidden="true" />
              <b>{F.formatRemaining(lockLeft)}</b>
              <span>
                {lockApps.map(F.displayName).join(', ')} blocked until {clockAt(lock.until!)}
              </span>
            </>
          )}
        </div>
      )}

      <main ref={listRef} className="list" id="list">
        {lockEnabled && lockPanel ? (
          lockOn && lock ? (
            <div className="lp lp-on">
              <div className="lp-count" id="lp-count">
                {F.formatRemaining(lockLeft)}
              </div>
              <p className="lp-hint">
                Locked until <b>{clockAt(lock.until!)}</b>. It can&apos;t be stopped early.
              </p>
              <div className="lp-label">Blocked</div>
              <div className="apps">
                {lockApps.map((a) => (
                  <span key={a} className="app">
                    {F.displayName(a)}
                  </span>
                ))}
              </div>
              <p className="lp-hint lp-small">
                In an emergency, quit Study Tracker. The lock comes back if you reopen it before it ends.
              </p>
              <button type="button" className="link" data-action="lock" onClick={closeLockPanel}>
                Back
              </button>
            </div>
          ) : (
            <div className="lp">
              <p className="lp-hint">
                Closes these apps until the time is up. Once started, it can&apos;t be stopped.
              </p>
              <div className="lp-label">For</div>
              <div className="chips">
                {F.PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`chip${lockPick === m ? ' on' : ''}`}
                    data-action="lock-preset"
                    data-min={m}
                    onClick={() => {
                      setLockPick(m);
                      setLockMin(m);
                      setLockConfirm(false);
                      setLockError(null);
                    }}
                  >
                    {L.formatDuration(m / 60)}
                  </button>
                ))}
                {curWin && (
                  <button
                    type="button"
                    className={`chip${lockPick === 'window' ? ' on' : ''}`}
                    data-action="lock-window"
                    title="Until the end of the window you're in"
                    onClick={() => {
                      setLockPick('window');
                      setLockConfirm(false);
                      setLockError(null);
                    }}
                  >
                    Until {L.formatClock12(curWin.end)}
                  </button>
                )}
              </div>
              <label className="lp-mins">
                <input
                  type="number"
                  id="lock-min"
                  data-action="lock-min"
                  min={F.MIN_MINUTES}
                  max={F.MAX_MINUTES}
                  step={1}
                  value={effectiveLockMinutes()}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    setLockMin(nextVal);
                    setLockPick(
                      (F.PRESETS as readonly number[]).includes(nextVal) ? nextVal : 'custom'
                    );
                    setLockConfirm(false);
                    setLockError(null);
                  }}
                />{' '}
                minutes
              </label>
              <div className="lp-label">Block</div>
              <div className="apps">
                {lockApps.length ? (
                  lockApps.map((a) => (
                    <span key={a} className="app">
                      {F.displayName(a)}
                      <button
                        type="button"
                        data-action="lock-remove"
                        data-app={a}
                        aria-label={`Remove ${a}`}
                        title="Remove"
                        onClick={() => void handleRemoveLockApp(a)}
                      >
                        <X strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    </span>
                  ))
                ) : (
                  <span className="lp-none">No apps yet</span>
                )}
              </div>
              <form
                className="add lp-add"
                id="lock-add-form"
                autoComplete="off"
                noValidate
                onSubmit={(e) => void handleAddLockApp(e)}
              >
                <label htmlFor="lock-add" className="sr-only">
                  App to block
                </label>
                <input
                  ref={lockAddRef}
                  id="lock-add"
                  data-action="lock-add"
                  type="text"
                  list="running-apps"
                  maxLength={100}
                  placeholder="App, e.g. discord.exe"
                  value={lockAppInput}
                  onChange={(e) => setLockAppInput(e.target.value)}
                />
                <button type="submit" className="ib" aria-label="Add app" title="Add app">
                  <Plus strokeWidth={2} aria-hidden="true" />
                </button>
              </form>
              {lockError && <p className="notice lp-err">{lockError}</p>}
              <div className="lp-actions">
                <button
                  type="button"
                  className={`lp-start${lockConfirm ? ' confirm' : ''}`}
                  data-action="lock-start"
                  disabled={!lockApps.length}
                  onClick={() => void handleStartLock()}
                >
                  {startLabel()}
                </button>
                <button
                  type="button"
                  className="link"
                  data-action={lockConfirm ? 'lock-unconfirm' : 'lock'}
                  onClick={() => (lockConfirm ? setLockConfirm(false) : closeLockPanel())}
                >
                  {lockConfirm ? 'Not yet' : 'Cancel'}
                </button>
              </div>
            </div>
          )
        ) : notice ? (
          <div className="empty">
            <p className="notice">{notice}</p>
            {!WEB && !isTasksMode && (
              <button
                type="button"
                className="link"
                data-action="open-app"
                onClick={() => void api.openApp?.()}
              >
                Open Study Tracker
              </button>
            )}
          </div>
        ) : isTasksMode ? (
          weekTasks.length === 0 ? (
            <div className="empty">
              <p>No tasks {week === L.weekStart(today) ? 'this week' : 'for this week'}.</p>
              <p>Add one below{WEB ? '' : ', or in the Tasks tab of the app'}.</p>
            </div>
          ) : (
            weekTasks.map((t) => {
              const goal = t.goalId ? goalById(t.goalId) : null;
              const label = `${t.text}${goal ? `, ${goal.name}` : ''}. ${
                t.done ? 'Done. Click to undo' : 'Click to mark done'
              }`;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`row task-row ${goal ? goalColor(goal.id) : 'gc-none'}${
                    t.done ? ' done' : ''
                  }`}
                  data-action="task"
                  data-task={t.id}
                  aria-pressed={t.done}
                  aria-label={label}
                  onClick={() => toggleTask(t.id)}
                >
                  <span className="tick">
                    <Check strokeWidth={2.6} aria-hidden="true" />
                  </span>
                  <span className="body">
                    <span className="name">{t.text}</span>
                    {goal && <span className="meta">{goal.name}</span>}
                  </span>
                </button>
              );
            })
          )
        ) : dayData.items.length === 0 ? (
          <div className="empty">
            <p>Nothing planned {date === today ? 'today' : 'this day'}.</p>
            {WEB ? (
              <p>Plan it in the PC app, then rebuild the phone app.</p>
            ) : (
              <button
                type="button"
                className="link"
                data-action="open-app"
                onClick={() => void api.openApp?.()}
              >
                Plan your week
              </button>
            )}
          </div>
        ) : (
          dayData.items.map((it) => {
            const goals = [it.goalId, ...it.options].map(goalById).filter(Boolean);
            const loggedTo = it.entry ? goalById(it.entry.goalId) : null;
            const shown = loggedTo || goalById(it.goalId);
            if (!shown) return null;
            const name = loggedTo ? loggedTo.name : goals.map((g) => g!.name).join(' or ');
            const future = date > today;
            const now =
              date === today &&
              minutesNow() >= L.parseTimeMinutes(it.start)! &&
              minutesNow() < L.parseTimeMinutes(it.end, { allowMidnight: true })!;
            const brMin = L.breakMinutes(it);
            const hours = it.entry ? it.entry.hours : it.hours;
            const range = L.formatTimeRange(it.start, it.end);
            const label = it.entry
              ? `${name}, ${range}, logged ${L.formatDuration(hours)}. Click to undo`
              : `${name}, ${range}, ${L.formatDuration(hours)}${
                  brMin ? ` after ${brMin} min of breaks` : ''
                }. ${future ? 'Upcoming' : 'Click to log'}`;

            return (
              <React.Fragment key={it.id}>
                <button
                  type="button"
                  className={`row ${goalColor(shown.id)}${it.entry ? ' done' : ''}`}
                  data-action="toggle"
                  data-win={it.id}
                  aria-pressed={Boolean(it.entry)}
                  aria-label={label}
                  disabled={future}
                  onClick={() => toggleWindow(it)}
                >
                  <span className="tick">
                    <Check strokeWidth={2.6} aria-hidden="true" />
                  </span>
                  <span className="body">
                    <span className="name">{name}</span>
                    <span className="meta">
                      {now && (
                        <>
                          <span className="now">Now</span> ·{' '}
                        </>
                      )}
                      {range}
                      {brMin > 0 && (
                        <>
                          {' '}
                          · <Coffee strokeWidth={1.8} aria-hidden="true" />
                          {brMin}m
                        </>
                      )}
                    </span>
                  </span>
                  <span className="hrs">{L.formatDuration(hours)}</span>
                </button>
                {choosing === it.id && !it.entry && (
                  <div className="choose" role="group" aria-label="Log this time to">
                    {goals.map((g) => (
                      <button
                        key={g!.id}
                        type="button"
                        className={goalColor(g!.id)}
                        data-action="log-to"
                        data-win={it.id}
                        data-goal={g!.id}
                        onClick={() => logWindow(it, g!.id)}
                      >
                        {g!.name}
                      </button>
                    ))}
                  </div>
                )}
              </React.Fragment>
            );
          })
        )}
      </main>

      <form
        className="add"
        id="add-form"
        autoComplete="off"
        noValidate
        hidden={!isTasksMode || Boolean(notice) || lockPanel}
        onSubmit={handleAddTask}
      >
        <label htmlFor="add-input" className="sr-only">
          New task
        </label>
        <input
          ref={addInputRef}
          id="add-input"
          type="text"
          maxLength={L.TASK_MAX}
          placeholder="Add a task…"
          value={taskInput}
          onChange={(e) => setTaskInput(e.target.value)}
        />
        <button type="submit" className="ib" id="add-btn" aria-label="Add task" title="Add task">
          <Plus strokeWidth={2} aria-hidden="true" />
        </button>
      </form>

      <footer className={`foot${error ? ' err' : ''}`} id="foot" hidden={!showFoot}>
        {showFoot &&
          (error ? (
            <div className="foot-line">{error}</div>
          ) : (
            <>
              <div className="foot-line">
                <span>
                  {isTasksMode ? (
                    <>
                      <b>{taskProg.done}</b> of {taskProg.total} done
                    </>
                  ) : (
                    <>
                      <b>{L.formatDuration(dayData.logged)}</b> of{' '}
                      {L.formatDuration(dayData.planned)} logged
                    </>
                  )}
                </span>
                <span>{footPct}%</span>
              </div>
              <div
                className="meter"
                role="progressbar"
                aria-label={isTasksMode ? 'Tasks done' : 'Logged'}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={footPct}
              >
                <i style={{ width: `${footPct}%` }} />
              </div>
            </>
          ))}
      </footer>

      {lockEnabled && (
        <datalist id="running-apps">
          {runningApps.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      )}
    </>
  );
}
