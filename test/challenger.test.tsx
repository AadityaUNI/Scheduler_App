import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as G from '../electron/group-sync';
import * as SUPABASE_CONFIG from '../electron/supabase-config';
import { App } from '../src/app/App';
import * as L from '../src/shared/logic';
import * as ST from '../src/shared/study-timer';
import type { PublicStudyState, StudyData, WindowApi } from '../src/shared/types';
import { WidgetApp } from '../src/widget/WidgetApp';

const ROOT = path.resolve(__dirname, '..');

function makeStudyState(overrides: Partial<PublicStudyState> = {}): PublicStudyState {
  const nowMs = Date.now();
  return {
    version: 1,
    profile: { userId: 'u1', displayName: 'Aaditya' },
    timer: ST.emptyTimer(nowMs),
    activeGroupId: null,
    groups: [],
    supabaseConfigured: true,
    lastSyncedAt: null,
    pendingSync: false,
    syncStatus: 'idle',
    syncError: null,
    ...overrides,
  };
}

function createMockAppApi(opts: {
  platform?: string;
  data?: StudyData;
  study?: PublicStudyState;
} = {}) {
  let studyState = opts.study ?? makeStudyState();
  let currentData = opts.data ?? L.emptyData();

  const api: WindowApi = {
    platform: opts.platform ?? 'win32',
    loadData: vi.fn(async () => ({ data: currentData, notice: null, path: 'C:\\data.json' })),
    saveData: vi.fn(async (next) => {
      currentData = next;
      return { ok: true as const };
    }),
    onDataChanged: vi.fn(() => () => {}),
    getCatalog: vi.fn(async () => ({ fetchedAt: '2026-10-14T00:00:00.000Z', leetcode: [], usaco: [] })),
    studyLoad: vi.fn(async () => studyState),
    studySaveTimer: vi.fn(async (timer) => {
      studyState = { ...studyState, version: studyState.version + 1, timer };
      return { ok: true, state: studyState };
    }),
    studySetProfile: vi.fn(async (profile) => {
      const displayName = typeof profile === 'string' ? profile : profile.displayName;
      studyState = {
        ...studyState,
        version: studyState.version + 1,
        profile: { ...studyState.profile, displayName },
      };
      return { ok: true, state: studyState };
    }),
    studyGetBoard: vi.fn(async () => ({
      ok: true,
      board: { group: { id: 'g1', name: 'Group', invite_code: 'ABC-123' }, members: [] },
      state: studyState,
    })),
    onStudyChanged: vi.fn(() => () => {}),
    onZoomChanged: vi.fn(() => () => {}),
  };

  return {
    api,
    getData: () => currentData,
    getStudy: () => studyState,
  };
}

describe('Gate 2 Challenger: Built bundles, file:// CSP, and sandboxed preload', () => {
  it('built dist-renderer and dist-web (when present) contain CSP-safe IIFE bundles without process.env or module scripts', () => {
    const rendererDir = path.join(ROOT, 'dist-renderer');
    const webDir = path.join(ROOT, 'dist-web');

    if (fs.existsSync(path.join(rendererDir, 'app.js'))) {
      for (const rel of ['app.js', 'app.css', 'index.html', 'widget.js', 'widget.css', 'widget.html']) {
        expect(fs.existsSync(path.join(rendererDir, rel))).toBe(true);
      }
      for (const file of [path.join(rendererDir, 'app.js'), path.join(rendererDir, 'widget.js')]) {
        const js = fs.readFileSync(file, 'utf8');
        expect(js).not.toMatch(/process\.env/);
        expect(js).not.toMatch(/\bprocess\./);
        expect(js).not.toMatch(/import\.meta/);
        expect(js.trimStart().startsWith('(function()') || js.trimStart().startsWith('(()')).toBe(true);
      }
      for (const htmlPath of [path.join(rendererDir, 'index.html'), path.join(rendererDir, 'widget.html')]) {
        const html = fs.readFileSync(htmlPath, 'utf8');
        expect(html).not.toMatch(/type=["']module["']/i);
        expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
        expect(html).toContain("script-src 'self'");
      }
    }

    if (fs.existsSync(path.join(webDir, 'web-api.js'))) {
      for (const rel of ['web-api.js', 'widget.js', 'widget.css', 'index.html', 'mobile.css', 'capacitor.js']) {
        expect(fs.existsSync(path.join(webDir, rel))).toBe(true);
      }
      const webJs = fs.readFileSync(path.join(webDir, 'web-api.js'), 'utf8');
      expect(webJs).not.toMatch(/process\.env/);
      expect(webJs).not.toMatch(/\bprocess\./);
      expect(webJs).not.toMatch(/import\.meta/);
      expect(webJs.trimStart().startsWith('(function()') || webJs.trimStart().startsWith('(()')).toBe(true);

      const webHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
      expect(webHtml).not.toMatch(/type=["']module["']/i);
      expect(webHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
      expect(webHtml).toContain("script-src 'self'");
    }

    // Source HTML shells and sandboxed preload.js invariants always hold even before build
    for (const srcHtml of [
      path.join(ROOT, 'src', 'index.html'),
      path.join(ROOT, 'src', 'widget.html'),
      path.join(ROOT, 'web', 'index.html'),
    ]) {
      const html = fs.readFileSync(srcHtml, 'utf8');
      expect(html).not.toMatch(/type=["']module["']/i);
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
      expect(html).toContain("script-src 'self'");
    }

    // Sandboxed preload.js must only require('electron')
    const preloadJs = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    const requires = [...preloadJs.matchAll(/require\((['"])([^'"]+)\1\)/g)].map((m) => m[2]);
    expect(requires).toEqual(['electron']);
  });
});

describe('Gate 2 Challenger: study-timer, rollover, edit/delete, and stress edge cases', () => {
  it('handles 05:59:59 -> 06:00:00 rollover and active session clamping cleanly', () => {
    const tBefore = new Date(2027, 2, 1, 5, 59, 59).getTime();
    const tExact = new Date(2027, 2, 1, 6, 0, 0).getTime();
    const tAfter = new Date(2027, 2, 1, 6, 0, 5).getTime();

    let timer = ST.emptyTimer(tBefore);
    timer = { ...timer, dailySeconds: 5000 };
    timer = ST.startTimer(timer, { subject: 'Graphs' }, tBefore - 60_000);

    // At 05:59:59, still previous study day
    const beforeRoll = ST.rolloverTimer(timer, tBefore);
    expect(beforeRoll.day).toBe('2027-02-28');
    expect(beforeRoll.dailySeconds).toBe(5000);
    expect(ST.todayTotalSeconds(beforeRoll, tBefore)).toBe(5060);

    // At 06:00:00, new study day starts; active session carries starting from 06:00:00
    const atExact = ST.rolloverTimer(timer, tExact);
    expect(atExact.day).toBe('2027-03-01');
    expect(atExact.dailySeconds).toBe(0);
    expect(atExact.status).toBe('studying');
    expect(atExact.startedAt).toBe(tExact);
    expect(ST.todayTotalSeconds(atExact, tExact)).toBe(0);
    expect(ST.todayTotalSeconds(atExact, tAfter)).toBe(5);
  });

  it('handles >24h edits, sub-second patches, cross-day stale timers, and 200+ rapid transitions', () => {
    const day1 = new Date(2027, 0, 1, 10, 0, 0).getTime();
    const day2 = new Date(2027, 0, 2, 10, 0, 0).getTime();

    let timer = ST.emptyTimer(day1);
    timer = ST.startTimer(timer, { subject: 'DP' }, day1);
    timer = ST.stopTimer(timer, { id: 's1' }, day1 + 1800_000).timer;

    // Sub-second patch rounds to at least 1s
    const subSec = ST.editTimerSession(timer, 's1', { seconds: 0.4 }, day1 + 2000_000);
    expect(subSec.sessions[0].seconds).toBe(1);
    expect(subSec.dailySeconds).toBe(1);

    // >24h edit clamps to MAX_DAY_SECONDS (86400)
    const over24h = ST.editTimerSession(timer, 's1', { seconds: 100_000 }, day1 + 2000_000);
    expect(over24h.sessions[0].seconds).toBe(ST.MAX_DAY_SECONDS);
    expect(over24h.dailySeconds).toBe(ST.MAX_DAY_SECONDS);

    // Calling edit/delete on yesterday's timer after 6am rollover safely rolls over to empty today
    const afterRoll = ST.editTimerSession(timer, 's1', { seconds: 900 }, day2);
    expect(afterRoll.day).toBe('2027-01-02');
    expect(afterRoll.sessions).toEqual([]);
    expect(afterRoll.dailySeconds).toBe(0);

    // Stress: >100 sessions caps sessions array at 100 while maintaining dailySeconds accurately
    let stress = ST.emptyTimer(day1);
    let now = day1;
    for (let i = 0; i < 120; i++) {
      stress = ST.startTimer(stress, { subject: `S${i}` }, now);
      now += 10_000;
      stress = ST.stopTimer(stress, { id: `id_${i}` }, now).timer;
      now += 1_000;
    }
    expect(stress.sessions).toHaveLength(100);
    expect(stress.dailySeconds).toBe(120 * 10);
    stress = ST.editTimerSession(stress, 'id_119', { seconds: 25 }, now);
    expect(stress.dailySeconds).toBe(120 * 10 + 15);
    stress = ST.deleteTimerSession(stress, 'id_119', now);
    expect(stress.dailySeconds).toBe(119 * 10);
  });
});

describe('Gate 2 Challenger: adversarial v1-v6 data and study-groups.json normalization', () => {
  it('rejects subtle corrupt v1-v6 payloads and safely normalizes study-groups.json edge cases', () => {
    const badPayloads: unknown[] = [
      // Duplicate goal IDs
      { version: 1, goals: [{ id: 'g1', name: 'A' }, { id: 'g1', name: 'B' }], entries: [] },
      // Entry exceeding 24h or 0h
      { version: 1, goals: [{ id: 'g1', name: 'A' }], entries: [{ id: 'e1', goalId: 'g1', date: '2027-01-01', hours: 24.01, description: 'x' }] },
      { version: 1, goals: [{ id: 'g1', name: 'A' }], entries: [{ id: 'e1', goalId: 'g1', date: '2027-01-01', hours: 0, description: 'x' }] },
      // Break touching window boundary (must sit strictly inside)
      {
        version: 4,
        goals: [{ id: 'g1', name: 'A' }],
        entries: [],
        schedules: [{
          id: 's1',
          goalId: 'g1',
          weeklyHours: null,
          windows: [{ id: 'w1', weekday: 0, start: '09:00', end: '11:00', breaks: [{ start: '09:00', minutes: 10 }] }],
        }],
      },
      // Overlapping schedule windows in same goal
      {
        version: 4,
        goals: [{ id: 'g1', name: 'A' }],
        entries: [],
        schedules: [{
          id: 's1',
          goalId: 'g1',
          weeklyHours: null,
          windows: [
            { id: 'w1', weekday: 0, start: '09:00', end: '11:00' },
            { id: 'w2', weekday: 0, start: '10:45', end: '12:00' },
          ],
        }],
      },
      // Task > TASK_MAX
      {
        version: 5,
        goals: [],
        entries: [],
        tasks: [{ id: 't1', text: 'a'.repeat(L.TASK_MAX + 1), week: '2027-01-04', done: false }],
      },
    ];

    for (const p of badPayloads) {
      expect(L.validateData(p).ok).toBe(false);
    }

    // study-groups.json with >100 sessions, legacy session missing id/startedAt, and legacy supabaseOverride
    const now = new Date(2027, 0, 1, 15, 0, 0).getTime();
    const manySessions = Array.from({ length: 110 }, (_, i) => ({
      endedAt: now - i * 60_000,
      seconds: 60,
      subject: `  Sub  ${i}  `,
    }));
    const { store, needsSave } = ST.normalizeStudyStore(
      {
        profile: {
          userId: 'legacy-uid-1234',
          secret: 'legacy-secret-1234567890',
          displayName: 'Legacy User',
        },
        timer: {
          day: '2027-01-01',
          dailySeconds: 6600,
          status: 'idle',
          sessions: manySessions,
        },
        activeGroupId: 'missing-gid',
        groups: [{ id: 'g1', name: 'Group 1', invite_code: 'AAA-111' }],
        supabaseOverride: { url: 'https://old.supabase.co', anonKey: 'old_key' },
      },
      now
    );

    expect(needsSave).toBe(false);
    expect(store.profile.userId).toBe('legacy-uid-1234');
    expect(store.activeGroupId).toBe('g1');
    expect(store.timer.sessions).toHaveLength(100);
    expect(store.timer.sessions[0].id).toMatch(/^sess_/);
    expect(store.timer.sessions[0].startedAt).toBe(store.timer.sessions[0].endedAt - 60_000);
    expect(store.supabaseOverride).toBeDefined();
  });
});

describe('Gate 2 Challenger: @supabase/supabase-js error and response edge cases', () => {
  it('handles Response.error() (status 0) and non-JSON 502 HTML gateway errors cleanly', async () => {
    const profile = {
      userId: 'u-1111',
      secret: 'secret-1111-2222-3333-4444',
      displayName: 'Aaditya',
    };

    // Real Response.error() has status 0
    const errClient = G.createClient(
      { url: SUPABASE_CONFIG.SUPABASE_URL, anonKey: SUPABASE_CONFIG.SUPABASE_ANON_KEY },
      { fetchFn: async () => Response.error() }
    );
    let caughtZero: G.GroupSyncError | null = null;
    try {
      await errClient.getMyGroups({ profile, studyDay: '2027-01-01' });
    } catch (e) {
      caughtZero = e as G.GroupSyncError;
    }
    expect(caughtZero?.offline).toBe(true);

    // Non-JSON 502 HTML error from proxy/CDN must not crash with JSON parse uncaught error
    const html502Client = G.createClient(
      { url: SUPABASE_CONFIG.SUPABASE_URL, anonKey: SUPABASE_CONFIG.SUPABASE_ANON_KEY },
      {
        fetchFn: async () =>
          new Response('<html><body>502 Bad Gateway</body></html>', {
            status: 502,
            headers: { 'Content-Type': 'text/html' },
          }),
      }
    );
    let caught502: G.GroupSyncError | null = null;
    try {
      await html502Client.syncStudyStatus({ profile, timer: ST.emptyTimer() });
    } catch (e) {
      caught502 = e as G.GroupSyncError;
    }
    expect(caught502).toBeInstanceOf(Error);
    expect(caught502?.message.length).toBeGreaterThan(0);
    expect(caught502?.offline).toBeFalsy();
  });
});

describe('Gate 2 Challenger: UI edge cases (goal deletion, rapid tabs, malformed storage, session edit validation)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
    delete document.documentElement.dataset.theme;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('rapidly switches tabs/sub-tabs and deletes a goal with linked schedules, OR-options, and tasks', async () => {
    const today = L.todayLocal();
    const week = L.weekStart(today);
    const data: StudyData = {
      ...L.emptyData(),
      goals: [
        { id: 'g1', name: 'Algorithms', createdAt: today, archived: false, subgoals: [], linkedTracks: ['leetcode'] },
        { id: 'g2', name: 'Systems', createdAt: today, archived: false, subgoals: [], linkedTracks: [] },
      ],
      entries: [
        { id: 'e1', goalId: 'g1', subgoalId: null, date: today, hours: 1.5, description: 'Trees', windowId: null, createdAt: '1' },
      ],
      schedules: [
        {
          id: 's1',
          goalId: 'g1',
          weeklyHours: 5,
          windows: [{ id: 'w1', weekday: 0, start: '09:00', end: '11:00', breaks: [], options: ['g2'] }],
        },
        {
          id: 's2',
          goalId: 'g2',
          weeklyHours: 4,
          windows: [{ id: 'w2', weekday: 1, start: '14:00', end: '16:00', breaks: [], options: ['g1'] }],
        },
      ],
      tasks: [
        { id: 't1', text: 'Solve 5 DP problems', goalId: 'g1', week, done: false, doneAt: '', createdAt: '1' },
      ],
    };

    const mock = createMockAppApi({ data });
    window.api = mock.api;

    render(<App />);
    await screen.findByText('Algorithms');

    // Rapid tab/sub-tab switching stress
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByRole('tab', { name: 'Schedule' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Time Table' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Create a Plan' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Practice' }));
      fireEvent.click(screen.getByRole('tab', { name: 'USACO' }));
      fireEvent.click(screen.getByRole('tab', { name: 'LeetCode' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Tasks' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Goals & Log' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Logged' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Goals' }));
    }

    // Delete goal g1 ("Algorithms")
    const algoCard = screen.getByRole('article', { name: 'Algorithms' });
    fireEvent.click(within(algoCard).getByRole('button', { name: 'Delete goal' }));
    const dlg = screen.getByRole('dialog');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Delete goal' }));

    await waitFor(() => expect(mock.api.saveData).toHaveBeenCalled());
    const saved = mock.getData();
    expect(saved.goals.map((g) => g.id)).toEqual(['g2']);
    expect(saved.entries).toEqual([]);
    expect(saved.schedules).toHaveLength(1);
    expect(saved.schedules[0].windows[0].options).toEqual([]);
    expect(saved.tasks[0].goalId).toBeNull();

    // Navigating to Time Table and Tasks after deletion stays clean
    fireEvent.click(screen.getByRole('tab', { name: 'Schedule' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Time Table' }));
    expect(screen.getByText('Every week')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(screen.getByText('Solve 5 DP problems')).toBeInTheDocument();
  });

  it('tolerates malformed localStorage values in both App and WidgetApp', async () => {
    localStorage.setItem('study-tracker-theme', 'invalid-theme-value');
    localStorage.setItem('study-tracker-lock-minutes', 'not-a-number');
    localStorage.setItem('study-tracker-widget-mode', 'invalid-mode');

    const mock = createMockAppApi();
    window.api = mock.api;
    render(<App />);
    await waitFor(() => expect(mock.api.loadData).toHaveBeenCalled());
    expect(document.documentElement.dataset.theme).toBeUndefined();
    cleanup();

    const widgetApi: WindowApi = {
      platform: 'win32',
      loadData: vi.fn(async () => ({ data: L.emptyData(), notice: null, path: null })),
      saveData: vi.fn(async () => ({ ok: true as const })),
      onDataChanged: vi.fn(() => () => {}),
      widgetState: vi.fn(async () => ({
        mode: 'today' as const,
        pinned: false,
        loginAvailable: false,
        openAtLogin: false,
      })),
      lockState: vi.fn(async () => ({
        active: false,
        until: null,
        apps: ['discord.exe'],
        now: Date.now(),
        supported: true,
      })),
      studyLoad: vi.fn(async () => makeStudyState()),
      studySaveTimer: vi.fn(async (t) => ({ ok: true, state: makeStudyState({ timer: t }) })),
      onLockChanged: vi.fn(() => () => {}),
      onStudyChanged: vi.fn(() => () => {}),
    };
    window.api = widgetApi;
    render(<WidgetApp />);
    await waitFor(() => expect(widgetApi.loadData).toHaveBeenCalled());
    expect(document.getElementById('day')?.textContent).toBeTruthy();
  });

  it('rejects invalid duration (>24h or 0h) in EditSessionModal without calling studySaveTimer', async () => {
    const nowMs = Date.now();
    const start = new Date(2027, 0, 1, 9, 0, 0).getTime();
    const timer = {
      ...ST.emptyTimer(nowMs),
      dailySeconds: 1800,
      sessions: [
        {
          id: 'sess_1',
          startedAt: start,
          endedAt: start + 1800 * 1000,
          seconds: 1800,
          subject: 'Math',
          loggedEntryId: null,
        },
      ],
    };

    const mock = createMockAppApi({ study: makeStudyState({ timer }) });
    window.api = mock.api;

    render(<App />);
    await waitFor(() => expect(mock.api.studyLoad).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit session' }));
    const dlg = screen.getByRole('dialog');

    // >24h rejected
    fireEvent.change(within(dlg).getByLabelText('Hours'), { target: { value: '25' } });
    fireEvent.change(within(dlg).getByLabelText('Minutes'), { target: { value: '0' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Save changes' }));
    expect(within(dlg).getByText(/within 24 hours/i)).toBeInTheDocument();
    expect(mock.api.studySaveTimer).not.toHaveBeenCalled();

    // 0h 0m rejected
    fireEvent.change(within(dlg).getByLabelText('Hours'), { target: { value: '0' } });
    fireEvent.change(within(dlg).getByLabelText('Minutes'), { target: { value: '0' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Save changes' }));
    expect(within(dlg).getByText(/greater than 0/i)).toBeInTheDocument();
    expect(mock.api.studySaveTimer).not.toHaveBeenCalled();
  });

  it('rejects equal start & end time (e.g. 10:00 to 10:00) in EditSessionModal instead of silently saving 24h', async () => {
    const nowMs = Date.now();
    const start = new Date(2027, 0, 1, 9, 0, 0).getTime();
    const timer = {
      ...ST.emptyTimer(nowMs),
      dailySeconds: 1800,
      sessions: [
        {
          id: 'sess_1',
          startedAt: start,
          endedAt: start + 1800 * 1000,
          seconds: 1800,
          subject: 'Math',
          loggedEntryId: null,
        },
      ],
    };

    const mock = createMockAppApi({ study: makeStudyState({ timer }) });
    window.api = mock.api;

    render(<App />);
    await waitFor(() => expect(mock.api.studyLoad).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit session' }));
    const dlg = screen.getByRole('dialog');

    fireEvent.change(within(dlg).getByLabelText('Start time'), { target: { value: '10:00' } });
    fireEvent.change(within(dlg).getByLabelText('End time'), { target: { value: '10:00' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Save changes' }));

    // Check whether it rejected equal start/end or silently saved 86400s (24h)!
    expect(mock.api.studySaveTimer).not.toHaveBeenCalled();
  });
});
