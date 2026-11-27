const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/logic.js');

// A fake Date that reports a local time different from its UTC time.
function fakeDate({ local: [y, m, d], utc }) {
  return {
    getFullYear: () => y,
    getMonth: () => m - 1,
    getDate: () => d,
    toISOString: () => utc,
  };
}

function entry(date, hours, extra = {}) {
  return { id: `e_${date}_${hours}_${Math.random()}`, goalId: 'g1', date, hours, description: 'x', createdAt: '', ...extra };
}

// ---------- Dates ----------

test('todayLocal uses the local date, not the UTC date', () => {
  // 08:00 on 14 Oct in Adelaide (UTC+10:30) is still 13 Oct in UTC.
  const now = fakeDate({ local: [2026, 10, 14], utc: '2026-10-13T21:30:00.000Z' });
  assert.equal(now.toISOString().slice(0, 10), '2026-10-13');
  assert.equal(L.todayLocal(now), '2026-10-14');
});

test('todayLocal with a real Date in the Adelaide time zone', (t) => {
  const prevTZ = process.env.TZ;
  process.env.TZ = 'Australia/Adelaide';
  t.after(() => {
    if (prevTZ === undefined) delete process.env.TZ;
    else process.env.TZ = prevTZ;
  });

  // 00:30 local on 15 Oct 2026 (ACDT, UTC+10:30) = 14:00 UTC on 14 Oct.
  const early = new Date(Date.UTC(2026, 9, 14, 14, 0));
  // 23:30 local on 14 Oct 2026 = 13:00 UTC on 14 Oct.
  const late = new Date(Date.UTC(2026, 9, 14, 13, 0));
  if (early.getHours() !== 0 || early.getMinutes() !== 30) {
    t.skip('runtime does not honour TZ changes');
    return;
  }
  assert.equal(L.todayLocal(early), '2026-10-15');
  assert.equal(early.toISOString().slice(0, 10), '2026-10-14'); // the bug we avoid
  assert.equal(L.todayLocal(late), '2026-10-14');
});

test('parseISODate builds a local date', () => {
  const d = L.parseISODate('2026-10-14');
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 9);
  assert.equal(d.getDate(), 14);
  assert.equal(d.getHours(), 0);
  assert.throws(() => L.parseISODate('14/10/2026'));
});

test('isValidISODate', () => {
  assert.ok(L.isValidISODate('2026-10-14'));
  assert.ok(L.isValidISODate('2028-02-29'));
  assert.ok(!L.isValidISODate('2026-02-29'));
  assert.ok(!L.isValidISODate('2026-13-01'));
  assert.ok(!L.isValidISODate('2026-1-1'));
  assert.ok(!L.isValidISODate(''));
  assert.ok(!L.isValidISODate(undefined));
});

test('formatDateLong and addDays', () => {
  assert.equal(L.formatDateLong('2026-10-14'), 'Wed 14 Oct 2026');
  assert.equal(L.addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(L.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(L.addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(L.addDays('2026-01-01', -1), '2025-12-31');
  // Across the Adelaide DST change (4 Oct 2026)
  assert.equal(L.addDays('2026-10-03', 1), '2026-10-04');
  assert.equal(L.addDays('2026-10-04', 1), '2026-10-05');
});

// ---------- Sorting & totals ----------

test('sortEntries: date descending, then createdAt descending', () => {
  const entries = [
    entry('2026-10-12', 1, { id: 'a', createdAt: '2026-10-12T01:00:00.000Z' }),
    entry('2026-10-14', 1, { id: 'b', createdAt: '2026-10-14T01:00:00.000Z' }),
    entry('2026-10-14', 1, { id: 'c', createdAt: '2026-10-14T05:00:00.000Z' }),
    entry('2026-09-30', 1, { id: 'd', createdAt: '2026-10-14T09:00:00.000Z' }),
  ];
  assert.deepEqual(L.sortEntries(entries).map((e) => e.id), ['c', 'b', 'a', 'd']);
  // does not mutate
  assert.equal(entries[0].id, 'a');
});

test('goalTotals sums hours and counts sessions', () => {
  const entries = [
    entry('2026-10-14', 0.25),
    entry('2026-10-13', 0.5),
    entry('2026-10-12', 1.25),
    entry('2026-10-12', 3, { goalId: 'g2' }),
  ];
  assert.deepEqual(L.goalTotals(entries, 'g1'), { hours: 2, sessions: 3 });
  assert.deepEqual(L.goalTotals(entries, 'g2'), { hours: 3, sessions: 1 });
  assert.deepEqual(L.goalTotals(entries, 'nope'), { hours: 0, sessions: 0 });
});

test('floating point sums display cleanly', () => {
  const entries = [entry('2026-10-14', 0.1), entry('2026-10-14', 0.2)];
  assert.notEqual(0.1 + 0.2, 0.3);
  assert.equal(L.sumHours(entries), 0.3);
  assert.equal(L.formatHours(0.1 + 0.2), '0.3');
  assert.equal(L.formatHours(0.25 + 0.5 + 1.25), '2');
  assert.equal(L.formatHours(2.5), '2.5');
  assert.equal(L.formatHours(1.333333), '1.33');
  assert.equal(L.formatHours(1.005), '1.01');
});

test('dailyTotals with and without a goal filter', () => {
  const entries = [
    entry('2026-10-14', 1.5),
    entry('2026-10-14', 2, { goalId: 'g2' }),
    entry('2026-10-13', 0.75),
  ];
  assert.deepEqual(L.dailyTotals(entries), { '2026-10-14': 3.5, '2026-10-13': 0.75 });
  assert.deepEqual(L.dailyTotals(entries, 'g1'), { '2026-10-14': 1.5, '2026-10-13': 0.75 });
  assert.deepEqual(L.dailyTotals(entries, 'g2'), { '2026-10-14': 2 });
  assert.deepEqual(L.dailyTotals([], null), {});
});

test('monthSummary', () => {
  const entries = [
    entry('2026-10-01', 1),
    entry('2026-10-01', 2),
    entry('2026-10-14', 0.5, { goalId: 'g2' }),
    entry('2026-09-30', 4),
    entry('2026-11-01', 4),
  ];
  assert.deepEqual(L.monthSummary(entries, 2026, 9), { hours: 3.5, daysWorked: 2, sessions: 3 });
  assert.deepEqual(L.monthSummary(entries, 2026, 9, 'g1'), { hours: 3, daysWorked: 1, sessions: 2 });
});

test('heatLevel', () => {
  assert.equal(L.heatLevel(0), 0);
  assert.equal(L.heatLevel(undefined), 0);
  assert.equal(L.heatLevel(0.5), 1);
  assert.equal(L.heatLevel(1), 2);
  assert.equal(L.heatLevel(2.99), 2);
  assert.equal(L.heatLevel(3), 3);
  assert.equal(L.heatLevel(5), 4);
});

// ---------- Streak ----------

test('streak: today has entries', () => {
  const entries = [entry('2026-10-14', 1), entry('2026-10-13', 1), entry('2026-10-12', 1)];
  assert.equal(L.calcStreak(entries, '2026-10-14'), 3);
});

test('streak: today empty but yesterday logged keeps the streak', () => {
  const entries = [entry('2026-10-13', 1), entry('2026-10-12', 1)];
  assert.equal(L.calcStreak(entries, '2026-10-14'), 2);
});

test('streak: a gap ends the streak', () => {
  const entries = [entry('2026-10-14', 1), entry('2026-10-12', 1), entry('2026-10-11', 1)];
  assert.equal(L.calcStreak(entries, '2026-10-14'), 1);
  assert.equal(L.calcStreak([entry('2026-10-12', 1)], '2026-10-14'), 0);
});

test('streak: across a month boundary and with a goal filter', () => {
  const entries = [
    entry('2026-10-02', 1), entry('2026-10-01', 1), entry('2026-09-30', 1),
    entry('2026-09-29', 1, { goalId: 'g2' }),
  ];
  assert.equal(L.calcStreak(entries, '2026-10-02'), 4);
  assert.equal(L.calcStreak(entries, '2026-10-02', 'g1'), 3);
});

test('streak: empty data', () => {
  assert.equal(L.calcStreak([], '2026-10-14'), 0);
});

// ---------- Month grid ----------

function checkGrid(year, month0, expectedLead) {
  const weeks = L.monthGrid(year, month0);
  const cells = weeks.flat();
  weeks.forEach((w) => assert.equal(w.length, 7));
  // Every row starts on a Monday
  weeks.forEach((w) => assert.equal(L.parseISODate(w[0].date).getDay(), 1));
  // Leading days are from the previous month
  const lead = cells.findIndex((c) => c.inMonth);
  assert.equal(lead, expectedLead, `lead for ${year}-${month0 + 1}`);
  assert.equal(cells[lead].day, 1);
  // All days of the month are present, in order
  const inMonth = cells.filter((c) => c.inMonth);
  assert.equal(inMonth.length, L.daysInMonth(year, month0));
  inMonth.forEach((c, i) => assert.equal(c.day, i + 1));
  // Trailing days fill the last week only
  const trail = cells.length - lead - inMonth.length;
  assert.ok(trail >= 0 && trail < 7);
  assert.ok(cells.slice(lead + inMonth.length).every((c) => !c.inMonth));
  return weeks;
}

test('monthGrid: Monday-start for months starting on each weekday', () => {
  checkGrid(2026, 5, 0);  // Jun 2026 starts Monday
  checkGrid(2026, 8, 1);  // Sep 2026 starts Tuesday
  checkGrid(2026, 3, 2);  // Apr 2026 starts Wednesday
  checkGrid(2026, 9, 3);  // Oct 2026 starts Thursday
  checkGrid(2026, 4, 4);  // May 2026 starts Friday
  checkGrid(2026, 7, 5);  // Aug 2026 starts Saturday
  checkGrid(2026, 1, 6);  // Feb 2026 starts Sunday
});

test('monthGrid: October 2026 details', () => {
  const weeks = checkGrid(2026, 9, 3);
  assert.equal(weeks.length, 5);
  assert.deepEqual(weeks[0].slice(0, 3).map((c) => c.date), ['2026-09-28', '2026-09-29', '2026-09-30']);
  assert.equal(weeks[4][6].date, '2026-11-01');
});

test('monthGrid: leap-year February and a 4-row month', () => {
  const leap = checkGrid(2028, 1, 1); // Feb 2028 starts Tuesday, 29 days
  assert.equal(leap.flat().filter((c) => c.inMonth).length, 29);
  const feb2027 = checkGrid(2027, 1, 0); // starts Monday, 28 days: exactly 4 rows
  assert.equal(feb2027.length, 4);
  const aug2026 = checkGrid(2026, 7, 5); // starts Saturday, 31 days: 6 rows
  assert.equal(aug2026.length, 6);
});

// ---------- Validation ----------

test('validateEntry accepts good input and trims the description', () => {
  const r = L.validateEntry({ date: '2026-10-14', hours: '2.5', description: '  Probability drills  ' });
  assert.ok(r.ok);
  assert.deepEqual(r.value, { date: '2026-10-14', hours: 2.5, description: 'Probability drills', subgoalId: null });
  assert.ok(L.validateEntry({ date: '2026-10-14', hours: 24, description: 'x' }).ok);
  assert.ok(L.validateEntry({ date: '2026-10-14', hours: 0.25, description: 'x' }).ok);
});

test('validateEntry rejects empty descriptions', () => {
  for (const description of ['', '   ', '\n\t', undefined]) {
    const r = L.validateEntry({ date: '2026-10-14', hours: 1, description });
    assert.ok(!r.ok);
    assert.ok(r.errors.description);
  }
});

test('validateEntry rejects bad hours', () => {
  for (const hours of [0, '0', -1, '-0.5', 24.01, 25, NaN, '', '  ', 'abc', undefined, null, Infinity]) {
    const r = L.validateEntry({ date: '2026-10-14', hours, description: 'x' });
    assert.ok(!r.ok, `hours=${String(hours)} should be rejected`);
    assert.ok(r.errors.hours);
  }
});

test('validateEntry rejects bad dates', () => {
  assert.ok(L.validateEntry({ date: '', hours: 1, description: 'x' }).errors.date);
  assert.ok(L.validateEntry({ date: '2026-02-30', hours: 1, description: 'x' }).errors.date);
});

test('validateGoalName', () => {
  assert.ok(!L.validateGoalName('').ok);
  assert.ok(!L.validateGoalName('   ').ok);
  assert.ok(!L.validateGoalName('x'.repeat(121)).ok);
  assert.deepEqual(L.validateGoalName('  Get an HFT internship '), { ok: true, value: 'Get an HFT internship' });
});

test('validateData accepts a good file and rejects bad shapes', () => {
  const good = {
    version: 1,
    goals: [{ id: 'g1', name: 'Goal', createdAt: '2026-10-14', archived: false }],
    entries: [{ id: 'e1', goalId: 'g1', date: '2026-10-14', hours: 2.5, description: 'x', createdAt: '2026-10-14T04:35:00.000Z' }],
  };
  const r = L.validateData(good);
  assert.ok(r.ok);
  // Older files are upgraded: same goals/entries, plus empty problems, default limits, and schedules.
  assert.deepEqual(r.data, {
    version: 5,
    goals: [{ ...good.goals[0], subgoals: [], linkedTracks: [] }],
    entries: [{ ...good.entries[0], subgoalId: null, windowId: null }],
    problems: [],
    limits: L.defaultLimits(),
    schedules: [],
  });

  assert.ok(!L.validateData(null).ok);
  assert.ok(!L.validateData([]).ok);
  assert.ok(!L.validateData({ goals: [] }).ok);
  assert.ok(!L.validateData({ ...good, entries: [{ ...good.entries[0], goalId: 'missing' }] }).ok);
  assert.ok(!L.validateData({ ...good, entries: [{ ...good.entries[0], hours: 0 }] }).ok);
  assert.ok(!L.validateData({ ...good, entries: [{ ...good.entries[0], date: '2026-10-14T00:00:00Z' }] }).ok);
  assert.ok(!L.validateData({ ...good, goals: [good.goals[0], good.goals[0]] }).ok);
});

// ---------- Practice tracks ----------

function problem(trackId, levelId, minutes, date = '2026-10-14', extra = {}) {
  return { id: `p_${Math.random()}`, trackId, levelId, name: 'Two Sum', minutes, date, createdAt: '', ...extra };
}

test('tracks: LeetCode and USACO levels', () => {
  assert.deepEqual(L.TRACKS.map((t) => t.id), ['leetcode', 'usaco']);
  assert.deepEqual(L.getTrack('leetcode').levels.map((l) => l.name), ['Easy', 'Medium', 'Hard']);
  assert.deepEqual(L.getTrack('usaco').levels.map((l) => l.name), ['Bronze', 'Silver', 'Gold', 'Platinum']);
  assert.equal(L.getLevel('leetcode', 'gold'), null);
  assert.equal(L.getLevel('nope', 'easy'), null);
  assert.equal(L.defaultLimits().leetcode.medium, 25);
});

test('normalizeLimits keeps valid values and fills the rest', () => {
  const n = L.normalizeLimits({ leetcode: { medium: 30, hard: -5, easy: 'x' }, usaco: null, other: { a: 1 } });
  assert.equal(n.leetcode.medium, 30);
  assert.equal(n.leetcode.hard, 45);
  assert.equal(n.leetcode.easy, 15);
  assert.deepEqual(n.usaco, L.defaultLimits().usaco);
  assert.equal(n.other, undefined);
  assert.deepEqual(L.normalizeLimits(undefined), L.defaultLimits());
});

test('isOverLimit: strictly above the limit is over', () => {
  const limits = L.defaultLimits(); // medium 25
  assert.equal(L.isOverLimit(problem('leetcode', 'medium', 30), limits), true);
  assert.equal(L.isOverLimit(problem('leetcode', 'medium', 25), limits), false);
  assert.equal(L.isOverLimit(problem('leetcode', 'medium', 10), limits), false);
  limits.leetcode.medium = 35;
  assert.equal(L.isOverLimit(problem('leetcode', 'medium', 30), limits), false);
});

test('trackStats counts per track and level', () => {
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
  assert.equal(s.count, 5);
  assert.equal(s.over, 2);
  assert.equal(s.within, 3);
  assert.deepEqual(s.levels.easy, { count: 2, over: 1, median: 15 });
  assert.deepEqual(s.levels.medium, { count: 3, over: 1, median: 22 });
  assert.deepEqual(s.levels.hard, { count: 0, over: 0, median: 0 });
  assert.equal(L.trackStats(ps, 'usaco', limits).levels.bronze.over, 1);
});

test('chronological: oldest first, ties by createdAt', () => {
  const ps = [
    problem('leetcode', 'easy', 1, '2026-10-14', { id: 'c', createdAt: '2026-10-14T05:00:00Z' }),
    problem('leetcode', 'easy', 1, '2026-10-01', { id: 'a' }),
    problem('leetcode', 'easy', 1, '2026-10-14', { id: 'b', createdAt: '2026-10-14T01:00:00Z' }),
  ];
  assert.deepEqual(L.chronological(ps).map((p) => p.id), ['a', 'b', 'c']);
});

test('niceScale gives round ticks from 0', () => {
  assert.deepEqual(L.niceScale(30, 5), { max: 30, step: 10, ticks: [0, 10, 20, 30] });
  assert.deepEqual(L.niceScale(47, 5).ticks, [0, 10, 20, 30, 40, 50]);
  assert.equal(L.niceScale(130, 5).max, 150);
  assert.deepEqual(L.niceScale(0, 5).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1]);
});

test('formatMinutes', () => {
  assert.equal(L.formatMinutes(25), '25m');
  assert.equal(L.formatMinutes(12.5), '12.5m');
  assert.equal(L.formatMinutes(60), '1h');
  assert.equal(L.formatMinutes(95), '1h 35m');
});

test('validateProblem', () => {
  const ok = L.validateProblem('leetcode', { name: ' Two Sum ', levelId: 'medium', minutes: '30', date: '2026-10-14' });
  assert.ok(ok.ok);
  assert.deepEqual(ok.value, { name: 'Two Sum', levelId: 'medium', minutes: 30, date: '2026-10-14', url: '' });

  const bad = L.validateProblem('leetcode', { name: '  ', levelId: 'gold', minutes: '0', date: '' });
  assert.ok(!bad.ok);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['date', 'levelId', 'minutes', 'name']);

  for (const minutes of ['', 'abc', -3, 1441, NaN]) {
    assert.ok(L.validateProblem('usaco', { name: 'x', levelId: 'gold', minutes, date: '2026-10-14' }).errors.minutes, `minutes=${minutes}`);
  }
});

test('validateLimit', () => {
  assert.deepEqual(L.validateLimit('25'), { ok: true, value: 25 });
  assert.ok(!L.validateLimit('0').ok);
  assert.ok(!L.validateLimit('').ok);
  assert.ok(!L.validateLimit('2000').ok);
});

test('validateData with problems', () => {
  const base = { version: 2, goals: [], entries: [], limits: { leetcode: { medium: 30 } } };
  const p = { id: 'p1', trackId: 'leetcode', levelId: 'medium', name: 'LRU Cache', minutes: 32, date: '2026-10-14', createdAt: 'x' };
  const r = L.validateData({ ...base, problems: [p] });
  assert.ok(r.ok);
  assert.deepEqual(r.data.problems, [{ ...p, url: '' }]);
  assert.equal(r.data.limits.leetcode.medium, 30);
  assert.equal(r.data.limits.leetcode.hard, 45);

  assert.ok(!L.validateData({ ...base, problems: [{ ...p, levelId: 'bronze' }] }).ok);
  assert.ok(!L.validateData({ ...base, problems: [{ ...p, minutes: 0 }] }).ok);
  assert.ok(!L.validateData({ ...base, problems: [{ ...p, name: '' }] }).ok);
  assert.ok(!L.validateData({ ...base, problems: 'nope' }).ok);
  assert.deepEqual(L.validateData(L.emptyData()).data, L.emptyData());
});

// ---------- Sub-goals & linked solves ----------

function sampleData() {
  return {
    version: 3,
    goals: [
      { id: 'g1', name: 'HFT', createdAt: '', archived: false, subgoals: [{ id: 's1', name: 'Mental maths' }, { id: 's2', name: 'Probability' }], linkedTracks: ['leetcode'] },
      { id: 'g2', name: 'Other', createdAt: '', archived: false, subgoals: [], linkedTracks: ['leetcode', 'usaco'] },
    ],
    entries: [
      { id: 'e1', goalId: 'g1', subgoalId: 's1', date: '2026-10-14', hours: 1, description: '', createdAt: '' },
      { id: 'e2', goalId: 'g1', subgoalId: 's1', date: '2026-10-13', hours: 0.5, description: 'drills', createdAt: '' },
      { id: 'e3', goalId: 'g1', subgoalId: null, date: '2026-10-13', hours: 2, description: 'CV', createdAt: '' },
      { id: 'e4', goalId: 'g2', subgoalId: null, date: '2026-10-14', hours: 3, description: 'x', createdAt: '' },
    ],
    problems: [
      { id: 'p1', trackId: 'leetcode', levelId: 'medium', name: 'A', minutes: 30, date: '2026-10-14', createdAt: '' },
      { id: 'p2', trackId: 'leetcode', levelId: 'easy', name: 'B', minutes: 15, date: '2026-10-12', createdAt: '' },
      { id: 'p3', trackId: 'usaco', levelId: 'gold', name: 'C', minutes: 90, date: '2026-10-14', createdAt: '' },
    ],
    limits: L.defaultLimits(),
  };
}

test('validateEntry: description optional only with a sub-goal', () => {
  const withSub = L.validateEntry({ date: '2026-10-14', hours: '1', description: '  ', subgoalId: 's1' });
  assert.ok(withSub.ok);
  assert.deepEqual(withSub.value, { date: '2026-10-14', hours: 1, description: '', subgoalId: 's1' });
  assert.ok(!L.validateEntry({ date: '2026-10-14', hours: '1', description: '', subgoalId: '' }).ok);
  assert.ok(!L.validateEntry({ date: '2026-10-14', hours: '1', description: '' }).ok);
  assert.equal(L.validateEntry({ date: '2026-10-14', hours: '1', description: 'did stuff', subgoalId: 's1' }).value.description, 'did stuff');
});

test('subgoalTotals splits hours by sub-goal and direct entries', () => {
  const d = sampleData();
  const t = L.subgoalTotals(d.entries, d.goals[0]);
  assert.deepEqual(t.subs.map((s) => [s.subgoal.name, s.hours, s.sessions]), [['Mental maths', 1.5, 2], ['Probability', 0, 0]]);
  assert.deepEqual(t.general, { hours: 2, sessions: 1 });
});

test('goalSummary adds linked solves only for linked tracks', () => {
  const d = sampleData();
  const g1 = L.goalSummary(d, d.goals[0]);
  assert.equal(g1.entryHours, 3.5);
  assert.deepEqual(g1.linked, [{ trackId: 'leetcode', hours: 0.75, count: 2, lastDate: '2026-10-14' }]);
  assert.equal(g1.hours, 4.25);
  assert.equal(g1.sessions, 5);
  assert.equal(g1.lastDate, '2026-10-14');

  d.goals[0].linkedTracks = [];
  const off = L.goalSummary(d, d.goals[0]);
  assert.equal(off.hours, 3.5);
  assert.equal(off.sessions, 3);
  assert.deepEqual(off.linked, []);

  const g2 = L.goalSummary(d, d.goals[1]);
  assert.equal(g2.hours, 3 + 0.75 + 1.5);
});

test('timeItems: all goals counts each solve once', () => {
  const d = sampleData();
  const all = L.dailyTotals(L.timeItems(d, null));
  // 14th: e1 1h + e4 3h + p1 0.5h + p3 1.5h (p1 linked by both goals, counted once)
  assert.deepEqual(all, { '2026-10-14': 6, '2026-10-13': 2.5, '2026-10-12': 0.25 });

  const g1 = L.dailyTotals(L.timeItems(d, 'g1'));
  assert.deepEqual(g1, { '2026-10-14': 1.5, '2026-10-13': 2.5, '2026-10-12': 0.25 });

  d.goals.forEach((g) => { g.linkedTracks = []; });
  assert.deepEqual(L.dailyTotals(L.timeItems(d, null)), { '2026-10-14': 4, '2026-10-13': 2.5 });
  assert.equal(L.calcStreak(L.timeItems(sampleData(), null), '2026-10-14'), 3);
});

test('timeItems: narrows a goal to one sub-goal, direct hours or a linked track', () => {
  const d = sampleData();
  const before = JSON.stringify(d);
  const totals = (goalId, part) => L.dailyTotals(L.timeItems(d, goalId, part));

  assert.deepEqual(totals('g1', 'sub:s1'), { '2026-10-14': 1, '2026-10-13': 0.5 });
  assert.deepEqual(totals('g1', 'sub:s2'), {});
  assert.deepEqual(totals('g1', 'direct'), { '2026-10-13': 2 });
  assert.deepEqual(totals('g1', 'track:leetcode'), { '2026-10-14': 0.5, '2026-10-12': 0.25 });
  assert.deepEqual(totals('g1', 'track:usaco'), {}); // not linked to g1
  assert.deepEqual(totals('g2', 'track:usaco'), { '2026-10-14': 1.5 });

  // No part, or a part without a goal, behaves exactly as before.
  assert.deepEqual(totals('g1', ''), totals('g1'));
  assert.deepEqual(totals(null, 'sub:s1'), totals(null));

  // Filtering never changes the data.
  assert.equal(JSON.stringify(d), before);
});

test('validateSubgoalName rejects blanks and duplicates', () => {
  const goal = sampleData().goals[0];
  assert.equal(L.validateSubgoalName('  ', goal).error, 'Give the sub-goal a name.');
  assert.ok(!L.validateSubgoalName('mental MATHS', goal).ok);
  assert.ok(L.validateSubgoalName('Mental maths', goal, 's1').ok); // renaming itself
  assert.deepEqual(L.validateSubgoalName(' Leetcode ', goal), { ok: true, value: 'Leetcode' });
});

test('validateData keeps sub-goals and links, drops unknown references', () => {
  const d = sampleData();
  d.goals[0].linkedTracks = ['leetcode', 'codeforces', 'leetcode'];
  d.entries[2].subgoalId = 'gone';
  const r = L.validateData(d);
  assert.ok(r.ok);
  assert.deepEqual(r.data.goals[0].subgoals, d.goals[0].subgoals);
  assert.deepEqual(r.data.goals[0].linkedTracks, ['leetcode']);
  assert.equal(r.data.entries[0].subgoalId, 's1');
  assert.equal(r.data.entries[2].subgoalId, null);
  assert.equal(r.data.version, 5);

  assert.ok(!L.validateData({ ...d, goals: [{ ...d.goals[0], subgoals: 'x' }, d.goals[1]] }).ok);
  assert.ok(!L.validateData({ ...d, goals: [{ ...d.goals[0], subgoals: [{ id: 'a', name: 'x' }, { id: 'a', name: 'y' }] }, d.goals[1]] }).ok);
});

// ---------- Problem catalog ----------

const Catalog = require('../src/catalog.js');
const LC = [
  { id: 1, t: 'Two Sum', s: 'two-sum', d: 'easy', p: 0 },
  { id: 14, t: 'Longest Common Prefix', s: 'longest-common-prefix', d: 'easy', p: 0 },
  { id: 146, t: 'LRU Cache', s: 'lru-cache', d: 'medium', p: 0 },
  { id: 167, t: 'Two Sum II - Input Array Is Sorted', s: 'two-sum-ii-input-array-is-sorted', d: 'medium', p: 0 },
  { id: 1460, t: 'Make Two Arrays Equal by Reversing Subarrays', s: 'make-two-arrays-equal', d: 'easy', p: 0 },
  { id: 2096, t: 'Step-By-Step Directions From a Binary Tree Node to Another', s: 'step-by-step', d: 'medium', p: 0 },
];
const US = [
  { id: 1347, t: 'Candy Cane Feast', c: '2023 December', d: 'bronze' },
  { id: 1348, t: 'Cowntact Tracing 2', c: '2023 December', d: 'bronze' },
  { id: 567, t: 'Fence Painting', c: '2015 December', d: 'bronze' },
];

test('searchCatalog: numbers', () => {
  assert.deepEqual(L.searchCatalog('leetcode', LC, '146').map((p) => p.id), [146, 1460]);
  assert.deepEqual(L.searchCatalog('leetcode', LC, '14.').map((p) => p.id), [14, 146, 1460]);
  assert.deepEqual(L.searchCatalog('leetcode', LC, '1').map((p) => p.id)[0], 1);
  assert.deepEqual(L.searchCatalog('usaco', US, '1347').map((p) => p.id), [1347]);
});

test('searchCatalog: titles rank prefix before word before substring', () => {
  assert.deepEqual(L.searchCatalog('leetcode', LC, 'two sum').map((p) => p.id), [1, 167]);
  assert.deepEqual(L.searchCatalog('leetcode', LC, 'TWO').map((p) => p.id), [1, 167, 1460]);
  assert.deepEqual(L.searchCatalog('leetcode', LC, 'lru').map((p) => p.id), [146]);
  assert.deepEqual(L.searchCatalog('leetcode', LC, 'cache').map((p) => p.id), [146]);
  assert.deepEqual(L.searchCatalog('leetcode', LC, 'ache').map((p) => p.id), [146]);
  assert.deepEqual(L.searchCatalog('usaco', US, 'cow').map((p) => p.id), [1348]);
  assert.deepEqual(L.searchCatalog('usaco', US, '2015 dec').map((p) => p.id), [567]);
  assert.deepEqual(L.searchCatalog('leetcode', LC, '   '), []);
  assert.deepEqual(L.searchCatalog('leetcode', LC, 'zzz'), []);
  assert.equal(L.searchCatalog('leetcode', LC, 'e', 2).length, 2);
});

test('catalog labels and links', () => {
  assert.equal(L.catalogLabel('leetcode', LC[2]), '146. LRU Cache');
  assert.equal(L.catalogUrl('leetcode', LC[2]), 'https://leetcode.com/problems/lru-cache/');
  assert.equal(L.catalogLabel('usaco', US[0]), 'Candy Cane Feast (2023 December)');
  assert.equal(L.catalogUrl('usaco', US[0]), 'https://usaco.org/index.php?page=viewproblem2&cpid=1347');
});

test('validateProblem: optional link must be http(s)', () => {
  const base = { name: 'x', levelId: 'easy', minutes: '5', date: '2026-10-14' };
  assert.equal(L.validateProblem('leetcode', { ...base, url: '' }).value.url, '');
  assert.equal(L.validateProblem('leetcode', { ...base, url: ' https://leetcode.com/problems/two-sum/ ' }).value.url, 'https://leetcode.com/problems/two-sum/');
  for (const url of ['leetcode.com/problems/x', 'javascript:alert(1)', 'file:///c:/x', 'ftp://x']) {
    assert.equal(L.validateProblem('leetcode', { ...base, url }).errors.url, 'Enter a full link starting with https://', url);
  }
});

test('validateData keeps good links and drops unsafe ones', () => {
  const p = { id: 'p1', trackId: 'leetcode', levelId: 'easy', name: 'Two Sum', minutes: 5, date: '2026-10-14', createdAt: '' };
  const r = L.validateData({ goals: [], entries: [], problems: [{ ...p, url: 'https://leetcode.com/problems/two-sum/' }, { ...p, id: 'p2', url: 'javascript:alert(1)' }] });
  assert.ok(r.ok);
  assert.deepEqual(r.data.problems.map((x) => x.url), ['https://leetcode.com/problems/two-sum/', '']);
});

test('Catalog.normalizeLeetcode', () => {
  const raw = { stat_status_pairs: [
    { stat: { frontend_question_id: 146, question__title: 'LRU Cache', question__title_slug: 'lru-cache', question__hide: false }, difficulty: { level: 2 }, paid_only: false },
    { stat: { frontend_question_id: 1, question__title: 'Two Sum', question__title_slug: 'two-sum', question__hide: false }, difficulty: { level: 1 }, paid_only: true },
    { stat: { frontend_question_id: 9, question__title: 'Hidden', question__title_slug: 'h', question__hide: true }, difficulty: { level: 1 }, paid_only: false },
    { stat: { frontend_question_id: 'x' }, difficulty: { level: 9 } },
  ] };
  assert.deepEqual(Catalog.normalizeLeetcode(raw), [
    { id: 1, t: 'Two Sum', s: 'two-sum', d: 'easy', p: 1 },
    { id: 146, t: 'LRU Cache', s: 'lru-cache', d: 'medium', p: 0 },
  ]);
  assert.throws(() => Catalog.normalizeLeetcode({}));
});

test('Catalog.normalizeUsaco', () => {
  const raw = { Gold: [['1350', '2023 December', 'Flight Routes']], Bronze: [['1347', '2023 December', 'Candy Cane Feast'], ['bad']], Other: [['1', 'x', 'y']] };
  assert.deepEqual(Catalog.normalizeUsaco(raw), [
    { id: 1347, t: 'Candy Cane Feast', c: '2023 December', d: 'bronze' },
    { id: 1350, t: 'Flight Routes', c: '2023 December', d: 'gold' },
  ]);
});

// ---------- Weekly schedule ----------

test('isoWeekday is Monday = 0', () => {
  assert.equal(L.isoWeekday('2026-10-12'), 0); // Mon
  assert.equal(L.isoWeekday('2026-10-18'), 6); // Sun
  assert.equal(L.isoWeekday('2026-10-14'), 2); // Wed
});

test('windowHours and 24:00 end', () => {
  assert.equal(L.windowHours('09:00', '11:00'), 2);
  assert.equal(L.windowHours('19:00', '21:30'), 2.5);
  assert.equal(L.windowHours('23:00', '24:00'), 1);
  assert.equal(L.windowHours('11:00', '09:00'), 0);
  assert.equal(L.parseTimeMinutes('24:00'), null);
  assert.equal(L.parseTimeMinutes('24:00', { allowMidnight: true }), 1440);
});

test('validateWindow and overlap', () => {
  const ok = L.validateWindow({ weekday: 0, start: '09:00', end: '11:00' });
  assert.ok(ok.ok);
  assert.equal(ok.value.hours, 2);
  assert.ok(!L.validateWindow({ weekday: 0, start: '11:00', end: '11:00' }).ok);
  assert.ok(!L.validateWindow({ weekday: 7, start: '09:00', end: '11:00' }).ok);
  const a = { weekday: 0, start: '09:00', end: '11:00' };
  const b = { weekday: 0, start: '10:00', end: '12:00' };
  const c = { weekday: 1, start: '10:00', end: '12:00' };
  const d = { weekday: 0, start: '11:00', end: '12:00' };
  assert.ok(L.windowsOverlap(a, b));
  assert.ok(!L.windowsOverlap(a, c));
  assert.ok(!L.windowsOverlap(a, d)); // touching is fine
  assert.ok(L.windowConflicts([a], b));
  assert.ok(!L.windowConflicts([a], d));
});

test('validateWeeklyHours', () => {
  assert.deepEqual(L.validateWeeklyHours('10'), { ok: true, value: 10 });
  assert.ok(!L.validateWeeklyHours(0).ok);
  assert.ok(!L.validateWeeklyHours(169).ok);
  assert.ok(!L.validateWeeklyHours('').ok);
  // Optional: blank means no target (hours follow the schedule).
  assert.deepEqual(L.validateWeeklyHours('', { optional: true }), { ok: true, value: null });
  assert.deepEqual(L.validateWeeklyHours(null, { optional: true }), { ok: true, value: null });
  assert.ok(!L.validateWeeklyHours('0', { optional: true }).ok);
});

test('a plan with no target uses the hours it has scheduled', () => {
  const auto = {
    id: 's1', goalId: 'g1', weeklyHours: null,
    windows: [
      { id: 'w1', weekday: 0, start: '10:00', end: '13:00' },
      { id: 'w2', weekday: 2, start: '10:00', end: '13:00' },
    ],
  };
  assert.ok(L.isAutoTarget(auto));
  assert.equal(L.effectiveWeeklyHours(auto), 6);
  assert.equal(L.effectiveWeeklyHours({ ...auto, weeklyHours: 10 }), 10);

  const data = { goals: [{ id: 'g1', name: 'A' }], entries: [], schedules: [auto] };
  assert.equal(L.plannedMonthSummary(data, 2026, 9).weeklyHours, 6);

  // Saved and loaded without a target.
  const r = L.validateData(data);
  assert.ok(r.ok);
  assert.equal(r.data.schedules[0].weeklyHours, null);
  const { weeklyHours, ...noField } = auto;
  assert.equal(L.validateData({ ...data, schedules: [noField] }).data.schedules[0].weeklyHours, null);
  assert.ok(!L.validateData({ ...data, schedules: [{ ...auto, weeklyHours: -1 }] }).ok);
});

test('plannedItems expands the weekly template onto a date', () => {
  const data = {
    goals: [{ id: 'g1', name: 'A' }, { id: 'g2', name: 'B' }],
    schedules: [
      {
        id: 's1', goalId: 'g1', weeklyHours: 10,
        windows: [
          { id: 'w1', weekday: 0, start: '09:00', end: '11:00' },
          { id: 'w2', weekday: 2, start: '19:00', end: '21:00' },
        ],
      },
      {
        id: 's2', goalId: 'g2', weeklyHours: 4,
        windows: [{ id: 'w3', weekday: 0, start: '07:00', end: '08:00' }],
      },
    ],
  };
  const mon = L.plannedItems(data, '2026-10-12'); // Monday
  assert.deepEqual(mon.map((it) => it.id), ['w3', 'w1']); // sorted by start
  assert.equal(L.plannedHoursOn(data, '2026-10-12'), 3);
  assert.equal(L.plannedHoursOn(data, '2026-10-12', 'g1'), 2);
  assert.equal(L.plannedHoursOn(data, '2026-10-13'), 0); // Tuesday
  assert.equal(L.plannedHoursOn(data, '2026-10-14'), 2); // Wednesday
  assert.deepEqual(L.plannedDailyTotals(data), { 0: 3, 2: 2 });
  assert.deepEqual(L.plannedDailyTotals(data, 'g1'), { 0: 2, 2: 2 });
});

test('plannedMonthSummary counts in-month days only', () => {
  const data = {
    goals: [{ id: 'g1', name: 'A' }],
    schedules: [{
      id: 's1', goalId: 'g1', weeklyHours: 10,
      windows: [{ id: 'w1', weekday: 0, start: '09:00', end: '11:00' }],
    }],
  };
  // October 2026 has 4 Mondays: 5, 12, 19, 26
  const s = L.plannedMonthSummary(data, 2026, 9);
  assert.equal(s.hours, 8);
  assert.equal(s.daysPlanned, 4);
  assert.equal(s.weeklyHours, 10);
});

test('validateData upgrades missing schedules and drops plans for missing goals', () => {
  const r = L.validateData({
    goals: [{ id: 'g1', name: 'A' }],
    entries: [],
    schedules: [
      { id: 's1', goalId: 'g1', weeklyHours: 6, windows: [{ id: 'w1', weekday: 1, start: '08:00', end: '10:00' }] },
      { id: 's2', goalId: 'gone', weeklyHours: 2, windows: [] },
    ],
  });
  assert.ok(r.ok);
  assert.equal(r.data.version, 5);
  assert.equal(r.data.schedules.length, 1);
  assert.equal(r.data.schedules[0].goalId, 'g1');
  assert.equal(r.data.schedules[0].weeklyHours, 6);
});

test('validateData rejects overlapping windows and duplicate goal plans', () => {
  const base = {
    goals: [{ id: 'g1', name: 'A' }],
    entries: [],
    schedules: [{
      id: 's1', goalId: 'g1', weeklyHours: 4,
      windows: [
        { id: 'w1', weekday: 0, start: '09:00', end: '11:00' },
        { id: 'w2', weekday: 0, start: '10:00', end: '12:00' },
      ],
    }],
  };
  assert.ok(!L.validateData(base).ok);
  const dup = {
    goals: [{ id: 'g1', name: 'A' }],
    entries: [],
    schedules: [
      { id: 's1', goalId: 'g1', weeklyHours: 1, windows: [] },
      { id: 's2', goalId: 'g1', weeklyHours: 1, windows: [] },
    ],
  };
  assert.ok(!L.validateData(dup).ok);
});

test('emptyData includes schedules', () => {
  assert.deepEqual(L.emptyData().schedules, []);
  assert.equal(L.emptyData().version, 5);
});

test('bundled catalog snapshot is complete and valid', () => {
  const cat = require('../src/data/catalog.json');
  assert.ok(Catalog.isValidCatalog(cat));
  assert.deepEqual(cat.leetcode.find((p) => p.id === 146), { id: 146, t: 'LRU Cache', s: 'lru-cache', d: 'medium', p: 0 });
  assert.equal(cat.usaco.find((p) => p.id === 1347).d, 'bronze');
  for (const p of cat.leetcode) assert.ok(L.getLevel('leetcode', p.d), `bad level ${p.id}`);
  for (const p of cat.usaco) assert.ok(L.getLevel('usaco', p.d), `bad level ${p.id}`);
});

test('formatClock12 and formatTimeRange', () => {
  assert.equal(L.formatClock12('13:30'), '1:30pm');
  assert.equal(L.formatClock12('16:00'), '4pm');
  assert.equal(L.formatClock12('00:00'), '12am');
  assert.equal(L.formatClock12('12:15'), '12:15pm');
  assert.equal(L.formatClock12('24:00'), '12am');
  assert.equal(L.formatTimeRange('13:00', '16:30'), '1–4:30pm');
  assert.equal(L.formatTimeRange('11:00', '13:00'), '11am–1pm');
  assert.equal(L.formatTimeRange('22:00', '24:00'), '10pm–12am');
});

test('adjustWindow keeps the window valid', () => {
  const w = { start: '13:30', end: '16:00' };
  assert.deepEqual(L.adjustWindow(w, 'start', '13:00'), { start: '13:00', end: '16:00' });
  assert.deepEqual(L.adjustWindow(w, 'start', '14:00'), { start: '14:00', end: '16:00' });
  // Start moved past the end: keeps the 2.5h length.
  assert.deepEqual(L.adjustWindow(w, 'start', '17:00'), { start: '17:00', end: '19:30' });
  assert.deepEqual(L.adjustWindow(w, 'start', '23:00'), { start: '23:00', end: '24:00' });
  assert.deepEqual(L.adjustWindow(w, 'end', '17:00'), { start: '13:30', end: '17:00' });
  // End moved before the start: start pulled back.
  assert.deepEqual(L.adjustWindow(w, 'end', '12:00'), { start: '09:30', end: '12:00' });
  assert.deepEqual(L.adjustWindow(w, 'end', '01:00'), { start: '00:00', end: '01:00' });
  assert.equal(L.adjustWindow(w, 'start', '25:00'), null);
  assert.equal(L.adjustWindow(w, 'end', '00:00'), null);
});

test('swapWeekdays swaps two days across every plan', () => {
  const schedules = [
    { id: 's1', goalId: 'g1', weeklyHours: null, windows: [
      { id: 'w1', weekday: 0, start: '13:00', end: '16:00' },
      { id: 'w2', weekday: 2, start: '09:00', end: '10:00' },
      { id: 'w3', weekday: 4, start: '09:00', end: '10:00' },
    ] },
    { id: 's2', goalId: 'g2', weeklyHours: 5, windows: [{ id: 'w4', weekday: 2, start: '07:00', end: '08:00' }] },
  ];
  const out = L.swapWeekdays(schedules, 0, 2);
  assert.deepEqual(out[0].windows.map((w) => w.weekday), [2, 0, 4]);
  assert.deepEqual(out[1].windows.map((w) => w.weekday), [0]);
  assert.equal(out[1].weeklyHours, 5);
  // Original untouched; swapping back restores it.
  assert.equal(schedules[0].windows[0].weekday, 0);
  assert.deepEqual(L.swapWeekdays(out, 0, 2), schedules);
});

test('breaks inside a window', () => {
  const win = { start: '13:00', end: '16:30', breaks: [] };
  // Fit inside, sorted, no edges, no overlaps.
  assert.deepEqual(
    L.validateBreaks(win, [{ start: '15:00', minutes: 10 }, { start: '14:00', minutes: 5 }]).value,
    [{ start: '14:00', minutes: 5 }, { start: '15:00', minutes: 10 }],
  );
  assert.ok(!L.validateBreaks(win, [{ start: '13:00', minutes: 10 }]).ok);
  assert.ok(!L.validateBreaks(win, [{ start: '16:25', minutes: 5 }]).ok);
  assert.ok(!L.validateBreaks(win, [{ start: '14:00', minutes: 10 }, { start: '14:05', minutes: 5 }]).ok);
  assert.ok(!L.validateBreaks(win, [{ start: '14:02', minutes: 5 }]).ok);
  assert.ok(!L.validateBreaks(win, [{ start: '14:00', minutes: 7 }]).ok);

  // Study time drops by the break minutes.
  const withBreaks = { ...win, breaks: [{ start: '14:00', minutes: 10 }, { start: '15:00', minutes: 10 }] };
  assert.equal(L.breakMinutes(withBreaks), 20);
  assert.equal(L.formatDuration(L.windowStudyHours(withBreaks)), '3h 10m');
  assert.equal(L.formatDuration(2), '2h');
  assert.equal(L.formatDuration(0.5), '30m');
  assert.equal(L.placedHours({ windows: [withBreaks] }), L.windowStudyHours(withBreaks));

  // Suggestions land on the hour marks, then anywhere free.
  assert.deepEqual(L.suggestBreak(win), { start: '14:00', minutes: 10 });
  assert.deepEqual(L.suggestBreak(withBreaks), { start: '16:00', minutes: 10 });
  assert.equal(L.suggestBreak({ start: '13:00', end: '13:15', breaks: [{ start: '13:05', minutes: 5 }] }), null);

  // Shrinking the window drops breaks that no longer fit.
  assert.deepEqual(L.fitBreaks({ start: '13:00', end: '14:30' }, withBreaks.breaks), [{ start: '14:00', minutes: 10 }]);

  assert.equal(L.breakStartChoices({ start: '13:00', end: '13:30' }).join(','), '13:05,13:10,13:15,13:20');

  // A window that slides keeps its breaks in the same place within it.
  assert.deepEqual(
    L.moveBreaks({ start: '13:00', end: '16:30' }, { start: '17:00', end: '20:30' }, withBreaks.breaks),
    [{ start: '18:00', minutes: 10 }, { start: '19:00', minutes: 10 }],
  );
  // Just extending the end leaves them alone.
  assert.deepEqual(
    L.moveBreaks({ start: '13:00', end: '16:30' }, { start: '13:00', end: '17:00' }, withBreaks.breaks),
    withBreaks.breaks,
  );
});

test('validateData keeps breaks and rejects bad ones', () => {
  const data = {
    goals: [{ id: 'g1', name: 'A' }], entries: [],
    schedules: [{ id: 's1', goalId: 'g1', weeklyHours: null, windows: [
      { id: 'w1', weekday: 0, start: '13:00', end: '15:00', breaks: [{ start: '14:00', minutes: 10 }] },
      { id: 'w2', weekday: 1, start: '13:00', end: '15:00' },
    ] }],
  };
  const r = L.validateData(data);
  assert.ok(r.ok);
  assert.deepEqual(r.data.schedules[0].windows[0].breaks, [{ start: '14:00', minutes: 10 }]);
  assert.deepEqual(r.data.schedules[0].windows[1].breaks, []);
  const bad = structuredClone(data);
  bad.schedules[0].windows[0].breaks = [{ start: '16:00', minutes: 10 }];
  assert.ok(!L.validateData(bad).ok);
});

test('shiftWindow moves start, end and breaks together', () => {
  const win = { start: '13:00', end: '16:30', breaks: [{ start: '14:00', minutes: 10 }, { start: '15:05', minutes: 5 }] };
  assert.deepEqual(L.shiftWindow(win, 90), {
    start: '14:30', end: '18:00', breaks: [{ start: '15:30', minutes: 10 }, { start: '16:35', minutes: 5 }],
  });
  assert.deepEqual(L.shiftWindow(win, -60), {
    start: '12:00', end: '15:30', breaks: [{ start: '13:00', minutes: 10 }, { start: '14:05', minutes: 5 }],
  });
  // Up to the edges of the day, not past them.
  assert.equal(L.shiftWindow(win, 450).end, '24:00');
  assert.equal(L.shiftWindow(win, 465), null);
  assert.equal(L.shiftWindow(win, -780).start, '00:00');
  assert.equal(L.shiftWindow(win, -795), null);
  assert.equal(L.shiftWindow(win, 10), null);
  assert.deepEqual(L.shiftWindow({ start: '09:00', end: '10:00' }, 15), { start: '09:15', end: '10:15', breaks: [] });
  // Shifted breaks still validate against the shifted window.
  const moved = L.shiftWindow(win, 90);
  assert.ok(L.validateBreaks(moved, moved.breaks).ok);

  assert.equal(L.formatOffset(-90), '-1h 30m');
  assert.equal(L.formatOffset(45), '+45m');
  assert.equal(L.formatOffset(120), '+2h');
});

test('OR options on a window', () => {
  const data = {
    goals: [{ id: 'g1', name: 'Maths' }, { id: 'g2', name: 'Gym' }, { id: 'g3', name: 'Cooking' }],
    entries: [],
    schedules: [{
      id: 's1', goalId: 'g1', weeklyHours: null,
      windows: [
        { id: 'w1', weekday: 0, start: '14:00', end: '15:00', options: ['g2'] },
        { id: 'w2', weekday: 0, start: '16:00', end: '17:00' },
      ],
    }],
  };
  const mon = '2026-10-12';
  const all = L.plannedItems(data, mon);
  assert.deepEqual(all.map((it) => [it.id, it.options, it.optional]), [['w1', ['g2'], false], ['w2', [], false]]);
  // Hours count once, for the window's own goal.
  assert.equal(L.plannedHoursOn(data, mon), 2);
  assert.equal(L.plannedHoursOn(data, mon, 'g1'), 2);
  // Filtering to an OR goal shows the block but doesn't count its hours.
  const gym = L.plannedItems(data, mon, 'g2');
  assert.deepEqual(gym.map((it) => [it.id, it.optional, it.hours]), [['w1', true, 0]]);
  assert.equal(L.plannedHoursOn(data, mon, 'g2'), 0);
  assert.deepEqual(L.plannedItems(data, mon, 'g3'), []);

  // Saved: duplicates, the window's own goal and unknown goals are dropped.
  const messy = structuredClone(data);
  messy.schedules[0].windows[0].options = ['g2', 'g2', 'g1', 'gone', 'g3'];
  const r = L.validateData(messy);
  assert.ok(r.ok);
  assert.deepEqual(r.data.schedules[0].windows[0].options, ['g2', 'g3']);
  assert.deepEqual(r.data.schedules[0].windows[1].options, []);
  messy.schedules[0].windows[0].options = 'g2';
  assert.ok(!L.validateData(messy).ok);

  // Shifting and swapping keep the options.
  assert.deepEqual(L.swapWeekdays(data.schedules, 0, 1)[0].windows[0].options, ['g2']);
  assert.deepEqual({ ...data.schedules[0].windows[0], ...L.shiftWindow(data.schedules[0].windows[0], 60) }.options, ['g2']);
});

// ---------- Desktop widget ----------

function widgetData() {
  // 2026-11-30 is a Monday (weekday 0).
  return {
    goals: [
      { id: 'g1', name: 'DSA', archived: false },
      { id: 'g2', name: 'Maths', archived: false },
      { id: 'g3', name: 'Old', archived: true },
    ],
    entries: [
      { id: 'e1', goalId: 'g1', date: '2026-11-30', hours: 1.75, description: 'x', windowId: 'w1' },
      { id: 'e2', goalId: 'g1', date: '2026-11-23', hours: 2, description: 'x', windowId: 'w2' },
    ],
    problems: [],
    schedules: [
      { id: 's1', goalId: 'g1', weeklyHours: null, windows: [
        { id: 'w1', weekday: 0, start: '09:00', end: '11:00', breaks: [{ start: '10:00', minutes: 15 }], options: [] },
        { id: 'w2', weekday: 0, start: '14:00', end: '15:30', breaks: [], options: ['g2', 'g3'] },
        { id: 'w3', weekday: 1, start: '09:00', end: '10:00', breaks: [], options: [] },
      ] },
      { id: 's2', goalId: 'g3', weeklyHours: null, windows: [
        { id: 'w4', weekday: 0, start: '12:00', end: '13:00', breaks: [], options: [] },
      ] },
    ],
  };
}

test('windowEntry matches on both window and date', () => {
  const d = widgetData();
  assert.equal(L.windowEntry(d.entries, 'w1', '2026-11-30').id, 'e1');
  assert.equal(L.windowEntry(d.entries, 'w2', '2026-11-30'), null);
  assert.equal(L.windowEntry(d.entries, 'w2', '2026-11-23').id, 'e2');
});

test('widgetDay: a day of windows with breaks taken off, archived goals hidden', () => {
  const day = L.widgetDay(widgetData(), '2026-11-30');
  assert.deepEqual(day.items.map((it) => it.id), ['w1', 'w2']);
  assert.equal(day.items[0].hours, 1.75);           // 2h window minus a 15 min break
  assert.equal(day.items[0].entry.id, 'e1');
  assert.equal(day.items[1].entry, null);
  assert.deepEqual(day.items[1].options, ['g2']);   // archived OR option dropped
  assert.equal(day.planned, 3.25);
  assert.equal(day.logged, 1.75);
  assert.deepEqual(L.widgetDay(widgetData(), '2026-12-02').items, []);
});

test('windowLogEntry builds a valid entry for the window or an OR option', () => {
  const d = widgetData();
  const [w1, w2] = L.widgetDay(d, '2026-11-30').items;
  const e = L.windowLogEntry(w1);
  assert.deepEqual(e, {
    goalId: 'g1', subgoalId: null, windowId: 'w1', date: '2026-11-30', hours: 1.75,
    description: 'Planned session, 9–11am',
  });
  assert.equal(L.windowLogEntry(w2, 'g2').goalId, 'g2');
  assert.ok(L.validateEntry(e).ok);

  // windowId survives a save/load round trip.
  const saved = L.validateData({ ...d, entries: [...d.entries, { id: 'e9', ...e }] });
  assert.ok(saved.ok);
  assert.equal(saved.data.entries.find((x) => x.id === 'e9').windowId, 'w1');
});

test('plannedWeekSummary sums one repeating week, breaks taken off', () => {
  const d = widgetData();
  // Monday: 1h 45m + 1h 30m (+ 1h for the archived goal), Tuesday: 1h.
  assert.deepEqual(L.plannedWeekSummary(d), { hours: 5.25, daysPlanned: 2, weeklyHours: 5.25 });
  assert.deepEqual(L.plannedWeekSummary(d, 'g1'), { hours: 4.25, daysPlanned: 2, weeklyHours: 4.25 });
});
