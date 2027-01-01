import { describe, expect, it } from 'vitest';
import * as L from '../src/shared/logic';
import * as Catalog from '../src/shared/catalog';
import bundledCatalog from '../src/data/catalog.json';
import type { Entry, LeetCodeCatalogItem, Problem, Schedule, StudyData, UsacoCatalogItem } from '../src/shared/types';

function fakeDate({ local: [y, m, d], utc }: { local: [number, number, number]; utc: string }) {
  return {
    getFullYear: () => y,
    getMonth: () => m - 1,
    getDate: () => d,
    toISOString: () => utc,
  };
}

let seq = 0;
function entry(date: string, hours: number, extra: Partial<Entry> = {}): Entry {
  seq += 1;
  return {
    id: `e_${date}_${hours}_${seq}`,
    goalId: 'g1',
    subgoalId: null,
    date,
    hours,
    description: 'x',
    windowId: null,
    createdAt: '',
    ...extra,
  };
}

function problem(
  trackId: 'leetcode' | 'usaco',
  levelId: Problem['levelId'],
  minutes: number,
  date = '2026-10-14',
  extra: Partial<Problem> = {}
): Problem {
  seq += 1;
  return {
    id: `p_${seq}`,
    trackId,
    levelId,
    name: 'Two Sum',
    minutes,
    date,
    url: '',
    createdAt: '',
    ...extra,
  };
}

describe('logic: dates', () => {
  it('todayLocal uses the local date, not the UTC date', () => {
    const now = fakeDate({ local: [2026, 10, 14], utc: '2026-10-13T21:30:00.000Z' });
    expect(now.toISOString().slice(0, 10)).toBe('2026-10-13');
    expect(L.todayLocal(now)).toBe('2026-10-14');
  });

  it('todayLocal with a real Date in the Adelaide time zone', () => {
    const prevTZ = process.env.TZ;
    process.env.TZ = 'Australia/Adelaide';
    try {
      const early = new Date(Date.UTC(2026, 9, 14, 14, 0));
      const late = new Date(Date.UTC(2026, 9, 14, 13, 0));
      if (early.getHours() !== 0 || early.getMinutes() !== 30) {
        return; // runtime does not honour TZ changes
      }
      expect(L.todayLocal(early)).toBe('2026-10-15');
      expect(early.toISOString().slice(0, 10)).toBe('2026-10-14');
      expect(L.todayLocal(late)).toBe('2026-10-14');
    } finally {
      if (prevTZ === undefined) delete process.env.TZ;
      else process.env.TZ = prevTZ;
    }
  });

  it('parseISODate builds a local date and throws on malformed strings', () => {
    const d = L.parseISODate('2026-10-14');
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(9);
    expect(d.getDate()).toBe(14);
    expect(d.getHours()).toBe(0);
    expect(() => L.parseISODate('14/10/2026')).toThrow();
    expect(() => L.parseISODate('')).toThrow();
    expect(() => L.parseISODate('2026-10-14T00:00:00Z')).toThrow();
  });

  it('isValidISODate checks calendar validity and rejects malformed values', () => {
    expect(L.isValidISODate('2026-10-14')).toBe(true);
    expect(L.isValidISODate('2028-02-29')).toBe(true);
    expect(L.isValidISODate('2026-02-29')).toBe(false);
    expect(L.isValidISODate('2026-04-31')).toBe(false);
    expect(L.isValidISODate('2026-00-10')).toBe(false);
    expect(L.isValidISODate('2026-13-01')).toBe(false);
    expect(L.isValidISODate('2026-10-00')).toBe(false);
    expect(L.isValidISODate('2026-1-1')).toBe(false);
    expect(L.isValidISODate('')).toBe(false);
    expect(L.isValidISODate(undefined)).toBe(false);
    expect(L.isValidISODate(null)).toBe(false);
    expect(L.isValidISODate(20261014)).toBe(false);
  });

  it('formatDateLong and addDays', () => {
    expect(L.formatDateLong('2026-10-14')).toBe('Wed 14 Oct 2026');
    expect(L.addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(L.addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(L.addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(L.addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(L.addDays('2026-10-03', 1)).toBe('2026-10-04');
    expect(L.addDays('2026-10-04', 1)).toBe('2026-10-05');
  });
});

describe('logic: sorting, totals, and streaks', () => {
  it('sortEntries: date descending, then createdAt descending', () => {
    const entries = [
      entry('2026-10-12', 1, { id: 'a', createdAt: '2026-10-12T01:00:00.000Z' }),
      entry('2026-10-14', 1, { id: 'b', createdAt: '2026-10-14T01:00:00.000Z' }),
      entry('2026-10-14', 1, { id: 'c', createdAt: '2026-10-14T05:00:00.000Z' }),
      entry('2026-09-30', 1, { id: 'd', createdAt: '2026-10-14T09:00:00.000Z' }),
    ];
    expect(L.sortEntries(entries).map((e) => e.id)).toEqual(['c', 'b', 'a', 'd']);
    expect(entries[0].id).toBe('a');
  });

  it('goalTotals sums hours and counts sessions', () => {
    const entries = [
      entry('2026-10-14', 0.25),
      entry('2026-10-13', 0.5),
      entry('2026-10-12', 1.25),
      entry('2026-10-12', 3, { goalId: 'g2' }),
    ];
    expect(L.goalTotals(entries, 'g1')).toEqual({ hours: 2, sessions: 3 });
    expect(L.goalTotals(entries, 'g2')).toEqual({ hours: 3, sessions: 1 });
    expect(L.goalTotals(entries, 'nope')).toEqual({ hours: 0, sessions: 0 });
  });

  it('floating point sums display cleanly', () => {
    const entries = [entry('2026-10-14', 0.1), entry('2026-10-14', 0.2)];
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(L.sumHours(entries)).toBe(0.3);
    expect(L.formatHours(0.1 + 0.2)).toBe('0.3');
    expect(L.formatHours(0.25 + 0.5 + 1.25)).toBe('2');
    expect(L.formatHours(2.5)).toBe('2.5');
    expect(L.formatHours(1.333333)).toBe('1.33');
    expect(L.formatHours(1.005)).toBe('1.01');
  });

  it('dailyTotals with and without a goal filter', () => {
    const entries = [
      entry('2026-10-14', 1.5),
      entry('2026-10-14', 2, { goalId: 'g2' }),
      entry('2026-10-13', 0.75),
    ];
    expect(L.dailyTotals(entries)).toEqual({ '2026-10-14': 3.5, '2026-10-13': 0.75 });
    expect(L.dailyTotals(entries, 'g1')).toEqual({ '2026-10-14': 1.5, '2026-10-13': 0.75 });
    expect(L.dailyTotals(entries, 'g2')).toEqual({ '2026-10-14': 2 });
    expect(L.dailyTotals([], null)).toEqual({});
  });

  it('monthSummary', () => {
    const entries = [
      entry('2026-10-01', 1),
      entry('2026-10-01', 2),
      entry('2026-10-14', 0.5, { goalId: 'g2' }),
      entry('2026-09-30', 4),
      entry('2026-11-01', 4),
    ];
    expect(L.monthSummary(entries, 2026, 9)).toEqual({ hours: 3.5, daysWorked: 2, sessions: 3 });
    expect(L.monthSummary(entries, 2026, 9, 'g1')).toEqual({ hours: 3, daysWorked: 1, sessions: 2 });
  });

  it('heatLevel', () => {
    expect(L.heatLevel(0)).toBe(0);
    expect(L.heatLevel(undefined)).toBe(0);
    expect(L.heatLevel(0.5)).toBe(1);
    expect(L.heatLevel(1)).toBe(2);
    expect(L.heatLevel(2.99)).toBe(2);
    expect(L.heatLevel(3)).toBe(3);
    expect(L.heatLevel(5)).toBe(4);
  });

  it('streak calculations: today, yesterday, gaps, month boundaries, empty', () => {
    expect(L.calcStreak([entry('2026-10-14', 1), entry('2026-10-13', 1), entry('2026-10-12', 1)], '2026-10-14')).toBe(3);
    expect(L.calcStreak([entry('2026-10-13', 1), entry('2026-10-12', 1)], '2026-10-14')).toBe(2);
    expect(L.calcStreak([entry('2026-10-14', 1), entry('2026-10-12', 1), entry('2026-10-11', 1)], '2026-10-14')).toBe(1);
    expect(L.calcStreak([entry('2026-10-12', 1)], '2026-10-14')).toBe(0);

    const acrossMonth = [
      entry('2026-10-02', 1),
      entry('2026-10-01', 1),
      entry('2026-09-30', 1),
      entry('2026-09-29', 1, { goalId: 'g2' }),
    ];
    expect(L.calcStreak(acrossMonth, '2026-10-02')).toBe(4);
    expect(L.calcStreak(acrossMonth, '2026-10-02', 'g1')).toBe(3);
    expect(L.calcStreak([], '2026-10-14')).toBe(0);
  });

  it('stress: 1200+ entries streak, dailyTotals, and sorting', () => {
    const entries: Entry[] = [];
    const today = '2027-06-15';
    for (let i = 0; i < 1200; i++) {
      const date = L.addDays(today, -i);
      entries.push(entry(date, 0.5, { id: `bulk_${i}`, createdAt: `${date}T10:00:00Z` }));
    }
    expect(L.calcStreak(entries, today)).toBe(1200);
    expect(Object.keys(L.dailyTotals(entries))).toHaveLength(1200);
    const sorted = L.sortEntries(entries);
    expect(sorted[0].date).toBe(today);
    expect(sorted[sorted.length - 1].date).toBe(L.addDays(today, -1199));
  });
});

describe('logic: monthGrid', () => {
  function checkGrid(year: number, month0: number, expectedLead: number) {
    const weeks = L.monthGrid(year, month0);
    const cells = weeks.flat();
    weeks.forEach((w) => expect(w).toHaveLength(7));
    weeks.forEach((w) => expect(L.parseISODate(w[0].date).getDay()).toBe(1));
    const lead = cells.findIndex((c) => c.inMonth);
    expect(lead).toBe(expectedLead);
    expect(cells[lead].day).toBe(1);
    const inMonth = cells.filter((c) => c.inMonth);
    expect(inMonth).toHaveLength(L.daysInMonth(year, month0));
    inMonth.forEach((c, i) => expect(c.day).toBe(i + 1));
    const trail = cells.length - lead - inMonth.length;
    expect(trail).toBeGreaterThanOrEqual(0);
    expect(trail).toBeLessThan(7);
    expect(cells.slice(lead + inMonth.length).every((c) => !c.inMonth)).toBe(true);
    return weeks;
  }

  it('Monday-start for months starting on each weekday', () => {
    checkGrid(2026, 5, 0);
    checkGrid(2026, 8, 1);
    checkGrid(2026, 3, 2);
    checkGrid(2026, 9, 3);
    checkGrid(2026, 4, 4);
    checkGrid(2026, 7, 5);
    checkGrid(2026, 1, 6);
  });

  it('October 2026 details', () => {
    const weeks = checkGrid(2026, 9, 3);
    expect(weeks).toHaveLength(5);
    expect(weeks[0].slice(0, 3).map((c) => c.date)).toEqual(['2026-09-28', '2026-09-29', '2026-09-30']);
    expect(weeks[4][6].date).toBe('2026-11-01');
  });

  it('leap-year February and a 4-row month', () => {
    const leap = checkGrid(2028, 1, 1);
    expect(leap.flat().filter((c) => c.inMonth)).toHaveLength(29);
    const feb2027 = checkGrid(2027, 1, 0);
    expect(feb2027).toHaveLength(4);
    const aug2026 = checkGrid(2026, 7, 5);
    expect(aug2026).toHaveLength(6);
  });
});

describe('logic: validation', () => {
  it('validateEntry accepts good input and trims the description', () => {
    const r = L.validateEntry({ date: '2026-10-14', hours: '2.5', description: '  Probability drills  ' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toEqual({
        date: '2026-10-14',
        hours: 2.5,
        description: 'Probability drills',
        subgoalId: null,
      });
    }
    expect(L.validateEntry({ date: '2026-10-14', hours: 24, description: 'x' }).ok).toBe(true);
    expect(L.validateEntry({ date: '2026-10-14', hours: 0.25, description: 'x' }).ok).toBe(true);
  });

  it('validateEntry rejects empty descriptions without a sub-goal', () => {
    for (const description of ['', '   ', '\n\t', undefined]) {
      const r = L.validateEntry({ date: '2026-10-14', hours: 1, description });
      expect(r.ok).toBe(false);
      expect(r.errors.description).toBeTruthy();
    }
  });

  it('validateEntry rejects bad hours and bad dates', () => {
    for (const hours of [0, '0', -1, '-0.5', 24.01, 25, NaN, '', '  ', 'abc', undefined, null, Infinity]) {
      const r = L.validateEntry({ date: '2026-10-14', hours, description: 'x' });
      expect(r.ok).toBe(false);
      expect(r.errors.hours).toBeTruthy();
    }
    expect(L.validateEntry({ date: '', hours: 1, description: 'x' }).errors.date).toBeTruthy();
    expect(L.validateEntry({ date: '2026-02-30', hours: 1, description: 'x' }).errors.date).toBeTruthy();
  });

  it('validateGoalName', () => {
    expect(L.validateGoalName('').ok).toBe(false);
    expect(L.validateGoalName('   ').ok).toBe(false);
    expect(L.validateGoalName(null).ok).toBe(false);
    expect(L.validateGoalName('x'.repeat(121)).ok).toBe(false);
    expect(L.validateGoalName('  Get an HFT internship ')).toEqual({
      ok: true,
      value: 'Get an HFT internship',
    });
  });

  it('validateData accepts a good v1 file and rejects bad shapes', () => {
    const good = {
      version: 1,
      goals: [{ id: 'g1', name: 'Goal', createdAt: '2026-10-14', archived: false }],
      entries: [
        {
          id: 'e1',
          goalId: 'g1',
          date: '2026-10-14',
          hours: 2.5,
          description: 'x',
          createdAt: '2026-10-14T04:35:00.000Z',
        },
      ],
    };
    const r = L.validateData(good);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data).toEqual({
        version: 6,
        goals: [{ ...good.goals[0], subgoals: [], linkedTracks: [] }],
        entries: [{ ...good.entries[0], subgoalId: null, windowId: null }],
        problems: [],
        limits: L.defaultLimits(),
        schedules: [],
        tasks: [],
      });
    }

    expect(L.validateData(null).ok).toBe(false);
    expect(L.validateData([]).ok).toBe(false);
    expect(L.validateData({ goals: [] }).ok).toBe(false);
    expect(L.validateData({ ...good, entries: [{ ...good.entries[0], goalId: 'missing' }] }).ok).toBe(false);
    expect(L.validateData({ ...good, entries: [{ ...good.entries[0], hours: 0 }] }).ok).toBe(false);
    expect(L.validateData({ ...good, entries: [{ ...good.entries[0], date: '2026-10-14T00:00:00Z' }] }).ok).toBe(
      false
    );
    expect(L.validateData({ ...good, goals: [good.goals[0], good.goals[0]] }).ok).toBe(false);
  });
});

describe('logic: practice tracks & catalog', () => {
  it('tracks: LeetCode and USACO levels', () => {
    expect(L.TRACKS.map((t) => t.id)).toEqual(['leetcode', 'usaco']);
    expect(L.getTrack('leetcode')?.levels.map((l) => l.name)).toEqual(['Easy', 'Medium', 'Hard']);
    expect(L.getTrack('usaco')?.levels.map((l) => l.name)).toEqual(['Bronze', 'Silver', 'Gold', 'Platinum']);
    expect(L.getLevel('leetcode', 'gold')).toBeNull();
    expect(L.getLevel('nope', 'easy')).toBeNull();
    expect(L.defaultLimits().leetcode.medium).toBe(25);
  });

  it('normalizeLimits keeps valid values and fills the rest', () => {
    const n = L.normalizeLimits({ leetcode: { medium: 30, hard: -5, easy: 'x' }, usaco: null, other: { a: 1 } });
    expect(n.leetcode.medium).toBe(30);
    expect(n.leetcode.hard).toBe(45);
    expect(n.leetcode.easy).toBe(15);
    expect(n.usaco).toEqual(L.defaultLimits().usaco);
    expect((n as unknown as Record<string, unknown>).other).toBeUndefined();
    expect(L.normalizeLimits(undefined)).toEqual(L.defaultLimits());
  });

  it('isOverLimit: strictly above the limit is over', () => {
    const limits = L.defaultLimits();
    expect(L.isOverLimit(problem('leetcode', 'medium', 30), limits)).toBe(true);
    expect(L.isOverLimit(problem('leetcode', 'medium', 25), limits)).toBe(false);
    expect(L.isOverLimit(problem('leetcode', 'medium', 10), limits)).toBe(false);
    limits.leetcode.medium = 35;
    expect(L.isOverLimit(problem('leetcode', 'medium', 30), limits)).toBe(false);
  });

  it('trackStats counts per track and level', () => {
    const limits = L.defaultLimits();
    const ps = [
      problem('leetcode', 'easy', 10),
      problem('leetcode', 'easy', 20),
      problem('leetcode', 'medium', 30),
      problem('leetcode', 'medium', 20),
      problem('leetcode', 'medium', 22),
      problem('usaco', 'bronze', 50),
    ];
    const s = L.trackStats(ps, 'leetcode', limits);
    expect(s.count).toBe(5);
    expect(s.over).toBe(2);
    expect(s.within).toBe(3);
    expect(s.levels.easy).toEqual({ count: 2, over: 1, median: 15 });
    expect(s.levels.medium).toEqual({ count: 3, over: 1, median: 22 });
    expect(s.levels.hard).toEqual({ count: 0, over: 0, median: 0 });
    expect(L.trackStats(ps, 'usaco', limits).levels.bronze.over).toBe(1);
  });

  it('chronological: oldest first, ties by createdAt', () => {
    const ps = [
      problem('leetcode', 'easy', 1, '2026-10-14', { id: 'c', createdAt: '2026-10-14T05:00:00Z' }),
      problem('leetcode', 'easy', 1, '2026-10-01', { id: 'a' }),
      problem('leetcode', 'easy', 1, '2026-10-14', { id: 'b', createdAt: '2026-10-14T01:00:00Z' }),
    ];
    expect(L.chronological(ps).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('niceScale and formatMinutes', () => {
    expect(L.niceScale(30, 5)).toEqual({ max: 30, step: 10, ticks: [0, 10, 20, 30] });
    expect(L.niceScale(47, 5).ticks).toEqual([0, 10, 20, 30, 40, 50]);
    expect(L.niceScale(130, 5).max).toBe(150);
    expect(L.niceScale(0, 5).ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(L.formatMinutes(25)).toBe('25m');
    expect(L.formatMinutes(12.5)).toBe('12.5m');
    expect(L.formatMinutes(60)).toBe('1h');
    expect(L.formatMinutes(95)).toBe('1h 35m');
  });

  it('validateProblem and validateLimit', () => {
    const ok = L.validateProblem('leetcode', {
      name: ' Two Sum ',
      levelId: 'medium',
      minutes: '30',
      date: '2026-10-14',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value).toEqual({ name: 'Two Sum', levelId: 'medium', minutes: 30, date: '2026-10-14', url: '' });
    }

    const bad = L.validateProblem('leetcode', { name: '  ', levelId: 'gold', minutes: '0', date: '' });
    expect(bad.ok).toBe(false);
    expect(Object.keys(bad.errors).sort()).toEqual(['date', 'levelId', 'minutes', 'name']);

    for (const minutes of ['', 'abc', -3, 1441, NaN]) {
      expect(
        L.validateProblem('usaco', { name: 'x', levelId: 'gold', minutes, date: '2026-10-14' }).errors.minutes
      ).toBeTruthy();
    }

    expect(L.validateLimit('25')).toEqual({ ok: true, value: 25 });
    expect(L.validateLimit('0').ok).toBe(false);
    expect(L.validateLimit('').ok).toBe(false);
    expect(L.validateLimit('2000').ok).toBe(false);
  });

  it('validateData with problems', () => {
    const base = { version: 2, goals: [], entries: [], limits: { leetcode: { medium: 30 } } };
    const p = {
      id: 'p1',
      trackId: 'leetcode',
      levelId: 'medium',
      name: 'LRU Cache',
      minutes: 32,
      date: '2026-10-14',
      createdAt: 'x',
    };
    const r = L.validateData({ ...base, problems: [p] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.problems).toEqual([{ ...p, url: '' }]);
      expect(r.data.limits.leetcode.medium).toBe(30);
      expect(r.data.limits.leetcode.hard).toBe(45);
    }

    expect(L.validateData({ ...base, problems: [{ ...p, levelId: 'bronze' }] }).ok).toBe(false);
    expect(L.validateData({ ...base, problems: [{ ...p, minutes: 0 }] }).ok).toBe(false);
    expect(L.validateData({ ...base, problems: [{ ...p, name: '' }] }).ok).toBe(false);
    expect(L.validateData({ ...base, problems: 'nope' }).ok).toBe(false);
    expect(L.validateData(L.emptyData())).toEqual({ ok: true, data: L.emptyData() });
  });

  const LC: LeetCodeCatalogItem[] = [
    { id: 1, t: 'Two Sum', s: 'two-sum', d: 'easy', p: 0 },
    { id: 14, t: 'Longest Common Prefix', s: 'longest-common-prefix', d: 'easy', p: 0 },
    { id: 146, t: 'LRU Cache', s: 'lru-cache', d: 'medium', p: 0 },
    { id: 167, t: 'Two Sum II - Input Array Is Sorted', s: 'two-sum-ii-input-array-is-sorted', d: 'medium', p: 0 },
    { id: 1460, t: 'Make Two Arrays Equal by Reversing Subarrays', s: 'make-two-arrays-equal', d: 'easy', p: 0 },
    { id: 2096, t: 'Step-By-Step Directions From a Binary Tree Node to Another', s: 'step-by-step', d: 'medium', p: 0 },
  ];
  const US: UsacoCatalogItem[] = [
    { id: 1347, t: 'Candy Cane Feast', c: '2023 December', d: 'bronze' },
    { id: 1348, t: 'Cowntact Tracing 2', c: '2023 December', d: 'bronze' },
    { id: 567, t: 'Fence Painting', c: '2015 December', d: 'bronze' },
  ];

  it('searchCatalog: numbers and ranked titles', () => {
    expect(L.searchCatalog('leetcode', LC, '146').map((p) => p.id)).toEqual([146, 1460]);
    expect(L.searchCatalog('leetcode', LC, '14.').map((p) => p.id)).toEqual([14, 146, 1460]);
    expect(L.searchCatalog('leetcode', LC, '1').map((p) => p.id)[0]).toBe(1);
    expect(L.searchCatalog('usaco', US, '1347').map((p) => p.id)).toEqual([1347]);

    expect(L.searchCatalog('leetcode', LC, 'two sum').map((p) => p.id)).toEqual([1, 167]);
    expect(L.searchCatalog('leetcode', LC, 'TWO').map((p) => p.id)).toEqual([1, 167, 1460]);
    expect(L.searchCatalog('leetcode', LC, 'lru').map((p) => p.id)).toEqual([146]);
    expect(L.searchCatalog('leetcode', LC, 'cache').map((p) => p.id)).toEqual([146]);
    expect(L.searchCatalog('leetcode', LC, 'ache').map((p) => p.id)).toEqual([146]);
    expect(L.searchCatalog('usaco', US, 'cow').map((p) => p.id)).toEqual([1348]);
    expect(L.searchCatalog('usaco', US, '2015 dec').map((p) => p.id)).toEqual([567]);
    expect(L.searchCatalog('leetcode', LC, '   ')).toEqual([]);
    expect(L.searchCatalog('leetcode', LC, 'zzz')).toEqual([]);
    expect(L.searchCatalog('leetcode', null, 'two')).toEqual([]);
    expect(L.searchCatalog('leetcode', LC, 'e', 2)).toHaveLength(2);
  });

  it('catalog labels, links, and URL safety', () => {
    expect(L.catalogLabel('leetcode', LC[2])).toBe('146. LRU Cache');
    expect(L.catalogUrl('leetcode', LC[2])).toBe('https://leetcode.com/problems/lru-cache/');
    expect(L.catalogLabel('usaco', US[0])).toBe('Candy Cane Feast (2023 December)');
    expect(L.catalogUrl('usaco', US[0])).toBe('https://usaco.org/index.php?page=viewproblem2&cpid=1347');

    const base = { name: 'x', levelId: 'easy', minutes: '5', date: '2026-10-14' };
    const blankRes = L.validateProblem('leetcode', { ...base, url: '' });
    expect(blankRes.ok && blankRes.value.url).toBe('');
    const spaceRes = L.validateProblem('leetcode', { ...base, url: ' https://leetcode.com/problems/two-sum/ ' });
    expect(spaceRes.ok && spaceRes.value.url).toBe('https://leetcode.com/problems/two-sum/');
    for (const url of ['leetcode.com/problems/x', 'javascript:alert(1)', 'file:///c:/x', 'ftp://x']) {
      expect(L.validateProblem('leetcode', { ...base, url }).errors.url).toBe('Enter a full link starting with https://');
    }

    const p = { id: 'p1', trackId: 'leetcode', levelId: 'easy', name: 'Two Sum', minutes: 5, date: '2026-10-14', createdAt: '' };
    const r = L.validateData({
      goals: [],
      entries: [],
      problems: [
        { ...p, url: 'https://leetcode.com/problems/two-sum/' },
        { ...p, id: 'p2', url: 'javascript:alert(1)' },
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.problems.map((x) => x.url)).toEqual(['https://leetcode.com/problems/two-sum/', '']);
    }
  });

  it('Catalog.normalizeLeetcode, normalizeUsaco, and bundled catalog snapshot', () => {
    const rawLc = {
      stat_status_pairs: [
        { stat: { frontend_question_id: 146, question__title: 'LRU Cache', question__title_slug: 'lru-cache', question__hide: false }, difficulty: { level: 2 }, paid_only: false },
        { stat: { frontend_question_id: 1, question__title: 'Two Sum', question__title_slug: 'two-sum', question__hide: false }, difficulty: { level: 1 }, paid_only: true },
        { stat: { frontend_question_id: 9, question__title: 'Hidden', question__title_slug: 'h', question__hide: true }, difficulty: { level: 1 }, paid_only: false },
        { stat: { frontend_question_id: 'x' }, difficulty: { level: 9 } },
      ],
    };
    expect(Catalog.normalizeLeetcode(rawLc)).toEqual([
      { id: 1, t: 'Two Sum', s: 'two-sum', d: 'easy', p: 1 },
      { id: 146, t: 'LRU Cache', s: 'lru-cache', d: 'medium', p: 0 },
    ]);
    expect(() => Catalog.normalizeLeetcode({})).toThrow();

    const rawUs = {
      Gold: [['1350', '2023 December', 'Flight Routes']],
      Bronze: [['1347', '2023 December', 'Candy Cane Feast'], ['bad']],
      Other: [['1', 'x', 'y']],
    };
    expect(Catalog.normalizeUsaco(rawUs)).toEqual([
      { id: 1347, t: 'Candy Cane Feast', c: '2023 December', d: 'bronze' },
      { id: 1350, t: 'Flight Routes', c: '2023 December', d: 'gold' },
    ]);

    expect(Catalog.isValidCatalog(bundledCatalog)).toBe(true);
    expect(bundledCatalog.leetcode.find((p) => p.id === 146)).toEqual({
      id: 146,
      t: 'LRU Cache',
      s: 'lru-cache',
      d: 'medium',
      p: 0,
    });
    expect(bundledCatalog.usaco.find((p) => p.id === 1347)?.d).toBe('bronze');
    for (const p of bundledCatalog.leetcode) expect(L.getLevel('leetcode', p.d)).toBeTruthy();
    for (const p of bundledCatalog.usaco) expect(L.getLevel('usaco', p.d)).toBeTruthy();
  });
});

describe('logic: sub-goals & linked solves', () => {
  function sampleData(): StudyData {
    return {
      version: 6,
      goals: [
        {
          id: 'g1',
          name: 'HFT',
          createdAt: '',
          archived: false,
          subgoals: [{ id: 's1', name: 'Mental maths' }, { id: 's2', name: 'Probability' }],
          linkedTracks: ['leetcode'],
        },
        {
          id: 'g2',
          name: 'Other',
          createdAt: '',
          archived: false,
          subgoals: [],
          linkedTracks: ['leetcode', 'usaco'],
        },
      ],
      entries: [
        { id: 'e1', goalId: 'g1', subgoalId: 's1', date: '2026-10-14', hours: 1, description: '', windowId: null, createdAt: '' },
        { id: 'e2', goalId: 'g1', subgoalId: 's1', date: '2026-10-13', hours: 0.5, description: 'drills', windowId: null, createdAt: '' },
        { id: 'e3', goalId: 'g1', subgoalId: null, date: '2026-10-13', hours: 2, description: 'CV', windowId: null, createdAt: '' },
        { id: 'e4', goalId: 'g2', subgoalId: null, date: '2026-10-14', hours: 3, description: 'x', windowId: null, createdAt: '' },
      ],
      problems: [
        { id: 'p1', trackId: 'leetcode', levelId: 'medium', name: 'A', minutes: 30, date: '2026-10-14', url: '', createdAt: '' },
        { id: 'p2', trackId: 'leetcode', levelId: 'easy', name: 'B', minutes: 15, date: '2026-10-12', url: '', createdAt: '' },
        { id: 'p3', trackId: 'usaco', levelId: 'gold', name: 'C', minutes: 90, date: '2026-10-14', url: '', createdAt: '' },
      ],
      limits: L.defaultLimits(),
      schedules: [],
      tasks: [],
    };
  }

  it('validateEntry: description optional only with a sub-goal', () => {
    const withSub = L.validateEntry({ date: '2026-10-14', hours: '1', description: '  ', subgoalId: 's1' });
    expect(withSub.ok).toBe(true);
    if (withSub.ok) {
      expect(withSub.value).toEqual({ date: '2026-10-14', hours: 1, description: '', subgoalId: 's1' });
    }
    expect(L.validateEntry({ date: '2026-10-14', hours: '1', description: '', subgoalId: '' }).ok).toBe(false);
    expect(L.validateEntry({ date: '2026-10-14', hours: '1', description: '' }).ok).toBe(false);
    const withBoth = L.validateEntry({ date: '2026-10-14', hours: '1', description: 'did stuff', subgoalId: 's1' });
    expect(withBoth.ok && withBoth.value.description).toBe('did stuff');
  });

  it('subgoalTotals, goalSummary, and timeItems', () => {
    const d = sampleData();
    const t = L.subgoalTotals(d.entries, d.goals[0]);
    expect(t.subs.map((s) => [s.subgoal.name, s.hours, s.sessions])).toEqual([
      ['Mental maths', 1.5, 2],
      ['Probability', 0, 0],
    ]);
    expect(t.general).toEqual({ hours: 2, sessions: 1 });

    const g1 = L.goalSummary(d, d.goals[0]);
    expect(g1.entryHours).toBe(3.5);
    expect(g1.linked).toEqual([{ trackId: 'leetcode', hours: 0.75, count: 2, lastDate: '2026-10-14' }]);
    expect(g1.hours).toBe(4.25);
    expect(g1.sessions).toBe(5);
    expect(g1.lastDate).toBe('2026-10-14');

    d.goals[0].linkedTracks = [];
    const off = L.goalSummary(d, d.goals[0]);
    expect(off.hours).toBe(3.5);
    expect(off.sessions).toBe(3);
    expect(off.linked).toEqual([]);

    expect(L.goalSummary(d, d.goals[1]).hours).toBe(3 + 0.75 + 1.5);

    const d2 = sampleData();
    expect(L.dailyTotals(L.timeItems(d2, null))).toEqual({ '2026-10-14': 6, '2026-10-13': 2.5, '2026-10-12': 0.25 });
    expect(L.dailyTotals(L.timeItems(d2, 'g1'))).toEqual({ '2026-10-14': 1.5, '2026-10-13': 2.5, '2026-10-12': 0.25 });
    d2.goals.forEach((g) => {
      g.linkedTracks = [];
    });
    expect(L.dailyTotals(L.timeItems(d2, null))).toEqual({ '2026-10-14': 4, '2026-10-13': 2.5 });
    expect(L.calcStreak(L.timeItems(sampleData(), null), '2026-10-14')).toBe(3);
  });

  it('timeItems narrows a goal to one sub-goal, direct hours, or linked track', () => {
    const d = sampleData();
    const before = JSON.stringify(d);
    const totals = (goalId: string | null, part?: string) => L.dailyTotals(L.timeItems(d, goalId, part));

    expect(totals('g1', 'sub:s1')).toEqual({ '2026-10-14': 1, '2026-10-13': 0.5 });
    expect(totals('g1', 'sub:s2')).toEqual({});
    expect(totals('g1', 'direct')).toEqual({ '2026-10-13': 2 });
    expect(totals('g1', 'track:leetcode')).toEqual({ '2026-10-14': 0.5, '2026-10-12': 0.25 });
    expect(totals('g1', 'track:usaco')).toEqual({});
    expect(totals('g2', 'track:usaco')).toEqual({ '2026-10-14': 1.5 });
    expect(totals('g1', '')).toEqual(totals('g1'));
    expect(totals(null, 'sub:s1')).toEqual(totals(null));
    expect(JSON.stringify(d)).toBe(before);
  });

  it('validateSubgoalName and validateData sub-goal references', () => {
    const d = sampleData();
    const goal = d.goals[0];
    expect(L.validateSubgoalName('  ', goal)).toEqual({ ok: false, error: 'Give the sub-goal a name.' });
    expect(L.validateSubgoalName('mental MATHS', goal).ok).toBe(false);
    expect(L.validateSubgoalName('Mental maths', goal, 's1').ok).toBe(true);
    expect(L.validateSubgoalName(' Leetcode ', goal)).toEqual({ ok: true, value: 'Leetcode' });

    const messy = structuredClone(d) as unknown as Record<string, unknown>;
    (messy.goals as Array<Record<string, unknown>>)[0].linkedTracks = ['leetcode', 'codeforces', 'leetcode'];
    (messy.entries as Array<Record<string, unknown>>)[2].subgoalId = 'gone';
    const r = L.validateData(messy);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.goals[0].subgoals).toEqual(d.goals[0].subgoals);
      expect(r.data.goals[0].linkedTracks).toEqual(['leetcode']);
      expect(r.data.entries[0].subgoalId).toBe('s1');
      expect(r.data.entries[2].subgoalId).toBeNull();
      expect(r.data.version).toBe(6);
    }

    expect(
      L.validateData({ ...d, goals: [{ ...d.goals[0], subgoals: 'x' }, d.goals[1]] }).ok
    ).toBe(false);
    expect(
      L.validateData({
        ...d,
        goals: [{ ...d.goals[0], subgoals: [{ id: 'a', name: 'x' }, { id: 'a', name: 'y' }] }, d.goals[1]],
      }).ok
    ).toBe(false);
  });
});

describe('logic: weekly schedules, breaks, OR options, widget, and tasks', () => {
  it('isoWeekday, windowHours, and 24:00 end', () => {
    expect(L.isoWeekday('2026-10-12')).toBe(0);
    expect(L.isoWeekday('2026-10-18')).toBe(6);
    expect(L.isoWeekday('2026-10-14')).toBe(2);

    expect(L.windowHours('09:00', '11:00')).toBe(2);
    expect(L.windowHours('19:00', '21:30')).toBe(2.5);
    expect(L.windowHours('23:00', '24:00')).toBe(1);
    expect(L.windowHours('11:00', '09:00')).toBe(0);
    expect(L.parseTimeMinutes('24:00')).toBeNull();
    expect(L.parseTimeMinutes('24:00', { allowMidnight: true })).toBe(1440);
    expect(L.parseTimeMinutes('12:07')).toBeNull(); // non-15-min step
  });

  it('validateWindow and overlapping window boundaries', () => {
    const ok = L.validateWindow({ weekday: 0, start: '09:00', end: '11:00' });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.hours).toBe(2);

    expect(L.validateWindow({ weekday: 0, start: '11:00', end: '11:00' }).ok).toBe(false);
    expect(L.validateWindow({ weekday: 0, start: '12:00', end: '11:00' }).ok).toBe(false);
    expect(L.validateWindow({ weekday: 7, start: '09:00', end: '11:00' }).ok).toBe(false);
    expect(L.validateWindow({ weekday: -1, start: '09:00', end: '11:00' }).ok).toBe(false);
    expect(L.validateWindow({ weekday: 0, start: '24:00', end: '24:00' }).ok).toBe(false);

    const a = { id: 'a', weekday: 0, start: '09:00', end: '11:00' };
    const b = { id: 'b', weekday: 0, start: '10:00', end: '12:00' };
    const c = { id: 'c', weekday: 1, start: '10:00', end: '12:00' };
    const d = { id: 'd', weekday: 0, start: '11:00', end: '12:00' };
    const contained = { id: 'e', weekday: 0, start: '09:30', end: '10:30' };

    expect(L.windowsOverlap(a, b)).toBe(true);
    expect(L.windowsOverlap(a, contained)).toBe(true);
    expect(L.windowsOverlap(a, c)).toBe(false);
    expect(L.windowsOverlap(a, d)).toBe(false); // touching at 11:00 is allowed
    expect(L.windowConflicts([a], b)).toBe(true);
    expect(L.windowConflicts([a], b, 'a')).toBe(false); // exceptId skips self
    expect(L.windowConflicts([a], d)).toBe(false);
  });

  it('validateWeeklyHours and auto-target plans', () => {
    expect(L.validateWeeklyHours('10')).toEqual({ ok: true, value: 10 });
    expect(L.validateWeeklyHours(0).ok).toBe(false);
    expect(L.validateWeeklyHours(169).ok).toBe(false);
    expect(L.validateWeeklyHours('').ok).toBe(false);
    expect(L.validateWeeklyHours('', { optional: true })).toEqual({ ok: true, value: null });
    expect(L.validateWeeklyHours(null, { optional: true })).toEqual({ ok: true, value: null });
    expect(L.validateWeeklyHours('0', { optional: true }).ok).toBe(false);

    const auto: Schedule = {
      id: 's1',
      goalId: 'g1',
      weeklyHours: null,
      windows: [
        { id: 'w1', weekday: 0, start: '10:00', end: '13:00', breaks: [], options: [] },
        { id: 'w2', weekday: 2, start: '10:00', end: '13:00', breaks: [], options: [] },
      ],
    };
    expect(L.isAutoTarget(auto)).toBe(true);
    expect(L.effectiveWeeklyHours(auto)).toBe(6);
    expect(L.effectiveWeeklyHours({ ...auto, weeklyHours: 10 })).toBe(10);

    const data = { goals: [{ id: 'g1', name: 'A' }], entries: [], schedules: [auto] };
    expect(L.plannedMonthSummary(data, 2026, 9).weeklyHours).toBe(6);

    const r = L.validateData(data);
    expect(r.ok && r.data.schedules[0].weeklyHours).toBeNull();
    const { weeklyHours: _omit, ...noField } = auto;
    const r2 = L.validateData({ ...data, schedules: [noField] });
    expect(r2.ok && r2.data.schedules[0].weeklyHours).toBeNull();
    expect(L.validateData({ ...data, schedules: [{ ...auto, weeklyHours: -1 }] }).ok).toBe(false);
  });

  it('plannedItems and plannedMonthSummary', () => {
    const data = {
      goals: [{ id: 'g1', name: 'A' }, { id: 'g2', name: 'B' }],
      schedules: [
        {
          id: 's1',
          goalId: 'g1',
          weeklyHours: 10,
          windows: [
            { id: 'w1', weekday: 0, start: '09:00', end: '11:00' },
            { id: 'w2', weekday: 2, start: '19:00', end: '21:00' },
          ],
        },
        {
          id: 's2',
          goalId: 'g2',
          weeklyHours: 4,
          windows: [{ id: 'w3', weekday: 0, start: '07:00', end: '08:00' }],
        },
      ],
    };
    expect(L.plannedItems(data, '2026-10-12').map((it) => it.id)).toEqual(['w3', 'w1']);
    expect(L.plannedHoursOn(data, '2026-10-12')).toBe(3);
    expect(L.plannedHoursOn(data, '2026-10-12', 'g1')).toBe(2);
    expect(L.plannedHoursOn(data, '2026-10-13')).toBe(0);
    expect(L.plannedHoursOn(data, '2026-10-14')).toBe(2);
    expect(L.plannedDailyTotals(data)).toEqual({ 0: 3, 2: 2 });
    expect(L.plannedDailyTotals(data, 'g1')).toEqual({ 0: 2, 2: 2 });

    const octData = {
      goals: [{ id: 'g1', name: 'A' }],
      schedules: [{ id: 's1', goalId: 'g1', weeklyHours: 10, windows: [{ id: 'w1', weekday: 0, start: '09:00', end: '11:00' }] }],
    };
    expect(L.plannedMonthSummary(octData, 2026, 9)).toEqual({ hours: 8, daysPlanned: 4, weeklyHours: 10 });
  });

  it('validateData drops plans for missing goals and rejects overlapping windows or duplicate plans', () => {
    const r = L.validateData({
      goals: [{ id: 'g1', name: 'A' }],
      entries: [],
      schedules: [
        { id: 's1', goalId: 'g1', weeklyHours: 6, windows: [{ id: 'w1', weekday: 1, start: '08:00', end: '10:00' }] },
        { id: 's2', goalId: 'gone', weeklyHours: 2, windows: [] },
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.version).toBe(6);
      expect(r.data.schedules).toHaveLength(1);
      expect(r.data.schedules[0].goalId).toBe('g1');
      expect(r.data.schedules[0].weeklyHours).toBe(6);
    }

    expect(
      L.validateData({
        goals: [{ id: 'g1', name: 'A' }],
        entries: [],
        schedules: [
          {
            id: 's1',
            goalId: 'g1',
            weeklyHours: 4,
            windows: [
              { id: 'w1', weekday: 0, start: '09:00', end: '11:00' },
              { id: 'w2', weekday: 0, start: '10:00', end: '12:00' },
            ],
          },
        ],
      }).ok
    ).toBe(false);

    expect(
      L.validateData({
        goals: [{ id: 'g1', name: 'A' }],
        entries: [],
        schedules: [
          { id: 's1', goalId: 'g1', weeklyHours: 1, windows: [] },
          { id: 's2', goalId: 'g1', weeklyHours: 1, windows: [] },
        ],
      }).ok
    ).toBe(false);
  });

  it('formatClock12, formatTimeRange, adjustWindow, and swapWeekdays', () => {
    expect(L.formatClock12('13:30')).toBe('1:30pm');
    expect(L.formatClock12('16:00')).toBe('4pm');
    expect(L.formatClock12('00:00')).toBe('12am');
    expect(L.formatClock12('12:15')).toBe('12:15pm');
    expect(L.formatClock12('24:00')).toBe('12am');
    expect(L.formatTimeRange('13:00', '16:30')).toBe('1–4:30pm');
    expect(L.formatTimeRange('11:00', '13:00')).toBe('11am–1pm');
    expect(L.formatTimeRange('22:00', '24:00')).toBe('10pm–12am');

    const w = { start: '13:30', end: '16:00' };
    expect(L.adjustWindow(w, 'start', '13:00')).toEqual({ start: '13:00', end: '16:00' });
    expect(L.adjustWindow(w, 'start', '14:00')).toEqual({ start: '14:00', end: '16:00' });
    expect(L.adjustWindow(w, 'start', '17:00')).toEqual({ start: '17:00', end: '19:30' });
    expect(L.adjustWindow(w, 'start', '23:00')).toEqual({ start: '23:00', end: '24:00' });
    expect(L.adjustWindow(w, 'end', '17:00')).toEqual({ start: '13:30', end: '17:00' });
    expect(L.adjustWindow(w, 'end', '12:00')).toEqual({ start: '09:30', end: '12:00' });
    expect(L.adjustWindow(w, 'end', '01:00')).toEqual({ start: '00:00', end: '01:00' });
    expect(L.adjustWindow(w, 'start', '25:00')).toBeNull();
    expect(L.adjustWindow(w, 'end', '00:00')).toBeNull();

    const schedules: Schedule[] = [
      {
        id: 's1',
        goalId: 'g1',
        weeklyHours: null,
        windows: [
          { id: 'w1', weekday: 0, start: '13:00', end: '16:00', breaks: [], options: [] },
          { id: 'w2', weekday: 2, start: '09:00', end: '10:00', breaks: [], options: [] },
          { id: 'w3', weekday: 4, start: '09:00', end: '10:00', breaks: [], options: [] },
        ],
      },
      {
        id: 's2',
        goalId: 'g2',
        weeklyHours: 5,
        windows: [{ id: 'w4', weekday: 2, start: '07:00', end: '08:00', breaks: [], options: [] }],
      },
    ];
    const out = L.swapWeekdays(schedules, 0, 2);
    expect(out[0].windows.map((x) => x.weekday)).toEqual([2, 0, 4]);
    expect(out[1].windows.map((x) => x.weekday)).toEqual([0]);
    expect(out[1].weeklyHours).toBe(5);
    expect(schedules[0].windows[0].weekday).toBe(0);
    expect(L.swapWeekdays(out, 0, 2)).toEqual(schedules);
  });

  it('breaks inside a window and boundary validation', () => {
    const win = { start: '13:00', end: '16:30', breaks: [] };
    expect(L.validateBreaks(win, [{ start: '15:00', minutes: 10 }, { start: '14:00', minutes: 5 }])).toEqual({
      ok: true,
      value: [
        { start: '14:00', minutes: 5 },
        { start: '15:00', minutes: 10 },
      ],
    });
    // Boundary rejections: edge start, edge end, overlapping breaks, non-5m step, 0m, non-array
    expect(L.validateBreaks(win, [{ start: '13:00', minutes: 10 }]).ok).toBe(false);
    expect(L.validateBreaks(win, [{ start: '16:25', minutes: 5 }]).ok).toBe(false);
    expect(L.validateBreaks(win, [{ start: '14:00', minutes: 10 }, { start: '14:05', minutes: 5 }]).ok).toBe(false);
    expect(L.validateBreaks(win, [{ start: '14:00', minutes: 10 }, { start: '14:10', minutes: 5 }]).ok).toBe(true); // touching breaks OK
    expect(L.validateBreaks(win, [{ start: '14:02', minutes: 5 }]).ok).toBe(false);
    expect(L.validateBreaks(win, [{ start: '14:00', minutes: 7 }]).ok).toBe(false);
    expect(L.validateBreaks(win, [{ start: '14:00', minutes: 0 }]).ok).toBe(false);
    expect(L.validateBreaks(win, 'bad').ok).toBe(false);

    const withBreaks = { ...win, breaks: [{ start: '14:00', minutes: 10 }, { start: '15:00', minutes: 10 }] };
    expect(L.breakMinutes(withBreaks)).toBe(20);
    expect(L.formatDuration(L.windowStudyHours(withBreaks))).toBe('3h 10m');
    expect(L.formatDuration(2)).toBe('2h');
    expect(L.formatDuration(0.5)).toBe('30m');
    expect(L.placedHours({ windows: [withBreaks] })).toBe(L.windowStudyHours(withBreaks));

    expect(L.suggestBreak(win)).toEqual({ start: '14:00', minutes: 10 });
    expect(L.suggestBreak(withBreaks)).toEqual({ start: '16:00', minutes: 10 });
    expect(L.suggestBreak({ start: '13:00', end: '13:15', breaks: [{ start: '13:05', minutes: 5 }] })).toBeNull();
    expect(L.fitBreaks({ start: '13:00', end: '14:30' }, withBreaks.breaks)).toEqual([{ start: '14:00', minutes: 10 }]);
    expect(L.breakStartChoices({ start: '13:00', end: '13:30' }).join(',')).toBe('13:05,13:10,13:15,13:20');

    expect(
      L.moveBreaks({ start: '13:00', end: '16:30' }, { start: '17:00', end: '20:30' }, withBreaks.breaks)
    ).toEqual([
      { start: '18:00', minutes: 10 },
      { start: '19:00', minutes: 10 },
    ]);
    expect(
      L.moveBreaks({ start: '13:00', end: '16:30' }, { start: '13:00', end: '17:00' }, withBreaks.breaks)
    ).toEqual(withBreaks.breaks);
  });

  it('shiftWindow and OR options', () => {
    const win = {
      start: '13:00',
      end: '16:30',
      breaks: [
        { start: '14:00', minutes: 10 },
        { start: '15:05', minutes: 5 },
      ],
    };
    expect(L.shiftWindow(win, 90)).toEqual({
      start: '14:30',
      end: '18:00',
      breaks: [
        { start: '15:30', minutes: 10 },
        { start: '16:35', minutes: 5 },
      ],
    });
    expect(L.shiftWindow(win, -60)).toEqual({
      start: '12:00',
      end: '15:30',
      breaks: [
        { start: '13:00', minutes: 10 },
        { start: '14:05', minutes: 5 },
      ],
    });
    expect(L.shiftWindow(win, 450)?.end).toBe('24:00');
    expect(L.shiftWindow(win, 465)).toBeNull();
    expect(L.shiftWindow(win, -780)?.start).toBe('00:00');
    expect(L.shiftWindow(win, -795)).toBeNull();
    expect(L.shiftWindow(win, 10)).toBeNull();
    expect(L.shiftWindow({ start: '09:00', end: '10:00' }, 15)).toEqual({
      start: '09:15',
      end: '10:15',
      breaks: [],
    });
    const moved = L.shiftWindow(win, 90)!;
    expect(L.validateBreaks(moved, moved.breaks).ok).toBe(true);
    expect(L.formatOffset(-90)).toBe('-1h 30m');
    expect(L.formatOffset(45)).toBe('+45m');
    expect(L.formatOffset(120)).toBe('+2h');

    const data = {
      goals: [{ id: 'g1', name: 'Maths' }, { id: 'g2', name: 'Gym' }, { id: 'g3', name: 'Cooking' }],
      entries: [],
      schedules: [
        {
          id: 's1',
          goalId: 'g1',
          weeklyHours: null,
          windows: [
            { id: 'w1', weekday: 0, start: '14:00', end: '15:00', options: ['g2'] },
            { id: 'w2', weekday: 0, start: '16:00', end: '17:00' },
          ],
        },
      ],
    };
    const mon = '2026-10-12';
    expect(L.plannedItems(data, mon).map((it) => [it.id, it.options, it.optional])).toEqual([
      ['w1', ['g2'], false],
      ['w2', [], false],
    ]);
    expect(L.plannedHoursOn(data, mon)).toBe(2);
    expect(L.plannedHoursOn(data, mon, 'g1')).toBe(2);
    expect(L.plannedItems(data, mon, 'g2').map((it) => [it.id, it.optional, it.hours])).toEqual([['w1', true, 0]]);
    expect(L.plannedHoursOn(data, mon, 'g2')).toBe(0);
    expect(L.plannedItems(data, mon, 'g3')).toEqual([]);

    const messy = structuredClone(data) as unknown as Record<string, unknown>;
    ((messy.schedules as Array<Record<string, unknown>>)[0].windows as Array<Record<string, unknown>>)[0].options = [
      'g2',
      'g2',
      'g1',
      'gone',
      'g3',
    ];
    const r = L.validateData(messy);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.schedules[0].windows[0].options).toEqual(['g2', 'g3']);
      expect(r.data.schedules[0].windows[1].options).toEqual([]);
    }
    ((messy.schedules as Array<Record<string, unknown>>)[0].windows as Array<Record<string, unknown>>)[0].options = 'g2';
    expect(L.validateData(messy).ok).toBe(false);
  });

  it('widgetDay, windowEntry, windowLogEntry, and plannedWeekSummary', () => {
    const d = {
      goals: [
        { id: 'g1', name: 'DSA', archived: false },
        { id: 'g2', name: 'Maths', archived: false },
        { id: 'g3', name: 'Old', archived: true },
      ],
      entries: [
        entry('2026-11-30', 1.75, { id: 'e1', goalId: 'g1', windowId: 'w1' }),
        entry('2026-11-23', 2, { id: 'e2', goalId: 'g1', windowId: 'w2' }),
      ],
      problems: [],
      schedules: [
        {
          id: 's1',
          goalId: 'g1',
          weeklyHours: null,
          windows: [
            { id: 'w1', weekday: 0, start: '09:00', end: '11:00', breaks: [{ start: '10:00', minutes: 15 }], options: [] },
            { id: 'w2', weekday: 0, start: '14:00', end: '15:30', breaks: [], options: ['g2', 'g3'] },
            { id: 'w3', weekday: 1, start: '09:00', end: '10:00', breaks: [], options: [] },
          ],
        },
        {
          id: 's2',
          goalId: 'g3',
          weeklyHours: null,
          windows: [{ id: 'w4', weekday: 0, start: '12:00', end: '13:00', breaks: [], options: [] }],
        },
      ],
    };

    expect(L.windowEntry(d.entries, 'w1', '2026-11-30')?.id).toBe('e1');
    expect(L.windowEntry(d.entries, 'w2', '2026-11-30')).toBeNull();
    expect(L.windowEntry(d.entries, 'w2', '2026-11-23')?.id).toBe('e2');

    const day = L.widgetDay(d, '2026-11-30');
    expect(day.items.map((it) => it.id)).toEqual(['w1', 'w2']);
    expect(day.items[0].hours).toBe(1.75);
    expect(day.items[0].entry?.id).toBe('e1');
    expect(day.items[1].entry).toBeNull();
    expect(day.items[1].options).toEqual(['g2']);
    expect(day.planned).toBe(3.25);
    expect(day.logged).toBe(1.75);
    expect(L.widgetDay(d, '2026-12-02').items).toEqual([]);

    const [w1, w2] = day.items;
    const e = L.windowLogEntry(w1);
    expect(e).toEqual({
      goalId: 'g1',
      subgoalId: null,
      windowId: 'w1',
      date: '2026-11-30',
      hours: 1.75,
      description: 'Planned session, 9–11am',
    });
    expect(L.windowLogEntry(w2, 'g2').goalId).toBe('g2');
    expect(L.validateEntry(e).ok).toBe(true);

    const saved = L.validateData({ ...d, entries: [...d.entries, { id: 'e9', ...e }] });
    expect(saved.ok && saved.data.entries.find((x) => x.id === 'e9')?.windowId).toBe('w1');

    expect(L.plannedWeekSummary(d)).toEqual({ hours: 5.25, daysPlanned: 2, weeklyHours: 5.25 });
    expect(L.plannedWeekSummary(d, 'g1')).toEqual({ hours: 4.25, daysPlanned: 2, weeklyHours: 4.25 });
  });

  it('weekly tasks: weekStart, formatWeekRange, validateTaskText, tasksForWeek, taskProgress', () => {
    expect(L.weekStart('2026-12-09')).toBe('2026-12-07');
    expect(L.weekStart('2026-12-07')).toBe('2026-12-07');
    expect(L.weekStart('2026-12-13')).toBe('2026-12-07');
    expect(L.weekStart('2027-01-01')).toBe('2026-12-28');

    expect(L.formatWeekRange('2026-12-07')).toBe('7 – 13 Dec');
    expect(L.formatWeekRange('2026-11-30')).toBe('30 Nov – 6 Dec');
    expect(L.formatWeekRange('2026-12-28')).toBe('28 Dec – 3 Jan 2027');

    expect(L.validateTaskText('  Read  ch 3 ')).toEqual({ ok: true, value: 'Read ch 3' });
    expect(L.validateTaskText('   ').ok).toBe(false);
    expect(L.validateTaskText(null).ok).toBe(false);
    expect(L.validateTaskText('x'.repeat(L.TASK_MAX + 1)).ok).toBe(false);

    const tasks = [
      { id: 'a', text: 'a', goalId: null, week: '2026-12-07', done: true, doneAt: '2026-12-09T02:00', createdAt: '1' },
      { id: 'b', text: 'b', goalId: null, week: '2026-12-07', done: false, doneAt: '', createdAt: '3' },
      { id: 'c', text: 'c', goalId: null, week: '2026-12-07', done: false, doneAt: '', createdAt: '2' },
      { id: 'd', text: 'd', goalId: null, week: '2026-12-07', done: true, doneAt: '2026-12-08T02:00', createdAt: '4' },
      { id: 'e', text: 'e', goalId: null, week: '2026-11-30', done: false, doneAt: '', createdAt: '0' },
    ];
    const weekList = L.tasksForWeek(tasks, '2026-12-07');
    expect(weekList.map((t) => t.id)).toEqual(['c', 'b', 'd', 'a']);
    expect(L.taskProgress(weekList)).toEqual({ done: 2, total: 4, pct: 50 });
    expect(L.taskProgress([])).toEqual({ done: 0, total: 0, pct: 0 });
  });
});
