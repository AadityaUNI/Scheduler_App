import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/app/App';
import * as Logic from '../src/shared/logic';
import * as StudyTimer from '../src/shared/study-timer';
import type { PublicStudyState, StudyData, WindowApi } from '../src/shared/types';

function makeStudyState(overrides: Partial<PublicStudyState> = {}): PublicStudyState {
  const nowMs = Date.now();
  return {
    version: 1,
    profile: { userId: 'u1', displayName: 'Aaditya' },
    timer: StudyTimer.emptyTimer(nowMs),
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

function createMockApi(opts: {
  platform?: string;
  data?: StudyData;
  study?: PublicStudyState;
} = {}) {
  let studyState = opts.study ?? makeStudyState();
  const data = opts.data ?? Logic.emptyData();

  const api: WindowApi = {
    platform: opts.platform ?? 'win32',
    loadData: vi.fn(async () => ({ data, notice: null, path: 'C:\\data.json' })),
    saveData: vi.fn(async () => ({ ok: true as const })),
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

  return { api };
}

describe('UI navigation, sync settings removal & Groups actions', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
    delete document.documentElement.dataset.theme;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders 5 global tabs and sub-tabs, with Planner completely absent', async () => {
    const { api } = createMockApi();
    window.api = api;

    render(<App />);
    await waitFor(() => expect(api.loadData).toHaveBeenCalled());

    const topNav = screen.getByRole('tablist', { name: 'View' });
    const tabs = within(topNav).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Schedule',
      'Goals & Log',
      'Practice',
      'Tasks',
      'Groups',
    ]);

    // Default: Goals & Log -> Goals / Logged sub-tabs
    expect(screen.getByRole('tab', { name: 'Goals' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Logged' })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('tab', { name: 'Logged' }));
    expect(screen.getByRole('tab', { name: 'Logged' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Current streak')).toBeInTheDocument();

    // Schedule -> Create a Plan / Time Table sub-tabs (no "Planner")
    fireEvent.click(screen.getByRole('tab', { name: 'Schedule' }));
    expect(screen.getByRole('tab', { name: 'Create a Plan' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Time Table' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.queryByText(/planner/i)).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Time Table' }));
    expect(screen.getByRole('tab', { name: 'Time Table' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Every week')).toBeInTheDocument();
    expect(screen.queryByText(/planner/i)).toBeNull();

    // Practice -> LeetCode / USACO sub-tabs
    fireEvent.click(screen.getByRole('tab', { name: 'Practice' }));
    expect(screen.getByRole('tab', { name: 'LeetCode' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { level: 2, name: 'LeetCode' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'USACO' }));
    expect(screen.getByRole('tab', { name: 'USACO' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { level: 2, name: 'USACO' })).toBeInTheDocument();

    // Tasks & Groups global tabs
    fireEvent.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(document.getElementById('view-tasks')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
    expect(document.getElementById('view-groups')).toBeInTheDocument();
  });

  it('Goal "Open LeetCode" / "Open USACO" cross-navigates to Practice sub-tabs', async () => {
    const data: StudyData = {
      ...Logic.emptyData(),
      goals: [
        {
          id: 'g1',
          name: 'Competitive Programming',
          createdAt: '2026-10-14',
          archived: false,
          subgoals: [],
          linkedTracks: ['leetcode', 'usaco'],
        },
      ],
    };
    const { api } = createMockApi({ data });
    window.api = api;

    render(<App />);
    await screen.findByText('Competitive Programming');

    fireEvent.click(screen.getByRole('button', { name: 'Open LeetCode' }));
    expect(screen.getByRole('tab', { name: 'Practice' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'LeetCode' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('tab', { name: 'Goals & Log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open USACO' }));
    expect(screen.getByRole('tab', { name: 'Practice' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'USACO' })).toHaveAttribute('aria-selected', 'true');
  });

  it('removes exposed Sync Settings UI, edits Display Name, and shows sync indicator only on offline/error', async () => {
    // 1. Idle state: no sync indicator, no Sync Settings UI, Display Name modal works
    const idleMock = createMockApi({ study: makeStudyState({ syncStatus: 'idle' }) });
    window.api = idleMock.api;

    render(<App />);
    await waitFor(() => expect(idleMock.api.studyLoad).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));

    for (const forbidden of [
      'Project URL',
      'Test connection',
      'Reset to built-in',
      'Copy SQL setup',
      'Ready to sync',
      'Sync & profile',
    ]) {
      expect(screen.queryByText(new RegExp(forbidden, 'i'))).toBeNull();
    }
    expect(document.querySelector('.sync-indicator')).toBeNull();

    // Edit Display Name
    fireEvent.click(document.getElementById('study-name-btn')!);
    expect(screen.getByRole('heading', { name: 'Edit display name' })).toBeInTheDocument();
    const nameInput = screen.getByLabelText('Display name');
    fireEvent.change(nameInput, { target: { value: 'Maya' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(idleMock.api.studySetProfile).toHaveBeenCalledWith({ displayName: 'Maya' })
    );
    await waitFor(() =>
      expect(document.getElementById('study-name-btn')?.textContent).toBe('Maya')
    );

    cleanup();

    // 2. Synced state: indicator still hidden
    const syncedMock = createMockApi({ study: makeStudyState({ syncStatus: 'synced' }) });
    window.api = syncedMock.api;
    render(<App />);
    await waitFor(() => expect(syncedMock.api.studyLoad).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
    expect(document.querySelector('.sync-indicator')).toBeNull();

    cleanup();

    // 3. Offline state: subtle Offline indicator shown
    const offlineMock = createMockApi({
      study: makeStudyState({ syncStatus: 'offline', syncError: 'Offline — saved locally' }),
    });
    window.api = offlineMock.api;
    render(<App />);
    await waitFor(() => expect(offlineMock.api.studyLoad).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
    const offlineBadge = screen.getByRole('status');
    expect(offlineBadge).toHaveClass('sync-indicator', 'offline');
    expect(offlineBadge).toHaveTextContent('Offline');

    cleanup();

    // 4. Error state: subtle Sync error indicator shown
    const errorMock = createMockApi({
      study: makeStudyState({ syncStatus: 'error', syncError: 'Invalid key' }),
    });
    window.api = errorMock.api;
    render(<App />);
    await waitFor(() => expect(errorMock.api.studyLoad).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
    const errBadge = screen.getByRole('status');
    expect(errBadge).toHaveClass('sync-indicator', 'error');
    expect(errBadge).toHaveTextContent('Sync error');
    expect(errBadge).toHaveAttribute('title', 'Invalid key');
  });

  it("edits and deletes Today's sessions in GroupsView via studySaveTimer", async () => {
    const nowMs = Date.now();
    const start1 = nowMs - 3_600_000;
    const start2 = nowMs - 1_500_000;
    const timer = {
      ...StudyTimer.emptyTimer(nowMs),
      dailySeconds: 3000,
      sessions: [
        {
          id: 'sess_1',
          startedAt: start1,
          endedAt: start1 + 1800 * 1000,
          seconds: 1800,
          subject: 'Algorithms',
          loggedEntryId: null,
        },
        {
          id: 'sess_2',
          startedAt: start2,
          endedAt: start2 + 1200 * 1000,
          seconds: 1200,
          subject: 'DP',
          loggedEntryId: null,
        },
      ],
    };

    const { api } = createMockApi({ study: makeStudyState({ timer }) });
    window.api = api;

    render(<App />);
    await waitFor(() => expect(api.studyLoad).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));

    // Edit first session: 30m -> 1h 0m (3600s, +1800 delta), subject "Algorithms" -> "Graphs"
    const editButtons = screen.getAllByRole('button', { name: 'Edit session' });
    fireEvent.click(editButtons[0]);

    expect(screen.getByRole('heading', { name: 'Edit study session' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Subject/i), { target: { value: 'Graphs' } });
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(api.studySaveTimer).toHaveBeenCalledTimes(1));
    const afterEdit = vi.mocked(api.studySaveTimer).mock.calls[0][0];
    expect(afterEdit.dailySeconds).toBe(4800);
    expect(afterEdit.sessions[0].subject).toBe('Graphs');
    expect(afterEdit.sessions[0].seconds).toBe(3600);

    // Delete second session (1200s): dailySeconds drops from 4800 to 3600
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete session' });
    fireEvent.click(deleteButtons[1]);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Delete this session?')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete session' }));

    await waitFor(() => expect(api.studySaveTimer).toHaveBeenCalledTimes(2));
    const afterDelete = vi.mocked(api.studySaveTimer).mock.calls[1][0];
    expect(afterDelete.dailySeconds).toBe(3600);
    expect(afterDelete.sessions.map((s) => s.id)).toEqual(['sess_1']);
  });

  it('supports theme toggle, body.mac on darwin, and #topbar-timer-pill navigation to Groups', async () => {
    const nowMs = Date.now();
    const activeTimer = StudyTimer.startTimer(
      { ...StudyTimer.emptyTimer(nowMs), dailySeconds: 600 },
      { subject: 'Systems' },
      nowMs - 30_000
    );
    const { api } = createMockApi({
      platform: 'darwin',
      study: makeStudyState({ timer: activeTimer }),
    });
    window.api = api;

    render(<App />);
    await waitFor(() => expect(api.studyLoad).toHaveBeenCalled());

    // macOS body class
    expect(document.body.classList.contains('mac')).toBe(true);

    // Theme toggle
    const themeBtn = document.getElementById('theme-toggle-btn')!;
    fireEvent.click(themeBtn);
    const firstTheme = document.documentElement.dataset.theme;
    expect(firstTheme === 'dark' || firstTheme === 'light').toBe(true);
    expect(localStorage.getItem('study-tracker-theme')).toBe(firstTheme);

    fireEvent.click(themeBtn);
    const secondTheme = document.documentElement.dataset.theme;
    expect(secondTheme).not.toBe(firstTheme);
    expect(localStorage.getItem('study-tracker-theme')).toBe(secondTheme);

    // #topbar-timer-pill visible and clicking opens Groups tab
    const pill = document.getElementById('topbar-timer-pill')!;
    expect(pill).toBeVisible();
    expect(pill.textContent).toMatch(/\d{2}:\d{2}:\d{2}/);
    fireEvent.click(pill);
    expect(screen.getByRole('tab', { name: 'Groups' })).toHaveAttribute('aria-selected', 'true');
    expect(document.getElementById('view-groups')).toBeInTheDocument();
  });
});
