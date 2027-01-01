import { describe, expect, it } from 'vitest';
import * as L from '../src/shared/logic';
import * as T from '../src/shared/study-timer';
import * as F from '../src/shared/focus-lock';
import type { StudyStore } from '../src/shared/types';

describe('data-preservation: v1-v6 data.json upgrades', () => {
  it('upgrades a v1 data.json (goals + entries only) to v6 intact', () => {
    const v1 = {
      version: 1,
      goals: [
        { id: 'g1', name: 'Quant Prep', createdAt: '2026-01-10T00:00:00.000Z', archived: false },
        { id: 'g2', name: 'Archived Goal', createdAt: '2025-11-01T00:00:00.000Z', archived: true },
      ],
      entries: [
        {
          id: 'e1',
          goalId: 'g1',
          date: '2026-01-12',
          hours: 2.5,
          description: 'Green Book ch 1',
          createdAt: '2026-01-12T10:00:00.000Z',
        },
      ],
    };

    const res = L.validateData(v1);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.version).toBe(6);
    expect(res.data.goals).toEqual([
      {
        id: 'g1',
        name: 'Quant Prep',
        createdAt: '2026-01-10T00:00:00.000Z',
        archived: false,
        subgoals: [],
        linkedTracks: [],
      },
      {
        id: 'g2',
        name: 'Archived Goal',
        createdAt: '2025-11-01T00:00:00.000Z',
        archived: true,
        subgoals: [],
        linkedTracks: [],
      },
    ]);
    expect(res.data.entries).toEqual([
      {
        id: 'e1',
        goalId: 'g1',
        subgoalId: null,
        date: '2026-01-12',
        hours: 2.5,
        description: 'Green Book ch 1',
        windowId: null,
        createdAt: '2026-01-12T10:00:00.000Z',
      },
    ]);
    expect(res.data.problems).toEqual([]);
    expect(res.data.limits).toEqual(L.defaultLimits());
    expect(res.data.schedules).toEqual([]);
    expect(res.data.tasks).toEqual([]);
  });

  it('upgrades a v2 data.json (adds problems + partial limits) to v6 intact', () => {
    const v2 = {
      version: 2,
      goals: [{ id: 'g1', name: 'DSA', createdAt: '2026-02-01', archived: false }],
      entries: [],
      problems: [
        {
          id: 'p1',
          trackId: 'leetcode',
          levelId: 'medium',
          name: '146. LRU Cache',
          minutes: 28,
          date: '2026-02-02',
          createdAt: '2026-02-02T12:00:00Z',
        },
        {
          id: 'p2',
          trackId: 'usaco',
          levelId: 'silver',
          name: 'Milk Pails',
          minutes: 55,
          date: '2026-02-03',
          url: 'https://usaco.org/index.php?page=viewproblem2&cpid=620',
          createdAt: '2026-02-03T12:00:00Z',
        },
      ],
      limits: {
        leetcode: { medium: 30 },
        usaco: { silver: 75 },
      },
    };

    const res = L.validateData(v2);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.version).toBe(6);
    expect(res.data.problems).toEqual([
      { ...v2.problems[0], url: '' },
      v2.problems[1],
    ]);
    expect(res.data.limits).toEqual({
      leetcode: { easy: 15, medium: 30, hard: 45 },
      usaco: { bronze: 45, silver: 75, gold: 90, platinum: 120 },
    });
    expect(res.data.schedules).toEqual([]);
    expect(res.data.tasks).toEqual([]);
  });

  it('upgrades a v3 data.json (adds subgoals, linkedTracks, subgoalId) and drops stale references', () => {
    const v3 = {
      version: 3,
      goals: [
        {
          id: 'g1',
          name: 'HFT',
          createdAt: '2026-03-01',
          archived: false,
          subgoals: [
            { id: 'sg1', name: 'Probability' },
            { id: 'sg2', name: 'Mental Maths' },
          ],
          linkedTracks: ['usaco', 'leetcode', 'unknown-track', 'leetcode'],
        },
      ],
      entries: [
        {
          id: 'e1',
          goalId: 'g1',
          subgoalId: 'sg1',
          date: '2026-03-02',
          hours: 1.5,
          description: '',
          createdAt: '2026-03-02T09:00:00Z',
        },
        {
          id: 'e2',
          goalId: 'g1',
          subgoalId: 'deleted-sg',
          date: '2026-03-03',
          hours: 1,
          description: 'Fallback check',
          createdAt: '2026-03-03T09:00:00Z',
        },
      ],
      problems: [],
      limits: L.defaultLimits(),
    };

    const res = L.validateData(v3);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.version).toBe(6);
    expect(res.data.goals[0].subgoals).toEqual([
      { id: 'sg1', name: 'Probability' },
      { id: 'sg2', name: 'Mental Maths' },
    ]);
    // Normalized in TRACKS canonical order and deduplicated
    expect(res.data.goals[0].linkedTracks).toEqual(['leetcode', 'usaco']);
    expect(res.data.entries[0].subgoalId).toBe('sg1');
    expect(res.data.entries[1].subgoalId).toBeNull();
  });

  it('upgrades v4 and v5 data.json (schedules with breaks & OR options, windowId, tasks)', () => {
    const v4 = {
      version: 4,
      goals: [
        { id: 'g1', name: 'Algorithms', createdAt: '2026-04-01', archived: false, subgoals: [], linkedTracks: ['leetcode'] },
        { id: 'g2', name: 'Systems', createdAt: '2026-04-01', archived: false, subgoals: [], linkedTracks: [] },
      ],
      entries: [
        {
          id: 'e1',
          goalId: 'g1',
          subgoalId: null,
          date: '2026-04-06',
          hours: 2.5,
          description: 'Planned session, 9am–12pm',
          windowId: 'w1',
          createdAt: '2026-04-06T12:00:00Z',
        },
      ],
      problems: [],
      limits: L.defaultLimits(),
      schedules: [
        {
          id: 's1',
          goalId: 'g1',
          weeklyHours: null,
          windows: [
            {
              id: 'w1',
              weekday: 0,
              start: '09:00',
              end: '12:00',
              breaks: [
                { start: '11:00', minutes: 15 },
                { start: '10:00', minutes: 15 },
              ],
              options: ['g2', 'g1', 'deleted-goal', 'g2'],
            },
          ],
        },
        {
          id: 's-orphan',
          goalId: 'deleted-goal',
          weeklyHours: 5,
          windows: [{ id: 'w-orphan', weekday: 2, start: '14:00', end: '16:00' }],
        },
      ],
    };

    const r4 = L.validateData(v4);
    expect(r4.ok).toBe(true);
    if (!r4.ok) return;

    expect(r4.data.version).toBe(6);
    expect(r4.data.entries[0].windowId).toBe('w1');
    expect(r4.data.schedules).toHaveLength(1);
    expect(r4.data.schedules[0].windows[0].breaks).toEqual([
      { start: '10:00', minutes: 15 },
      { start: '11:00', minutes: 15 },
    ]);
    expect(r4.data.schedules[0].windows[0].options).toEqual(['g2']);
    expect(r4.data.tasks).toEqual([]);

    const v5 = {
      ...r4.data,
      version: 5,
      tasks: [
        {
          id: 't1',
          text: '  Finish   DP sheet  ',
          goalId: 'g1',
          week: '2026-04-08', // Wednesday -> snaps to Monday 2026-04-06
          done: true,
          doneAt: '2026-04-09T10:00:00Z',
          createdAt: '2026-04-06T08:00:00Z',
        },
        {
          id: 't2',
          text: 'Read paper',
          goalId: 'deleted-goal',
          week: '2026-04-06',
          done: false,
          doneAt: 'stale-done-at',
          createdAt: '2026-04-06T09:00:00Z',
        },
      ],
    };

    const r5 = L.validateData(v5);
    expect(r5.ok).toBe(true);
    if (!r5.ok) return;

    expect(r5.data.version).toBe(6);
    expect(r5.data.tasks).toEqual([
      {
        id: 't1',
        text: 'Finish DP sheet',
        goalId: 'g1',
        week: '2026-04-06',
        done: true,
        doneAt: '2026-04-09T10:00:00Z',
        createdAt: '2026-04-06T08:00:00Z',
      },
      {
        id: 't2',
        text: 'Read paper',
        goalId: null,
        week: '2026-04-06',
        done: false,
        doneAt: '',
        createdAt: '2026-04-06T09:00:00Z',
      },
    ]);
  });

  it('preserves a full v6 fixture across round-trip validation without data loss', () => {
    const v6 = {
      version: 6,
      goals: [
        {
          id: 'g1',
          name: 'USACO Gold',
          createdAt: '2026-05-01T00:00:00Z',
          archived: false,
          subgoals: [{ id: 'sg1', name: 'Graphs' }],
          linkedTracks: ['usaco'],
        },
        {
          id: 'g2',
          name: 'LeetCode',
          createdAt: '2026-05-01T00:00:00Z',
          archived: false,
          subgoals: [],
          linkedTracks: ['leetcode'],
        },
      ],
      entries: [
        {
          id: 'e1',
          goalId: 'g1',
          subgoalId: 'sg1',
          date: '2026-05-04',
          hours: 2,
          description: 'Dijkstra practice',
          windowId: 'w1',
          createdAt: '2026-05-04T15:00:00Z',
        },
      ],
      problems: [
        {
          id: 'p1',
          trackId: 'usaco',
          levelId: 'gold',
          name: 'Flight Routes',
          minutes: 75,
          date: '2026-05-04',
          url: 'https://usaco.org/index.php?page=viewproblem2&cpid=1350',
          createdAt: '2026-05-04T16:00:00Z',
        },
      ],
      limits: {
        leetcode: { easy: 10, medium: 20, hard: 40 },
        usaco: { bronze: 40, silver: 55, gold: 85, platinum: 110 },
      },
      schedules: [
        {
          id: 's1',
          goalId: 'g1',
          weeklyHours: 12,
          windows: [
            {
              id: 'w1',
              weekday: 0,
              start: '14:00',
              end: '16:30',
              breaks: [{ start: '15:00', minutes: 10 }],
              options: ['g2'],
            },
          ],
        },
      ],
      tasks: [
        {
          id: 't1',
          text: 'Review shortest paths',
          goalId: 'g1',
          week: '2026-05-04',
          done: false,
          doneAt: '',
          createdAt: '2026-05-04T08:00:00Z',
        },
      ],
    };

    const first = L.validateData(v6);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data).toEqual(v6);

    const second = L.validateData(JSON.parse(JSON.stringify(first.data)));
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.data).toEqual(v6);
  });
});

describe('data-preservation: normalizeStudyStore, emptyStudyStore & corrupt recovery', () => {
  it('emptyStudyStore creates valid default structure with fresh userId and secret', () => {
    const nowMs = new Date(2027, 0, 1, 10, 0, 0).getTime();
    const empty = T.emptyStudyStore(nowMs);
    expect(empty.profile.userId.length).toBeGreaterThanOrEqual(16);
    expect(empty.profile.secret.length).toBeGreaterThanOrEqual(16);
    expect(empty.profile.displayName).toBe('Student');
    expect(empty.timer.day).toBe('2027-01-01');
    expect(empty.activeGroupId).toBeNull();
    expect(empty.groups).toEqual([]);
    expect(empty.pendingSync).toBe(false);
    expect(empty.lastSyncedAt).toBeNull();
  });

  it('normalizeStudyStore preserves userId, secret, displayName, groups, activeGroupId, and tolerates legacy supabaseOverride', () => {
    const nowMs = new Date(2027, 0, 1, 10, 0, 0).getTime();
    const legacyStore: StudyStore = {
      profile: {
        userId: '11111111-1111-4111-8111-111111111111',
        secret: '22222222-2222-4222-8222-222222222222',
        displayName: '  Aaditya   Singh ',
      },
      timer: {
        day: '2027-01-01',
        dailySeconds: 3600,
        status: 'break',
        sessionSeconds: 900,
        startedAt: null,
        sessionStartedAt: nowMs - 900_000,
        subject: 'Algorithms',
        sessions: [
          {
            id: 's1',
            startedAt: nowMs - 7_200_000,
            endedAt: nowMs - 3_600_000,
            seconds: 3600,
            subject: 'Math',
            loggedEntryId: 'e1',
          },
        ],
      },
      activeGroupId: 'grp-2',
      groups: [
        { id: 'grp-1', name: 'HFT Prep', invite_code: 'ABC-123', member_count: 3, studying_count: 1 },
        { id: 'grp-2', name: 'USACO', invite_code: 'XYZ-789', member_count: 5, studying_count: 2 },
        { id: 'grp-1', name: 'Duplicate Ignored', invite_code: 'DUP-000', member_count: 9, studying_count: 9 },
      ],
      pendingSync: true,
      lastSyncedAt: '2027-01-01T09:50:00.000Z',
      supabaseOverride: {
        url: 'https://legacy-override.supabase.co',
        anonKey: 'sb_publishable_legacy_key_value_123456',
      },
    };

    const { store, needsSave } = T.normalizeStudyStore(legacyStore, nowMs);
    expect(needsSave).toBe(false);
    expect(store.profile).toEqual({
      userId: '11111111-1111-4111-8111-111111111111',
      secret: '22222222-2222-4222-8222-222222222222',
      displayName: 'Aaditya Singh',
    });
    expect(store.activeGroupId).toBe('grp-2');
    expect(store.groups).toHaveLength(2);
    expect(store.groups[0].name).toBe('HFT Prep');
    expect(store.pendingSync).toBe(true);
    expect(store.lastSyncedAt).toBe('2027-01-01T09:50:00.000Z');
    expect(store.supabaseOverride).toEqual(legacyStore.supabaseOverride);
    expect(store.timer.dailySeconds).toBe(3600);
    expect(store.timer.status).toBe('break');
    expect(store.timer.sessionSeconds).toBe(900);
    expect(store.timer.sessions[0].loggedEntryId).toBe('e1');
    expect(store.dailyHistory).toEqual({ '2027-01-01': 4500 });
  });

  it('normalizeStudyStore preserves needsSave === false for legacy stores without dailyHistory and records offline multi-day rollover', () => {
    const day1 = new Date(2027, 0, 1, 20, 0, 0).getTime();
    const day3 = new Date(2027, 0, 3, 11, 0, 0).getTime();

    // 1. Legacy study-groups.json with no dailyHistory on same study day: needsSave === false, rolledOver === false
    const legacySameDay = {
      profile: {
        userId: '11111111-1111-4111-8111-111111111111',
        secret: '22222222-2222-4222-8222-222222222222',
        displayName: 'Aaditya',
      },
      timer: {
        day: '2027-01-01',
        dailySeconds: 2400,
        status: 'idle',
        sessionSeconds: 0,
        startedAt: null,
        sessionStartedAt: null,
        subject: '',
        sessions: [],
      },
      activeGroupId: null,
      groups: [],
      pendingSync: false,
      lastSyncedAt: null,
    };

    const sameDayRes = T.normalizeStudyStore(legacySameDay, day1);
    expect(sameDayRes.needsSave).toBe(false);
    expect(sameDayRes.rolledOver).toBe(false);
    expect(sameDayRes.store.dailyHistory).toEqual({ '2027-01-01': 2400 });

    // 2. Offline multi-day rollover: app closed on 2027-01-01 (idle with 5400s), reopened on 2027-01-03
    const legacyOldDay = {
      ...legacySameDay,
      timer: {
        day: '2027-01-01',
        dailySeconds: 5400,
        status: 'break',
        sessionSeconds: 600,
        startedAt: null,
        sessionStartedAt: day1 - 600_000,
        subject: 'Algorithms',
        sessions: [],
      },
    };

    const rolledRes = T.normalizeStudyStore(legacyOldDay, day3);
    expect(rolledRes.needsSave).toBe(false);
    expect(rolledRes.rolledOver).toBe(true);
    expect(rolledRes.store.dailyHistory).toEqual({ '2027-01-01': 6000 });
    expect(rolledRes.store.timer.day).toBe('2027-01-03');
    expect(rolledRes.store.timer.dailySeconds).toBe(0);
    expect(rolledRes.store.timer.status).toBe('idle');

    // 3. Offline overnight rollover with active timer started at 05:30 AM on 2027-01-02 (study_day 2027-01-01)
    // and reopened at 06:15 AM on 2027-01-02 (study_day 2027-01-02)
    const start0530 = new Date(2027, 0, 2, 5, 30, 0).getTime();
    const open0615 = new Date(2027, 0, 2, 6, 15, 0).getTime();
    const overnightActive = {
      ...legacySameDay,
      dailyHistory: { '2026-12-31': 3600 },
      timer: {
        day: '2027-01-01',
        dailySeconds: 1800,
        status: 'studying',
        sessionSeconds: 0,
        startedAt: start0530,
        sessionStartedAt: start0530,
        subject: 'USACO',
        sessions: [],
      },
    };

    const overnightRes = T.normalizeStudyStore(overnightActive, open0615);
    expect(overnightRes.needsSave).toBe(false);
    expect(overnightRes.rolledOver).toBe(true);
    // 1800 + 1800s (05:30->06:00) = 3600s for 2027-01-01, while 2026-12-31 is preserved
    expect(overnightRes.store.dailyHistory).toEqual({
      '2026-12-31': 3600,
      '2027-01-01': 3600,
    });
    expect(overnightRes.store.timer.day).toBe('2027-01-02');
    expect(overnightRes.store.timer.status).toBe('studying');
    expect(T.todayTotalSeconds(overnightRes.store.timer, open0615)).toBe(900);
  });

  it('normalizeStudyStore recovers safely from corrupt/partial study-groups.json payloads', () => {
    const nowMs = new Date(2027, 0, 1, 10, 0, 0).getTime();

    for (const bad of [null, undefined, 'corrupt', 42, []]) {
      const { store, needsSave } = T.normalizeStudyStore(bad, nowMs);
      expect(needsSave).toBe(true);
      expect(store.profile.userId.length).toBeGreaterThanOrEqual(16);
      expect(store.profile.secret.length).toBeGreaterThanOrEqual(16);
      expect(store.profile.displayName).toBe('Student');
      expect(store.groups).toEqual([]);
      expect(store.activeGroupId).toBeNull();
    }

    // Partial profile (short secret / missing userId), invalid activeGroupId, corrupt group entries
    const partial = T.normalizeStudyStore(
      {
        profile: { userId: '', secret: 'short', displayName: '   ' },
        activeGroupId: 'nonexistent-group',
        groups: [null, { id: '' }, { id: 'g1', name: '  ', invite_code: 123, member_count: 'bad' }],
        pendingSync: true,
        lastSyncedAt: 999,
        timer: 'broken',
      },
      nowMs
    );
    expect(partial.needsSave).toBe(true);
    expect(partial.store.profile.userId.length).toBeGreaterThanOrEqual(16);
    expect(partial.store.profile.secret.length).toBeGreaterThanOrEqual(16);
    expect(partial.store.profile.displayName).toBe('Student');
    expect(partial.store.activeGroupId).toBe('g1');
    expect(partial.store.groups).toEqual([
      { id: 'g1', name: 'Study Group', invite_code: '', member_count: 1, studying_count: 0 },
    ]);
    expect(partial.store.pendingSync).toBe(true);
    expect(partial.store.lastSyncedAt).toBeNull();
    expect(partial.store.timer.status).toBe('idle');

    // pendingSync is forced false when groups is empty
    const noGroups = T.normalizeStudyStore(
      {
        profile: { userId: 'u1', secret: 'secret-1234567890-abcdef', displayName: 'Sam' },
        groups: [],
        pendingSync: true,
      },
      nowMs
    );
    expect(noGroups.needsSave).toBe(false);
    expect(noGroups.store.pendingSync).toBe(false);
    expect(noGroups.store.activeGroupId).toBeNull();
  });

  it('recovers from corrupt, partial, or malformed data.json, timer, limits, and lock payloads without throwing', () => {
    const corruptInputs: unknown[] = [
      null,
      undefined,
      '',
      'not-json',
      42,
      true,
      [],
      {},
      { goals: 'not-an-array', entries: [] },
      { goals: [], entries: 'not-an-array' },
      { goals: [null], entries: [] },
      { goals: [{ id: 'g1', name: 'A', subgoals: [null] }], entries: [] },
      { goals: [{ id: 'g1', name: 'A' }], entries: [{ id: 'e1', goalId: 'g1', date: '2026-02-29', hours: 1, description: 'x' }] },
      { goals: [], entries: [], problems: [{ id: 'p1', trackId: 'leetcode', levelId: 'easy', name: 'X', minutes: NaN, date: '2026-10-14' }] },
      { goals: [], entries: [], schedules: 'bad' },
      { goals: [{ id: 'g1', name: 'A' }], entries: [], schedules: [{ id: 's1', goalId: 'g1', weeklyHours: 1, windows: 'bad' }] },
      { goals: [], entries: [], tasks: [null] },
    ];

    for (const input of corruptInputs) {
      const res = L.validateData(input);
      expect(res.ok).toBe(false);
    }

    // Partial / malformed limits fall back safely
    expect(L.normalizeLimits(null)).toEqual(L.defaultLimits());
    expect(L.normalizeLimits({ leetcode: { easy: NaN, medium: Infinity, hard: '20' } })).toEqual(L.defaultLimits());

    // Corrupt / partial timers recover cleanly via normalizeTimer without throwing
    const now = new Date(2027, 0, 5, 12, 0, 0).getTime();
    for (const badTimer of [null, undefined, 'corrupt', 123, [], {}, { status: 'bogus', dailySeconds: -100, sessions: 'bad' }]) {
      const recovered = T.normalizeTimer(badTimer, now);
      expect(recovered.day).toBe('2027-01-05');
      expect(recovered.dailySeconds).toBe(0);
      expect(recovered.status).toBe('idle');
      expect(recovered.sessions).toEqual([]);
    }

    // Corrupt / partial Focus Lock payloads recover safely without throwing
    for (const badLock of [null, undefined, 'corrupt', {}, { until: 'never', apps: ['discord'] }, { until: now + 60000, apps: 'discord' }]) {
      expect(F.activeLock(badLock, now)).toBeNull();
    }
    expect(F.normalizeApps([null, undefined, '', 'bad|name', 'explorer.exe', 'discord'])).toEqual(['discord.exe']);
  });
});
