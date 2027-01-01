// Stands in for preload.ts when the widget runs on the phone (Android app
// built with Capacitor). Data lives in localStorage. On first launch it is
// filled from seed.json, the PC's schedule and tasks copied in at build time.

import {
  addDays,
  emptyData,
  formatClock12,
  formatDuration,
  formatTimeRange,
  pad2,
  parseTimeMinutes,
  todayLocal,
  toISODate,
  validateData,
  widgetDay,
} from '../src/shared/logic';
import type { DataLoadResult, SaveResult, StudyData, WindowApi } from '../src/shared/types';

const DATA_KEY = 'study-tracker-data';
const SEED_KEY = 'study-tracker-seeded-at';
const DAYS_AHEAD = 45;

interface SeedPayload {
  seededAt: string;
  data: StudyData;
}

interface TodayNotificationPlugin {
  update: (payload: { days: string }) => Promise<void>;
}

interface CapacitorRuntime {
  isNativePlatform?: () => boolean;
  registerPlugin?: (name: string) => TodayNotificationPlugin;
}

function stamp(): string {
  const d = new Date();
  return `${toISODate(d)}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

async function readSeed(): Promise<SeedPayload | null> {
  try {
    const res = await fetch('seed.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const seed = (await res.json()) as { seededAt?: unknown; data?: unknown } | null;
    const result = validateData(seed && seed.data);
    return result.ok ? { seededAt: String(seed?.seededAt || ''), data: result.data } : null;
  } catch {
    return null;
  }
}

function store(data: StudyData): void {
  localStorage.setItem(DATA_KEY, JSON.stringify(data));
}

function useSeed(seed: SeedPayload): StudyData {
  store(seed.data);
  localStorage.setItem(SEED_KEY, seed.seededAt);
  return seed.data;
}

function seedLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? 'a newer build'
    : d.toLocaleString('en-AU', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
}

async function loadData(): Promise<DataLoadResult> {
  const seed = await readSeed();
  const raw = localStorage.getItem(DATA_KEY);

  if (raw === null) {
    return { data: seed ? useSeed(seed) : emptyData(), notice: null, path: null };
  }

  let data: StudyData | null = null;
  let reason: string | null = null;
  try {
    const result = validateData(JSON.parse(raw));
    if (result.ok) data = result.data;
    else reason = result.error;
  } catch (err) {
    reason = `The saved data isn't valid JSON (${(err as Error).message}).`;
  }

  if (!data) {
    // Keep the broken copy instead of throwing it away.
    localStorage.setItem(`${DATA_KEY}-corrupt-${stamp()}`, raw);
    localStorage.removeItem(DATA_KEY);
    if (seed) return { data: useSeed(seed), notice: null, path: null };
    return {
      data: emptyData(),
      notice: { kind: 'corrupt', message: reason || 'Invalid saved data.' },
      path: null,
    };
  }

  // An updated app brings a newer schedule from the PC. Ask before replacing
  // whatever was ticked on the phone.
  if (seed && seed.seededAt && seed.seededAt > (localStorage.getItem(SEED_KEY) || '')) {
    const replace = window.confirm(
      `This version of the app includes your schedule from the PC (${seedLabel(seed.seededAt)}).\n\n` +
        'Replace what is on this phone with it? Times and tasks you ticked or added here since then will be lost.'
    );
    if (replace) return { data: useSeed(seed), notice: null, path: null };
    localStorage.setItem(SEED_KEY, seed.seededAt);
  }

  return { data, notice: null, path: null };
}

async function saveData(data: StudyData): Promise<SaveResult> {
  const result = validateData(data);
  if (!result.ok) return { ok: false, error: `Refusing to save invalid data: ${result.error}` };
  try {
    store(result.data);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// ---------- Status-bar notification (Android) ----------

const cap = (window as unknown as { Capacitor?: CapacitorRuntime }).Capacitor;
const notifier =
  cap &&
  typeof cap.isNativePlatform === 'function' &&
  cap.isNativePlatform() &&
  typeof cap.registerPlugin === 'function'
    ? cap.registerPlugin('TodayNotification')
    : null;

function dayFor(data: StudyData, date: string) {
  const day = widgetDay(data, date);
  const goal = (id: string) => data.goals.find((g) => g.id === id);
  return {
    planned: formatDuration(day.planned),
    logged: formatDuration(day.logged),
    pct: day.planned ? Math.min(100, Math.round((day.logged / day.planned) * 100)) : 0,
    items: day.items.map((it) => {
      const loggedTo = it.entry && goal(it.entry.goalId);
      const name = loggedTo
        ? loggedTo.name
        : [it.goalId, ...it.options]
            .map(goal)
            .filter(Boolean)
            .map((g) => g!.name)
            .join(' or ');
      return {
        name,
        range: formatTimeRange(it.start, it.end),
        startLabel: formatClock12(it.start),
        startMin: parseTimeMinutes(it.start),
        endMin: parseTimeMinutes(it.end, { allowMidnight: true }),
        hours: formatDuration(it.entry ? it.entry.hours : it.hours),
        done: !!it.entry,
      };
    }),
  };
}

function pushNotification(data: StudyData): void {
  if (!notifier) return;
  try {
    const days: Record<string, ReturnType<typeof dayFor>> = {};
    const today = todayLocal();
    for (let i = -1; i <= DAYS_AHEAD; i++) {
      const date = addDays(today, i);
      days[date] = dayFor(data, date);
    }
    notifier.update({ days: JSON.stringify(days) }).catch(() => {});
  } catch {
    // The notification is a nice-to-have; never let it break the widget.
  }
}

async function loadDataAndNotify(): Promise<DataLoadResult> {
  const res = await loadData();
  pushNotification(res.data);
  return res;
}

async function saveDataAndNotify(data: StudyData): Promise<SaveResult> {
  const res = await saveData(data);
  if (res.ok) pushNotification(data);
  return res;
}

// Refill the days ahead each time the app comes back to the front.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const raw = localStorage.getItem(DATA_KEY);
  if (!raw) return;
  try {
    const result = validateData(JSON.parse(raw));
    if (result.ok) pushNotification(result.data);
  } catch {
    // ignore
  }
});

const webApi: WindowApi = {
  platform: 'web',
  loadData: loadDataAndNotify,
  saveData: saveDataAndNotify,
  onDataChanged: () => () => {},
  studyLoad: async () => null,
  studySaveTimer: async () => ({ ok: true }),
  onStudyChanged: () => () => {},
};

window.api = webApi;
