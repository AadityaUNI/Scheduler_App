import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/app/App';
import * as Logic from '../src/shared/logic';
import * as StudyTimer from '../src/shared/study-timer';
import type {
  GroupBoard,
  GroupWeeklyBoard,
  PublicStudyState,
  StudyWeeklyBoardResult,
  WindowApi,
} from '../src/shared/types';

function makeStudyState(overrides: Partial<PublicStudyState> = {}): PublicStudyState {
  const nowMs = Date.now();
  return {
    version: 1,
    profile: { userId: 'u-self', displayName: 'Aaditya' },
    timer: StudyTimer.emptyTimer(nowMs),
    activeGroupId: 'g1',
    groups: [
      { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP', member_count: 2, studying_count: 1 },
      { id: 'g2', name: 'USACO Gold', invite_code: 'XYZ-789', member_count: 2, studying_count: 0 },
    ],
    dailyHistory: {},
    supabaseConfigured: true,
    lastSyncedAt: null,
    pendingSync: false,
    syncStatus: 'idle',
    syncError: null,
    ...overrides,
  };
}

describe('Groups tab Weekly view UI', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('defaults to Today (#study-board-list) and switches to Weekly with Mon-Sun columns, 0m zero states, and week navigation', async () => {
    const nowMs = Date.now();
    const curStudyDay = StudyTimer.studyDayKey(nowMs);
    const curWeekStart = Logic.weekStart(curStudyDay);
    const curWeekEnd = Logic.addDays(curWeekStart, 6);
    const prevWeekStart = Logic.addDays(curWeekStart, -7);
    const prevWeekEnd = Logic.addDays(prevWeekStart, 6);

    // Give self 1h (3600s) completed today + history on an earlier day if today isn't Monday,
    // or use Monday/Tuesday offsets cleanly within curWeekStart.
    const selfTimer = {
      ...StudyTimer.emptyTimer(nowMs),
      day: curStudyDay,
      dailySeconds: 3600,
    };
    const otherDayInCurWeek = curStudyDay === curWeekStart ? Logic.addDays(curWeekStart, 1) : curWeekStart;

    const studyState = makeStudyState({
      timer: selfTimer,
      dailyHistory: {
        [curStudyDay]: 3600,
        ...(otherDayInCurWeek !== curStudyDay ? { [otherDayInCurWeek]: 1800 } : {}),
      },
    });

    const todayBoards: Record<string, GroupBoard> = {
      g1: {
        group: { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' },
        members: [
          {
            user_id: 'u-self',
            display_name: 'Aaditya',
            study_day: curStudyDay,
            accumulated_seconds: 3600,
            status: 'idle',
            started_at: null,
            subject: '',
          },
          {
            user_id: 'u-maya',
            display_name: 'Maya',
            study_day: curStudyDay,
            accumulated_seconds: 5400,
            status: 'idle',
            started_at: null,
            subject: '',
          },
        ],
      },
    };

    const curWeekBoard: GroupWeeklyBoard = {
      group: { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' },
      week_start: curWeekStart,
      week_end: curWeekEnd,
      members: todayBoards.g1.members,
      logs: [
        { user_id: 'u-maya', study_day: curWeekStart, accumulated_seconds: 7200 },
        { user_id: 'u-maya', study_day: curStudyDay, accumulated_seconds: 5400 },
      ],
    };

    const prevWeekBoard: GroupWeeklyBoard = {
      group: { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' },
      week_start: prevWeekStart,
      week_end: prevWeekEnd,
      members: todayBoards.g1.members,
      logs: [
        { user_id: 'u-self', study_day: prevWeekStart, accumulated_seconds: 10800 }, // 3h
        { user_id: 'u-maya', study_day: Logic.addDays(prevWeekStart, 2), accumulated_seconds: 3600 }, // 1h
      ],
    };

    const studyGetWeeklyBoard = vi.fn(
      async ({ groupId, weekStart }: { groupId?: string | null; weekStart: string }): Promise<StudyWeeklyBoardResult> => ({
        ok: true,
        board: weekStart === prevWeekStart ? prevWeekBoard : { ...curWeekBoard, group: { id: groupId || 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' } },
        state: studyState,
      })
    );

    const api: WindowApi = {
      platform: 'win32',
      loadData: vi.fn(async () => ({ data: Logic.emptyData(), notice: null, path: 'C:\\data.json' })),
      saveData: vi.fn(async () => ({ ok: true as const })),
      onDataChanged: vi.fn(() => () => {}),
      studyLoad: vi.fn(async () => studyState),
      studySaveTimer: vi.fn(async (timer) => ({ ok: true, state: { ...studyState, timer } })),
      studyGetBoard: vi.fn(async () => ({ ok: true, board: todayBoards.g1, state: studyState })),
      studyGetWeeklyBoard,
      onStudyChanged: vi.fn(() => () => {}),
    };
    window.api = api;

    render(<App />);
    await waitFor(() => expect(api.studyLoad).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));

    // Mode toggle defaults to Today and #study-board-list is intact
    const modeTabs = screen.getByRole('tablist', { name: 'Board view' });
    const todayTab = within(modeTabs).getByRole('tab', { name: 'Today' });
    const weeklyTab = within(modeTabs).getByRole('tab', { name: 'Weekly' });
    expect(todayTab).toHaveAttribute('aria-selected', 'true');
    expect(weeklyTab).toHaveAttribute('aria-selected', 'false');
    await waitFor(() => expect(document.getElementById('study-board-list')).toBeInTheDocument());

    // Switch to Weekly mode
    fireEvent.click(weeklyTab);
    expect(weeklyTab).toHaveAttribute('aria-selected', 'true');
    await waitFor(() =>
      expect(studyGetWeeklyBoard).toHaveBeenCalledWith({ groupId: 'g1', weekStart: curWeekStart })
    );

    const table = await screen.findByRole('table', { name: 'Weekly group study hours' });
    // Header has Member, Mon..Sun, Total
    const headers = within(table).getAllByRole('columnheader');
    expect(headers[0]).toHaveTextContent('Member');
    expect(headers.slice(1, 8).map((h) => h.textContent?.slice(0, 3))).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ]);
    expect(headers[8]).toHaveTextContent('Total');

    // Member rows + zero state ('0m') + team total row
    const rows = within(table).getAllByRole('row');
    // 1 header + 2 member rows + 1 Team total footer row = 4 rows
    expect(rows).toHaveLength(4);
    // Past days with no time show '0m'; days later this week show an 'Upcoming' dash.
    expect(within(table).getAllByText(/^(0m|–)$/).length).toBeGreaterThanOrEqual(5);
    const futureDays = StudyTimer.weekDays(curWeekStart).filter((d) => d > curStudyDay).length;
    expect(within(table).queryAllByLabelText('Upcoming')).toHaveLength(futureDays * 3);
    expect(within(table).getByText('Maya')).toBeInTheDocument();
    expect(within(table).getByText('Aaditya')).toBeInTheDocument();
    expect(within(table).getByText('Team total')).toBeInTheDocument();

    // On current week, Next week and This week buttons are disabled
    const prevBtn = screen.getByRole('button', { name: 'Previous week' });
    const thisWeekBtn = screen.getByRole('button', { name: 'This week' });
    const nextBtn = screen.getByRole('button', { name: 'Next week' });
    expect(thisWeekBtn).toBeDisabled();
    expect(nextBtn).toBeDisabled();
    expect(prevBtn).toBeEnabled();

    // Navigate to previous week
    fireEvent.click(prevBtn);
    await waitFor(() =>
      expect(studyGetWeeklyBoard).toHaveBeenCalledWith({ groupId: 'g1', weekStart: prevWeekStart })
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Last week' })).toBeInTheDocument();
    expect(screen.getByText(/Team total 4h/)).toBeInTheDocument();
    expect(thisWeekBtn).toBeEnabled();
    expect(nextBtn).toBeEnabled();

    const prevTable = screen.getByRole('table', { name: 'Weekly group study hours' });
    const prevRows = within(prevTable).getAllByRole('row');
    expect(within(prevRows[1]).getByText('Aaditya')).toBeInTheDocument();
    expect(within(prevRows[1]).getAllByText('3h')).toHaveLength(2); // Mon cell + Total cell
    expect(within(prevRows[2]).getByText('Maya')).toBeInTheDocument();
    expect(within(prevRows[2]).getAllByText('1h')).toHaveLength(2); // Wed cell + Total cell
    expect(within(prevRows[3]).getByText('4h')).toBeInTheDocument(); // Grand total in Team total row

    // Clicking This week returns to the current week
    fireEvent.click(thisWeekBtn);
    await waitFor(() =>
      expect(studyGetWeeklyBoard).toHaveBeenLastCalledWith({ groupId: 'g1', weekStart: curWeekStart })
    );
    expect(screen.getByRole('heading', { level: 3, name: 'This week' })).toBeInTheDocument();
    expect(thisWeekBtn).toBeDisabled();
    expect(nextBtn).toBeDisabled();

    // Switching back to Today restores #study-board-list
    fireEvent.click(todayTab);
    expect(todayTab).toHaveAttribute('aria-selected', 'true');
    expect(document.getElementById('study-board-list')).toBeInTheDocument();
  });

  it('switches groups and refreshes cleanly in Weekly mode without flashing stale group/week data', async () => {
    const nowMs = Date.now();
    const curStudyDay = StudyTimer.studyDayKey(nowMs);
    const curWeekStart = Logic.weekStart(curStudyDay);
    const curWeekEnd = Logic.addDays(curWeekStart, 6);
    const studyState = makeStudyState({
      timer: { ...StudyTimer.emptyTimer(nowMs), day: curStudyDay, dailySeconds: 3600 },
      dailyHistory: { [curStudyDay]: 3600 },
    });

    let resolveG1!: (res: StudyWeeklyBoardResult) => void;
    let resolveG2!: (res: StudyWeeklyBoardResult) => void;
    const g1Board: GroupWeeklyBoard = {
      group: { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' },
      week_start: curWeekStart,
      week_end: curWeekEnd,
      members: [
        {
          user_id: 'u-self',
          display_name: 'Aaditya',
          study_day: curStudyDay,
          accumulated_seconds: 3600,
          status: 'idle',
          started_at: null,
          subject: '',
        },
      ],
      logs: [{ user_id: 'u-self', study_day: curStudyDay, accumulated_seconds: 3600 }],
    };
    const g2Board: GroupWeeklyBoard = {
      group: { id: 'g2', name: 'USACO Gold', invite_code: 'XYZ-789' },
      week_start: curWeekStart,
      week_end: curWeekEnd,
      members: [
        {
          user_id: 'u-ben',
          display_name: 'Ben',
          study_day: curStudyDay,
          accumulated_seconds: 7200,
          status: 'idle',
          started_at: null,
          subject: '',
        },
      ],
      logs: [{ user_id: 'u-ben', study_day: curStudyDay, accumulated_seconds: 7200 }],
    };

    let callNum = 0;
    const studyGetWeeklyBoard = vi.fn(({ groupId }: { groupId?: string | null; weekStart: string }) => {
      callNum += 1;
      if (callNum === 1) {
        return Promise.resolve<StudyWeeklyBoardResult>({ ok: true, board: g1Board, state: studyState });
      }
      if (groupId === 'g1') {
        return new Promise<StudyWeeklyBoardResult>((resolve) => {
          resolveG1 = resolve;
        });
      }
      return new Promise<StudyWeeklyBoardResult>((resolve) => {
        resolveG2 = resolve;
      });
    });

    const api: WindowApi = {
      platform: 'win32',
      loadData: vi.fn(async () => ({ data: Logic.emptyData(), notice: null, path: null })),
      saveData: vi.fn(async () => ({ ok: true as const })),
      onDataChanged: vi.fn(() => () => {}),
      studyLoad: vi.fn(async () => studyState),
      studySaveTimer: vi.fn(async (timer) => ({ ok: true, state: { ...studyState, timer } })),
      studyGetBoard: vi.fn(async () => ({
        ok: true,
        board: { group: g1Board.group, members: g1Board.members },
        state: studyState,
      })),
      studyGetWeeklyBoard,
      onStudyChanged: vi.fn(() => () => {}),
    };
    window.api = api;

    render(<App />);
    await waitFor(() => expect(api.studyLoad).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Weekly' }));

    await screen.findByRole('table', { name: 'Weekly group study hours' });
    expect(screen.getByText(/Team total 1h/)).toBeInTheDocument();

    // Trigger refresh on g1 (pending), then immediately switch to g2 before g1 refresh resolves
    fireEvent.click(screen.getByRole('button', { name: 'Refresh weekly breakdown' }));
    fireEvent.click(screen.getByRole('button', { name: 'USACO Gold' }));

    // While g2 is loading, g1's stale weekly table must NOT flash under USACO Gold
    expect(screen.queryByRole('table', { name: 'Weekly group study hours' })).toBeNull();
    expect(screen.getByText('Loading weekly breakdown…')).toBeInTheDocument();

    // Stale g1 response resolves first -> must be discarded because active group is now g2
    resolveG1({
      ok: true,
      board: g1Board,
      state: { ...studyState, activeGroupId: 'g1' },
    });
    await waitFor(() =>
      expect(screen.queryByRole('table', { name: 'Weekly group study hours' })).toBeNull()
    );

    // g2 response resolves -> renders Ben and 2h team total
    resolveG2({
      ok: true,
      board: g2Board,
      state: { ...studyState, activeGroupId: 'g2' },
    });

    const g2Table = await screen.findByRole('table', { name: 'Weekly group study hours' });
    expect(within(g2Table).getByText('Ben')).toBeInTheDocument();
    expect(within(g2Table).queryByText('Aaditya')).toBeNull();
    expect(screen.getByText(/Team total 2h/)).toBeInTheDocument();
  });

  it('shows error state with Retry button when weekly board fetch fails and recovers on Retry', async () => {
    const nowMs = Date.now();
    const curStudyDay = StudyTimer.studyDayKey(nowMs);
    const curWeekStart = Logic.weekStart(curStudyDay);
    const studyState = makeStudyState({
      timer: { ...StudyTimer.emptyTimer(nowMs), day: curStudyDay, dailySeconds: 3600 },
      dailyHistory: { [curStudyDay]: 3600 },
    });

    const studyGetWeeklyBoard = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        offline: true,
        error: 'Could not reach Supabase.',
        state: { ...studyState, syncStatus: 'offline', syncError: 'Offline' },
      })
      .mockResolvedValueOnce({
        ok: true,
        board: {
          group: { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' },
          week_start: curWeekStart,
          week_end: Logic.addDays(curWeekStart, 6),
          members: [
            {
              user_id: 'u-self',
              display_name: 'Aaditya',
              study_day: curStudyDay,
              accumulated_seconds: 1800,
              status: 'idle',
              started_at: null,
              subject: '',
            },
          ],
          logs: [],
        },
        state: { ...studyState, syncStatus: 'synced', syncError: null },
      });

    const api: WindowApi = {
      platform: 'win32',
      loadData: vi.fn(async () => ({ data: Logic.emptyData(), notice: null, path: null })),
      saveData: vi.fn(async () => ({ ok: true as const })),
      onDataChanged: vi.fn(() => () => {}),
      studyLoad: vi.fn(async () => studyState),
      studySaveTimer: vi.fn(async (timer) => ({ ok: true, state: { ...studyState, timer } })),
      studyGetBoard: vi.fn(async () => ({
        ok: true,
        board: { group: { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' }, members: [] },
        state: studyState,
      })),
      studyGetWeeklyBoard,
      onStudyChanged: vi.fn(() => () => {}),
    };
    window.api = api;

    render(<App />);
    await waitFor(() => expect(api.studyLoad).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Weekly' }));

    const retryBtn = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getAllByText('Could not reach Supabase.').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(retryBtn);

    const table = await screen.findByRole('table', { name: 'Weekly group study hours' });
    expect(within(table).getByText('Aaditya')).toBeInTheDocument();
  });

  it('allows typing spaces in the Groups study subject input and trims cleanly on blur', async () => {
    const studyState = makeStudyState();
    const studySaveTimer = vi.fn(async (timer) => ({ ok: true, state: { ...studyState, timer } }));
    const api: WindowApi = {
      platform: 'win32',
      loadData: vi.fn(async () => ({ data: Logic.emptyData(), notice: null, path: null })),
      saveData: vi.fn(async () => ({ ok: true as const })),
      onDataChanged: vi.fn(() => () => {}),
      studyLoad: vi.fn(async () => studyState),
      studySaveTimer,
      studyGetBoard: vi.fn(async () => ({
        ok: true,
        board: { group: { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' }, members: [] },
        state: studyState,
      })),
      onStudyChanged: vi.fn(() => () => {}),
    };
    window.api = api;

    render(<App />);
    await waitFor(() => expect(api.studyLoad).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('tab', { name: 'Groups' }));
    const input = document.getElementById('study-subject-input') as HTMLInputElement;
    expect(input).toBeInTheDocument();

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Linear ' } });
    expect(input.value).toBe('Linear ');

    fireEvent.change(input, { target: { value: 'Linear Algebra  ' } });
    expect(input.value).toBe('Linear Algebra  ');

    fireEvent.blur(input);
    expect(input.value).toBe('Linear Algebra');
    await waitFor(() =>
      expect(studySaveTimer).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Linear Algebra' }))
    );
  });
});
