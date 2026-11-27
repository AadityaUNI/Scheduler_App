// Pure helpers: dates, totals, grouping, validation. No DOM, no Node APIs.
// Loaded as a <script> in the renderer (window.Logic) and via require() in
// the main process and tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Monday-start, matching monthGrid and the calendar header.
  const WEEKDAYS_MON = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const TIME_RE = /^(\d{2}):(\d{2})$/;
  const TIME_STEP = 15;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  // ---------- Dates (always local calendar dates, never UTC) ----------

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  // Local YYYY-MM-DD for a Date. Deliberately avoids toISOString(), which is UTC.
  function toISODate(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function todayLocal(now) {
    return toISODate(now || new Date());
  }

  function isValidISODate(s) {
    if (typeof s !== 'string') return false;
    const m = ISO_RE.exec(s);
    if (!m) return false;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1) return false;
    return d <= daysInMonth(y, mo - 1);
  }

  // Parses YYYY-MM-DD as a local date. Never use new Date('YYYY-MM-DD') (UTC).
  function parseISODate(s) {
    const m = ISO_RE.exec(s);
    if (!m) throw new Error(`Invalid date: ${s}`);
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  function addDays(iso, n) {
    const d = parseISODate(iso);
    d.setDate(d.getDate() + n);
    return toISODate(d);
  }

  function daysInMonth(year, month0) {
    return new Date(year, month0 + 1, 0).getDate();
  }

  // "Wed 14 Oct 2026"
  function formatDateLong(iso) {
    const d = parseISODate(iso);
    return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  function formatMonthYear(year, month0) {
    return `${MONTHS_LONG[month0]} ${year}`;
  }

  // ---------- Hours ----------

  function roundHours(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  // 2 -> "2", 2.5 -> "2.5", 0.25 + 0.5 + 1.25 -> "2"
  function formatHours(n) {
    return String(roundHours(n));
  }

  function sumHours(entries) {
    return roundHours(entries.reduce((acc, e) => acc + Number(e.hours), 0));
  }

  // 0 = none, 1 = under 1h, 2 = 1-3h, 3 = 3-5h, 4 = 5h+
  function heatLevel(hours) {
    if (!(hours > 0)) return 0;
    if (hours < 1) return 1;
    if (hours < 3) return 2;
    if (hours < 5) return 3;
    return 4;
  }

  // ---------- Entries ----------

  // Latest date first; same date -> most recently created first.
  function compareEntries(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    const ca = a.createdAt || '', cb = b.createdAt || '';
    if (ca !== cb) return ca < cb ? 1 : -1;
    return 0;
  }

  function sortEntries(entries) {
    return entries.slice().sort(compareEntries);
  }

  function entriesForGoal(entries, goalId) {
    return sortEntries(entries.filter((e) => e.goalId === goalId));
  }

  function goalTotals(entries, goalId) {
    const own = entries.filter((e) => e.goalId === goalId);
    return { hours: sumHours(own), sessions: own.length };
  }

  function filterByGoal(entries, goalId) {
    return goalId ? entries.filter((e) => e.goalId === goalId) : entries;
  }

  // { 'YYYY-MM-DD': hours } across all goals, or a single goal when goalId is set.
  function dailyTotals(entries, goalId) {
    const out = {};
    for (const e of filterByGoal(entries, goalId)) {
      out[e.date] = roundHours((out[e.date] || 0) + Number(e.hours));
    }
    return out;
  }

  // Consecutive days with at least one entry, ending today. If today has nothing
  // yet, the streak is still alive if yesterday had something.
  function calcStreak(entries, today, goalId) {
    const totals = dailyTotals(entries, goalId);
    let day = totals[today] ? today : addDays(today, -1);
    let streak = 0;
    while (totals[day]) {
      streak++;
      day = addDays(day, -1);
    }
    return streak;
  }

  function monthSummary(entries, year, month0, goalId) {
    const prefix = `${year}-${pad2(month0 + 1)}-`;
    const inMonth = filterByGoal(entries, goalId).filter((e) => e.date.startsWith(prefix));
    const days = new Set(inMonth.map((e) => e.date));
    return { hours: sumHours(inMonth), daysWorked: days.size, sessions: inMonth.length };
  }

  // Weeks (Monday-start) covering the month. Each cell: { date, day, inMonth }.
  function monthGrid(year, month0) {
    const first = new Date(year, month0, 1);
    const lead = (first.getDay() + 6) % 7; // Mon = 0 ... Sun = 6
    const total = daysInMonth(year, month0);
    const cellCount = Math.ceil((lead + total) / 7) * 7;
    const start = new Date(year, month0, 1 - lead);
    const weeks = [];
    for (let i = 0; i < cellCount; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      if (i % 7 === 0) weeks.push([]);
      weeks[weeks.length - 1].push({
        date: toISODate(d),
        day: d.getDate(),
        inMonth: d.getMonth() === month0,
      });
    }
    return weeks;
  }

  // ---------- Practice tracks (LeetCode, USACO) ----------

  // Fixed in code; only the per-level time limits (minutes) live in the data file.
  const TRACKS = [
    {
      id: 'leetcode',
      name: 'LeetCode',
      levels: [
        { id: 'easy', name: 'Easy', limit: 15 },
        { id: 'medium', name: 'Medium', limit: 25 },
        { id: 'hard', name: 'Hard', limit: 45 },
      ],
    },
    {
      id: 'usaco',
      name: 'USACO',
      levels: [
        { id: 'bronze', name: 'Bronze', limit: 45 },
        { id: 'silver', name: 'Silver', limit: 60 },
        { id: 'gold', name: 'Gold', limit: 90 },
        { id: 'platinum', name: 'Platinum', limit: 120 },
      ],
    },
  ];
  const MAX_MINUTES = 24 * 60;

  function getTrack(trackId) {
    return TRACKS.find((t) => t.id === trackId) || null;
  }

  function getLevel(trackId, levelId) {
    const t = getTrack(trackId);
    return t ? t.levels.find((l) => l.id === levelId) || null : null;
  }

  function defaultLimits() {
    const out = {};
    for (const t of TRACKS) {
      out[t.id] = {};
      for (const l of t.levels) out[t.id][l.id] = l.limit;
    }
    return out;
  }

  function isValidMinutes(m) {
    return typeof m === 'number' && Number.isFinite(m) && m > 0 && m <= MAX_MINUTES;
  }

  // Fills any missing or invalid limits with the defaults.
  function normalizeLimits(limits) {
    const out = defaultLimits();
    if (!limits || typeof limits !== 'object') return out;
    for (const t of TRACKS) {
      const src = limits[t.id];
      if (!src || typeof src !== 'object') continue;
      for (const l of t.levels) {
        if (isValidMinutes(src[l.id])) out[t.id][l.id] = src[l.id];
      }
    }
    return out;
  }

  function limitFor(limits, problem) {
    return limits[problem.trackId][problem.levelId];
  }

  function isOverLimit(problem, limits) {
    return problem.minutes > limitFor(limits, problem);
  }

  // Oldest first, the order solves are plotted in.
  function chronological(items) {
    return items.slice().sort((a, b) => -compareEntries(a, b));
  }

  function median(nums) {
    if (!nums.length) return 0;
    const s = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // Totals for a track, overall and per level.
  function trackStats(problems, trackId, limits) {
    const track = getTrack(trackId);
    const own = problems.filter((p) => p.trackId === trackId);
    const over = own.filter((p) => isOverLimit(p, limits)).length;
    const levels = {};
    for (const l of track.levels) {
      const mine = own.filter((p) => p.levelId === l.id);
      levels[l.id] = {
        count: mine.length,
        over: mine.filter((p) => isOverLimit(p, limits)).length,
        median: roundHours(median(mine.map((p) => p.minutes))),
      };
    }
    return { count: own.length, over, within: own.length - over, levels };
  }

  // Clean y-axis: a round max and evenly spaced ticks from 0.
  function niceScale(maxValue, targetTicks) {
    const target = targetTicks || 5;
    const max = maxValue > 0 ? maxValue : 1;
    const rough = max / target;
    const pow = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough);
    const top = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = 0; v <= top + step / 2; v += step) ticks.push(roundHours(v));
    return { max: top, step, ticks };
  }

  function formatMinutes(m) {
    const r = roundHours(m);
    if (r < 60) return `${r}m`;
    const h = Math.floor(r / 60);
    const rest = roundHours(r - h * 60);
    return rest ? `${h}h ${rest}m` : `${h}h`;
  }

  // ---------- Validation ----------

  function validateGoalName(name) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) return { ok: false, error: 'Give the goal a name.' };
    if (trimmed.length > 120) return { ok: false, error: 'Keep the name under 120 characters.' };
    return { ok: true, value: trimmed };
  }

  // Accepts raw form values (strings) or numbers.
  function validateEntry({ date, hours, description, subgoalId }) {
    const errors = {};
    if (!isValidISODate(date)) errors.date = 'Pick a valid date.';

    const h = typeof hours === 'string' && hours.trim() === '' ? NaN : Number(hours);
    if (!Number.isFinite(h)) errors.hours = 'Enter the number of hours.';
    else if (h <= 0) errors.hours = 'Hours must be more than 0.';
    else if (h > 24) errors.hours = 'A day only has 24 hours.';

    // A description is optional when the hours go to a sub-goal.
    const desc = typeof description === 'string' ? description.trim() : '';
    const sub = typeof subgoalId === 'string' && subgoalId ? subgoalId : null;
    if (!desc && !sub) errors.description = 'Describe what you actually did.';

    const ok = Object.keys(errors).length === 0;
    return ok
      ? { ok, errors, value: { date, hours: h, description: desc, subgoalId: sub } }
      : { ok, errors };
  }

  function parseMinutes(minutes) {
    return typeof minutes === 'string' && minutes.trim() === '' ? NaN : Number(minutes);
  }

  // Accepts raw form values. levelId must belong to the track.
  function validateProblem(trackId, { name, levelId, minutes, date, url }) {
    const errors = {};
    const n = typeof name === 'string' ? name.trim() : '';
    if (!n) errors.name = 'Enter the problem name.';
    else if (n.length > 200) errors.name = 'Keep the name under 200 characters.';

    if (!getLevel(trackId, levelId)) errors.levelId = 'Pick a difficulty.';

    const m = parseMinutes(minutes);
    if (!Number.isFinite(m)) errors.minutes = 'Enter how many minutes it took.';
    else if (m <= 0) errors.minutes = 'Minutes must be more than 0.';
    else if (m > MAX_MINUTES) errors.minutes = 'That is more than a whole day.';

    if (!isValidISODate(date)) errors.date = 'Pick a valid date.';

    // The link is optional.
    const link = typeof url === 'string' ? url.trim() : '';
    if (link && !isHttpUrl(link)) errors.url = 'Enter a full link starting with https://';

    const ok = Object.keys(errors).length === 0;
    return ok
      ? { ok, errors, value: { name: n, levelId, minutes: m, date, url: link } }
      : { ok, errors };
  }

  function validateLimit(minutes) {
    const m = parseMinutes(minutes);
    if (!Number.isFinite(m) || m <= 0) return { ok: false, error: 'Limit must be more than 0 minutes.' };
    if (m > MAX_MINUTES) return { ok: false, error: 'Limit must be under a day.' };
    return { ok: true, value: m };
  }

  // ---------- Problem catalog (picker) ----------

  function catalogUrl(trackId, item) {
    return trackId === 'leetcode'
      ? `https://leetcode.com/problems/${item.s}/`
      : `https://usaco.org/index.php?page=viewproblem2&cpid=${item.id}`;
  }

  // What gets stored as the solve's name.
  function catalogLabel(trackId, item) {
    return trackId === 'leetcode' ? `${item.id}. ${item.t}` : `${item.t} (${item.c})`;
  }

  // Best matches first: exact number, number prefix, title prefix, word prefix, substring.
  function searchCatalog(trackId, list, query, limit) {
    const max = limit || 8;
    const q = String(query || '').trim().toLowerCase().replace(/\.$/, '');
    if (!q || !Array.isArray(list)) return [];
    const isNum = /^\d+$/.test(q);
    const scored = [];
    for (const item of list) {
      const title = item.t.toLowerCase();
      const idStr = String(item.id);
      let score = 0;
      if (isNum && idStr === q) score = 100;
      else if (isNum && trackId === 'leetcode' && idStr.startsWith(q)) score = 80 - idStr.length;
      else if (title === q) score = 70;
      else if (title.startsWith(q)) score = 60;
      else if (title.split(/[^a-z0-9]+/).some((w) => w && w.startsWith(q))) score = 40;
      else if (title.includes(q)) score = 20;
      else if (trackId === 'usaco' && item.c.toLowerCase().includes(q)) score = 10;
      if (score) scored.push({ item, score });
    }
    scored.sort((a, b) => b.score - a.score || a.item.id - b.item.id);
    return scored.slice(0, max).map((s) => s.item);
  }

  function isHttpUrl(s) {
    if (typeof s !== 'string' || !s.trim()) return false;
    try {
      const u = new URL(s.trim());
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch (e) {
      return false;
    }
  }

  // ---------- Weekly schedule (repeating Mon–Sun template) ----------

  // 0 = Monday … 6 = Sunday. Same mapping as monthGrid.
  function isoWeekday(iso) {
    return (parseISODate(iso).getDay() + 6) % 7;
  }

  // Minutes from 00:00. 24:00 is allowed for an end time only.
  function parseTimeMinutes(s, { allowMidnight = false, step = TIME_STEP } = {}) {
    if (typeof s !== 'string') return null;
    const m = TIME_RE.exec(s);
    if (!m) return null;
    const h = +m[1], min = +m[2];
    if (min % step !== 0) return null;
    if (h === 24 && min === 0) return allowMidnight ? 24 * 60 : null;
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  }

  function formatClock(minutes) {
    const m = ((minutes % (24 * 60)) + (24 * 60)) % (24 * 60);
    if (minutes === 24 * 60) return '24:00';
    return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
  }

  // Start times 00:00–23:45; end times 00:15–24:00.
  function timeChoices(kind) {
    const out = [];
    const start = kind === 'end' ? TIME_STEP : 0;
    const last = kind === 'end' ? 24 * 60 : 24 * 60 - TIME_STEP;
    for (let t = start; t <= last; t += TIME_STEP) out.push(formatClock(t));
    return out;
  }

  function windowHours(start, end) {
    const a = parseTimeMinutes(start);
    const b = parseTimeMinutes(end, { allowMidnight: true });
    if (a == null || b == null || b <= a) return 0;
    return roundHours((b - a) / 60);
  }

  function windowsOverlap(a, b) {
    if (a.weekday !== b.weekday) return false;
    const a0 = parseTimeMinutes(a.start);
    const a1 = parseTimeMinutes(a.end, { allowMidnight: true });
    const b0 = parseTimeMinutes(b.start);
    const b1 = parseTimeMinutes(b.end, { allowMidnight: true });
    if (a0 == null || a1 == null || b0 == null || b1 == null) return false;
    return a0 < b1 && b0 < a1;
  }

  function placedHours(schedule) {
    return roundHours((schedule.windows || []).reduce((acc, w) => acc + windowStudyHours(w), 0));
  }

  // A plan's own target, or (with no target set) the hours its windows add up to.
  function effectiveWeeklyHours(schedule) {
    return schedule.weeklyHours == null ? placedHours(schedule) : schedule.weeklyHours;
  }

  function isAutoTarget(schedule) {
    return schedule.weeklyHours == null;
  }

  // With { optional: true }, a blank value means "no target": value is null and
  // the weekly hours come from the scheduled windows instead.
  function validateWeeklyHours(hours, { optional = false } = {}) {
    const blank = hours == null || (typeof hours === 'string' && hours.trim() === '');
    if (blank && optional) return { ok: true, value: null };
    const h = blank ? NaN : Number(hours);
    if (!Number.isFinite(h)) return { ok: false, error: 'Enter the number of hours.' };
    if (h <= 0) return { ok: false, error: 'Hours must be more than 0.' };
    if (h > 168) return { ok: false, error: 'A week only has 168 hours.' };
    return { ok: true, value: roundHours(h) };
  }

  function validateWindow({ weekday, start, end }) {
    const errors = {};
    const day = Number(weekday);
    if (!Number.isInteger(day) || day < 0 || day > 6) errors.weekday = 'Pick a day.';
    const a = parseTimeMinutes(start);
    const b = parseTimeMinutes(end, { allowMidnight: true });
    if (a == null) errors.start = 'Pick a start time.';
    if (b == null) errors.end = 'Pick an end time.';
    if (a != null && b != null && b <= a) errors.end = 'End must be after start.';
    if (Object.keys(errors).length) return { ok: false, errors };
    return { ok: true, value: { weekday: day, start, end, hours: roundHours((b - a) / 60) } };
  }

  // True if `next` overlaps an existing window on the same day of this schedule.
  function windowConflicts(windows, next, exceptId) {
    return (windows || []).some((w) => (exceptId == null || w.id !== exceptId) && windowsOverlap(w, next));
  }

  // "13:30" -> "1:30pm", "16:00" -> "4pm", "00:00" / "24:00" -> "12am".
  function formatClock12(hhmm) {
    const m = parseTimeMinutes(hhmm, { allowMidnight: true });
    if (m == null) return String(hhmm);
    const h24 = Math.floor(m / 60) % 24;
    const min = m % 60;
    const h12 = h24 % 12 || 12;
    return `${h12}${min ? `:${pad2(min)}` : ''}${h24 < 12 ? 'am' : 'pm'}`;
  }

  // Calendar-style range: "1–4:30pm" when both ends share am/pm, else "11am–1pm".
  function formatTimeRange(start, end) {
    const a = formatClock12(start);
    const b = formatClock12(end);
    const sa = a.slice(-2);
    return sa === b.slice(-2) ? `${a.slice(0, -2)}–${b}` : `${a}–${b}`;
  }

  // Change one end of a window and keep it valid: moving the start to or past
  // the end pushes the end out (keeping the length); moving the end to or before
  // the start pulls the start back. Clamped to 00:00–24:00.
  function adjustWindow(win, kind, value) {
    const a = parseTimeMinutes(win.start);
    const b = parseTimeMinutes(win.end, { allowMidnight: true });
    const len = a != null && b != null && b > a ? b - a : 60;
    if (kind === 'start') {
      const s = parseTimeMinutes(value);
      if (s == null) return null;
      let e = b == null ? s + len : b;
      if (e <= s) e = Math.min(s + len, 24 * 60);
      return { start: formatClock(s), end: formatClock(e) };
    }
    const e = parseTimeMinutes(value, { allowMidnight: true });
    if (e == null || e === 0) return null;
    let s = a == null ? e - len : a;
    if (s >= e) s = Math.max(e - len, 0);
    return { start: formatClock(s), end: formatClock(e) };
  }

  // ---------- Breaks inside a scheduled window ----------
  // A break is { start: "HH:MM" (5-minute steps), minutes }. It must sit fully
  // inside its window (not touching either edge) and not overlap another break.

  const BREAK_STEP = 5;
  const BREAK_LENGTHS = [5, 10, 15, 20, 30];

  function breakRange(b) {
    const s = parseTimeMinutes(b && b.start, { step: BREAK_STEP });
    const len = Number(b && b.minutes);
    if (s == null || !Number.isInteger(len) || len <= 0 || len % BREAK_STEP !== 0) return null;
    return [s, s + len];
  }

  function breakMinutes(win) {
    return (win.breaks || []).reduce((acc, b) => acc + (Number(b.minutes) || 0), 0);
  }

  // Time actually spent working in a window: its length minus its breaks.
  function windowStudyHours(win) {
    return roundHours(Math.max(windowHours(win.start, win.end) - breakMinutes(win) / 60, 0));
  }

  // 3.1667 -> "3h 10m", 2 -> "2h", 0.5 -> "30m".
  function formatDuration(hours) {
    const total = Math.round(Number(hours) * 60);
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (!h) return `${m}m`;
    return m ? `${h}h ${m}m` : `${h}h`;
  }

  // Checks a window's breaks; on success value is the breaks sorted by start.
  function validateBreaks(win, breaks) {
    const a = parseTimeMinutes(win.start);
    const b = parseTimeMinutes(win.end, { allowMidnight: true });
    if (a == null || b == null) return { ok: false, error: 'The time window is invalid.' };
    if (!Array.isArray(breaks)) return { ok: false, error: 'Breaks must be a list.' };
    const ranges = [];
    for (const br of breaks) {
      const r = breakRange(br);
      if (!r) return { ok: false, error: 'A break has an invalid time or length.' };
      if (r[0] <= a || r[1] >= b) return { ok: false, error: 'A break has to fit inside the time window.' };
      ranges.push({ r, value: { start: formatClock(r[0]), minutes: r[1] - r[0] } });
    }
    ranges.sort((x, y) => x.r[0] - y.r[0]);
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i].r[0] < ranges[i - 1].r[1]) return { ok: false, error: 'Two breaks overlap.' };
    }
    return { ok: true, value: ranges.map((x) => x.value) };
  }

  // Keeps the breaks that still fit after a window's times change (earliest win).
  function fitBreaks(win, breaks) {
    const kept = [];
    const sorted = [...(breaks || [])].sort((x, y) => (x.start < y.start ? -1 : 1));
    for (const br of sorted) {
      if (validateBreaks(win, [...kept, br]).ok) kept.push({ start: br.start, minutes: br.minutes });
    }
    return kept;
  }

  // Breaks for a window whose times changed from `from` to `to`. If the whole
  // window slid (same length), its breaks slide with it; otherwise they stay
  // put. Either way, breaks that no longer fit are dropped.
  function moveBreaks(from, to, breaks) {
    const fa = parseTimeMinutes(from.start);
    const fb = parseTimeMinutes(from.end, { allowMidnight: true });
    const ta = parseTimeMinutes(to.start);
    const tb = parseTimeMinutes(to.end, { allowMidnight: true });
    let list = breaks || [];
    if ([fa, fb, ta, tb].every((x) => x != null) && fb - fa === tb - ta && ta !== fa) {
      const d = ta - fa;
      list = list.map((b) => ({ start: formatClock(parseTimeMinutes(b.start, { step: BREAK_STEP }) + d), minutes: b.minutes }));
    }
    return fitBreaks(to, list);
  }

  // Offsets (minutes) offered for shifting a whole window.
  const SHIFT_OFFSETS = [-180, -120, -90, -60, -45, -30, -15, 15, 30, 45, 60, 90, 120, 180];

  // -90 -> "-1h 30m", 45 -> "+45m".
  function formatOffset(minutes) {
    const sign = minutes < 0 ? '-' : '+';
    return `${sign}${formatDuration(Math.abs(minutes) / 60)}`;
  }

  // Move a whole window (start, end and its breaks) by `delta` minutes.
  // Returns { start, end, breaks }, or null if it would leave the day or the
  // offset isn't on the 15-minute grid.
  function shiftWindow(win, delta) {
    const a = parseTimeMinutes(win.start);
    const b = parseTimeMinutes(win.end, { allowMidnight: true });
    const d = Number(delta);
    if (a == null || b == null || !Number.isInteger(d) || d % TIME_STEP !== 0) return null;
    if (a + d < 0 || b + d > 24 * 60) return null;
    const breaks = (win.breaks || []).map((br) => ({
      start: formatClock(parseTimeMinutes(br.start, { step: BREAK_STEP }) + d),
      minutes: br.minutes,
    }));
    return { start: formatClock(a + d), end: formatClock(b + d), breaks };
  }

  // Where a new break of `minutes` could go: on the hour mark from the start
  // first (after 1h, 2h, ...), else anywhere free. null if nothing fits.
  function suggestBreak(win, minutes = 10) {
    const a = parseTimeMinutes(win.start);
    const b = parseTimeMinutes(win.end, { allowMidnight: true });
    if (a == null || b == null) return null;
    const tryAt = (t) => {
      const br = { start: formatClock(t), minutes };
      return validateBreaks(win, [...(win.breaks || []), br]).ok ? br : null;
    };
    for (let t = a + 60; t < b; t += 60) {
      const br = tryAt(t);
      if (br) return br;
    }
    for (let t = a + BREAK_STEP; t < b; t += BREAK_STEP) {
      const br = tryAt(t);
      if (br) return br;
    }
    return null;
  }

  // Start times a break can take inside a window (5-minute steps).
  function breakStartChoices(win) {
    const a = parseTimeMinutes(win.start);
    const b = parseTimeMinutes(win.end, { allowMidnight: true });
    const out = [];
    if (a == null || b == null) return out;
    for (let t = a + BREAK_STEP; t + BREAK_STEP < b; t += BREAK_STEP) out.push(formatClock(t));
    return out;
  }

  // Swap everything planned on weekday a with weekday b, across every plan.
  // Each day's windows were already overlap-free, so the result is too.
  function swapWeekdays(schedules, a, b) {
    return (schedules || []).map((s) => ({
      ...s,
      windows: (s.windows || []).map((w) => {
        if (w.weekday === a) return { ...w, weekday: b };
        if (w.weekday === b) return { ...w, weekday: a };
        return w;
      }),
    }));
  }

  function schedulesForGoal(schedules, goalId) {
    return (schedules || []).filter((s) => s.goalId === goalId);
  }

  // A window's OR options: other goals you could do in that time instead of
  // its own goal. The hours count once, towards the window's own goal.
  function windowOptions(win) {
    return Array.isArray(win.options) ? win.options : [];
  }

  // goalId narrows to one goal: its own windows, plus other goals' windows that
  // list it as an OR option (marked optional, with 0 hours so totals for that
  // goal only count time that's definitely its own).
  function plannedItems(data, date, goalId) {
    const wd = isoWeekday(date);
    const items = [];
    for (const s of data.schedules || []) {
      const goal = (data.goals || []).find((g) => g.id === s.goalId);
      if (!goal) continue;
      for (const w of s.windows || []) {
        if (w.weekday !== wd) continue;
        const options = windowOptions(w);
        const optional = !!goalId && s.goalId !== goalId;
        if (optional && !options.includes(goalId)) continue;
        items.push({
          kind: 'plan',
          id: w.id,
          scheduleId: s.id,
          goalId: s.goalId,
          options,
          optional,
          date,
          start: w.start,
          end: w.end,
          hours: optional ? 0 : windowStudyHours(w),
          breaks: w.breaks || [],
          weekday: w.weekday,
        });
      }
    }
    items.sort((a, b) => {
      if (a.start !== b.start) return a.start < b.start ? -1 : 1;
      return a.goalId < b.goalId ? -1 : 1;
    });
    return items;
  }

  function plannedDailyTotals(data, goalId) {
    const out = {};
    // Totals are per weekday (the template repeats). Callers look up by date.
    for (let wd = 0; wd < 7; wd++) {
      let hours = 0;
      const list = goalId
        ? (data.schedules || []).filter((s) => s.goalId === goalId)
        : (data.schedules || []);
      for (const s of list) {
        for (const w of s.windows || []) {
          if (w.weekday === wd) hours += windowStudyHours(w);
        }
      }
      if (hours) out[wd] = roundHours(hours);
    }
    return out;
  }

  function plannedHoursOn(data, iso, goalId) {
    return sumHours(plannedItems(data, iso, goalId));
  }

  // The plan is the same every week, so one week sums it up.
  function plannedWeekSummary(data, goalId) {
    const days = plannedDailyTotals(data, goalId);
    const list = goalId
      ? (data.schedules || []).filter((s) => s.goalId === goalId)
      : (data.schedules || []);
    return {
      hours: roundHours(Object.values(days).reduce((acc, h) => acc + h, 0)),
      daysPlanned: Object.keys(days).length,
      weeklyHours: roundHours(list.reduce((acc, s) => acc + effectiveWeeklyHours(s), 0)),
    };
  }

  function plannedMonthSummary(data, year, month0, goalId) {
    const grid = monthGrid(year, month0).flat().filter((c) => c.inMonth);
    let hours = 0;
    let daysPlanned = 0;
    for (const c of grid) {
      const h = plannedHoursOn(data, c.date, goalId);
      if (h) {
        hours = roundHours(hours + h);
        daysPlanned++;
      }
    }
    const list = goalId
      ? (data.schedules || []).filter((s) => s.goalId === goalId)
      : (data.schedules || []);
    const weeklyHours = roundHours(list.reduce((acc, s) => acc + effectiveWeeklyHours(s), 0));
    return { hours, daysPlanned, weeklyHours };
  }

  // ---------- Desktop widget: ticking off planned windows ----------

  // The entry a window was ticked off with on a date, if any.
  function windowEntry(entries, windowId, date) {
    return (entries || []).find((e) => e.windowId === windowId && e.date === date) || null;
  }

  // A day's planned windows (archived goals left out), each with the entry it
  // was logged with, plus planned vs logged totals. Breaks are already taken
  // off each window's hours.
  function widgetDay(data, date) {
    const live = new Set((data.goals || []).filter((g) => !g.archived).map((g) => g.id));
    const items = plannedItems(data, date)
      .filter((it) => live.has(it.goalId))
      .map((it) => ({ ...it, options: it.options.filter((id) => live.has(id)), entry: windowEntry(data.entries, it.id, date) }));
    return {
      items,
      planned: sumHours(items),
      logged: roundHours(items.reduce((acc, it) => acc + (it.entry ? it.entry.hours : 0), 0)),
    };
  }

  // The entry fields for ticking off a planned window, logged to goalId (the
  // window's own goal or one of its OR options).
  function windowLogEntry(item, goalId) {
    return {
      goalId: goalId || item.goalId,
      subgoalId: null,
      windowId: item.id,
      date: item.date,
      hours: item.hours,
      description: `Planned session, ${formatTimeRange(item.start, item.end)}`,
    };
  }

  // ---------- Goals: sub-goals and linked solves ----------

  // Hours for each sub-goal of a goal, plus entries logged to the goal directly.
  function subgoalTotals(entries, goal) {
    const own = entries.filter((e) => e.goalId === goal.id);
    const subs = (goal.subgoals || []).map((s) => {
      const mine = own.filter((e) => e.subgoalId === s.id);
      return { subgoal: s, hours: sumHours(mine), sessions: mine.length };
    });
    const general = own.filter((e) => !e.subgoalId);
    return { subs, general: { hours: sumHours(general), sessions: general.length } };
  }

  function solveHours(p) {
    return p.minutes / 60;
  }

  // Everything that counts towards a goal: its entries plus solves from the
  // tracks it links to.
  function goalSummary(data, goal) {
    const entries = data.entries.filter((e) => e.goalId === goal.id);
    const linked = (goal.linkedTracks || []).map((trackId) => {
      const solves = data.problems.filter((p) => p.trackId === trackId);
      return {
        trackId,
        hours: roundHours(solves.reduce((acc, p) => acc + solveHours(p), 0)),
        count: solves.length,
        lastDate: solves.reduce((max, p) => (p.date > max ? p.date : max), ''),
      };
    });
    const entryHours = sumHours(entries);
    const linkedHours = linked.reduce((acc, l) => acc + l.hours, 0);
    const lastDate = [...entries.map((e) => e.date), ...linked.map((l) => l.lastDate)]
      .reduce((max, d) => (d > max ? d : max), '');
    return {
      hours: roundHours(entryHours + linkedHours),
      sessions: entries.length + linked.reduce((acc, l) => acc + l.count, 0),
      entryHours,
      linked,
      lastDate: lastDate || null,
    };
  }

  // Hour-bearing items for the calendar: entries plus linked solves, each solve
  // counted once even if several goals link its track. goalId = null -> all goals.
  // part narrows a goal down to one piece of it (ignored without a goalId):
  //   'sub:<id>'    entries logged to that sub-goal
  //   'direct'      entries logged to the goal itself, not a sub-goal
  //   'track:<id>'  solves from that linked track
  function timeItems(data, goalId, part) {
    let entries = data.entries;
    let tracks;
    if (goalId) {
      const goal = data.goals.find((g) => g.id === goalId);
      entries = entries.filter((e) => e.goalId === goalId);
      tracks = new Set(goal ? goal.linkedTracks || [] : []);
      if (part) {
        if (part === 'direct') {
          entries = entries.filter((e) => !e.subgoalId);
          tracks = new Set();
        } else if (part.startsWith('sub:')) {
          const subId = part.slice(4);
          entries = entries.filter((e) => e.subgoalId === subId);
          tracks = new Set();
        } else if (part.startsWith('track:')) {
          const trackId = part.slice(6);
          entries = [];
          tracks = new Set(tracks.has(trackId) ? [trackId] : []);
        }
      }
    } else {
      tracks = new Set(data.goals.flatMap((g) => g.linkedTracks || []));
    }
    const solves = data.problems
      .filter((p) => tracks.has(p.trackId))
      .map((p) => ({ kind: 'solve', id: p.id, date: p.date, hours: solveHours(p), createdAt: p.createdAt, problem: p }));
    return [...entries.map((e) => ({ kind: 'entry', ...e })), ...solves];
  }

  function validateSubgoalName(name, goal, exceptId) {
    const res = validateGoalName(name);
    if (!res.ok) return { ok: false, error: res.error.replace('the goal', 'the sub-goal') };
    const clash = (goal.subgoals || []).some((s) => s.id !== exceptId && s.name.toLowerCase() === res.value.toLowerCase());
    if (clash) return { ok: false, error: 'This goal already has a sub-goal with that name.' };
    return res;
  }

  // Checks the shape of a loaded or imported data file. Older files (no
  // problems, limits, sub-goals or linked tracks yet) are upgraded.
  function validateData(obj) {
    const fail = (error) => ({ ok: false, error });
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return fail('The file is not a Study Tracker data file.');
    if (!Array.isArray(obj.goals) || !Array.isArray(obj.entries)) return fail('The file is missing "goals" or "entries".');
    if (obj.problems !== undefined && !Array.isArray(obj.problems)) return fail('"problems" must be a list.');

    const goalIds = new Set();
    const subIds = new Map(); // goalId -> Set of sub-goal ids
    for (const g of obj.goals) {
      if (!g || typeof g.id !== 'string' || typeof g.name !== 'string') return fail('A goal is missing its id or name.');
      if (goalIds.has(g.id)) return fail(`Duplicate goal id "${g.id}".`);
      goalIds.add(g.id);
      if (g.subgoals !== undefined && !Array.isArray(g.subgoals)) return fail(`Goal "${g.name}" has invalid sub-goals.`);
      const ids = new Set();
      for (const s of g.subgoals || []) {
        if (!s || typeof s.id !== 'string' || typeof s.name !== 'string') return fail(`A sub-goal of "${g.name}" is missing its id or name.`);
        if (ids.has(s.id)) return fail(`Duplicate sub-goal id "${s.id}".`);
        ids.add(s.id);
      }
      subIds.set(g.id, ids);
    }
    for (const e of obj.entries) {
      if (!e || typeof e.id !== 'string') return fail('An entry is missing its id.');
      if (!goalIds.has(e.goalId)) return fail(`Entry "${e.id}" points to a goal that doesn't exist.`);
      if (!isValidISODate(e.date)) return fail(`Entry "${e.id}" has an invalid date.`);
      if (typeof e.hours !== 'number' || !(e.hours > 0) || e.hours > 24) return fail(`Entry "${e.id}" has invalid hours.`);
      if (typeof e.description !== 'string') return fail(`Entry "${e.id}" has no description.`);
    }
    const problems = obj.problems || [];
    for (const p of problems) {
      if (!p || typeof p.id !== 'string') return fail('A solved problem is missing its id.');
      if (!getLevel(p.trackId, p.levelId)) return fail(`Problem "${p.id}" has an unknown site or difficulty.`);
      if (typeof p.name !== 'string' || !p.name.trim()) return fail(`Problem "${p.id}" has no name.`);
      if (!isValidMinutes(p.minutes)) return fail(`Problem "${p.id}" has invalid minutes.`);
      if (!isValidISODate(p.date)) return fail(`Problem "${p.id}" has an invalid date.`);
    }

    if (obj.schedules !== undefined && !Array.isArray(obj.schedules)) return fail('"schedules" must be a list.');
    const rawSchedules = obj.schedules || [];
    const scheduleIds = new Set();
    const scheduledGoals = new Set();
    const cleanSchedules = [];
    for (const s of rawSchedules) {
      if (!s || typeof s.id !== 'string') return fail('A schedule is missing its id.');
      if (scheduleIds.has(s.id)) return fail(`Duplicate schedule id "${s.id}".`);
      scheduleIds.add(s.id);
      if (!goalIds.has(s.goalId)) continue; // goal gone: drop the plan
      if (scheduledGoals.has(s.goalId)) return fail('A goal can only have one weekly plan.');
      scheduledGoals.add(s.goalId);
      const hoursRes = validateWeeklyHours(s.weeklyHours, { optional: true });
      if (!hoursRes.ok) return fail(`Schedule "${s.id}" has invalid weekly hours.`);
      if (!Array.isArray(s.windows)) return fail(`Schedule "${s.id}" has invalid windows.`);
      const winIds = new Set();
      const windows = [];
      for (const w of s.windows) {
        if (!w || typeof w.id !== 'string') return fail(`A window on schedule "${s.id}" is missing its id.`);
        if (winIds.has(w.id)) return fail(`Duplicate window id "${w.id}".`);
        winIds.add(w.id);
        const wr = validateWindow({ weekday: w.weekday, start: w.start, end: w.end });
        if (!wr.ok) return fail(`Schedule "${s.id}" has an invalid time window.`);
        const br = validateBreaks(w, w.breaks === undefined ? [] : w.breaks);
        if (!br.ok) return fail(`Schedule "${s.id}" has an invalid break: ${br.error}`);
        if (w.options !== undefined && !Array.isArray(w.options)) return fail(`Schedule "${s.id}" has invalid options.`);
        // OR options: other existing goals, once each; deleted goals drop out.
        const options = [...new Set(windowOptions(w))].filter((id) => id !== s.goalId && goalIds.has(id));
        const next = {
          id: w.id, weekday: wr.value.weekday, start: wr.value.start, end: wr.value.end, breaks: br.value, options,
        };
        if (windowConflicts(windows, next)) return fail(`Schedule "${s.id}" has overlapping windows.`);
        windows.push(next);
      }
      cleanSchedules.push({ id: s.id, goalId: s.goalId, weeklyHours: hoursRes.value, windows });
    }

    return {
      ok: true,
      data: {
        version: 5,
        goals: obj.goals.map((g) => ({
          id: g.id,
          name: g.name,
          createdAt: typeof g.createdAt === 'string' ? g.createdAt : '',
          archived: !!g.archived,
          subgoals: (g.subgoals || []).map((s) => ({ id: s.id, name: s.name })),
          linkedTracks: Array.isArray(g.linkedTracks)
            ? TRACKS.map((t) => t.id).filter((id) => g.linkedTracks.includes(id))
            : [],
        })),
        entries: obj.entries.map((e) => ({
          id: e.id,
          goalId: e.goalId,
          // A sub-goal that no longer exists falls back to the goal itself.
          subgoalId: typeof e.subgoalId === 'string' && subIds.get(e.goalId).has(e.subgoalId) ? e.subgoalId : null,
          date: e.date,
          hours: e.hours,
          description: e.description,
          // Set when the entry came from ticking off a planned window.
          windowId: typeof e.windowId === 'string' && e.windowId ? e.windowId : null,
          createdAt: typeof e.createdAt === 'string' ? e.createdAt : '',
        })),
        problems: problems.map((p) => ({
          id: p.id,
          trackId: p.trackId,
          levelId: p.levelId,
          name: p.name,
          minutes: p.minutes,
          date: p.date,
          url: isHttpUrl(p.url) ? p.url.trim() : '',
          createdAt: typeof p.createdAt === 'string' ? p.createdAt : '',
        })),
        limits: normalizeLimits(obj.limits),
        schedules: cleanSchedules,
      },
    };
  }

  function emptyData() {
    return { version: 5, goals: [], entries: [], problems: [], limits: defaultLimits(), schedules: [] };
  }

  return {
    pad2, toISODate, todayLocal, isValidISODate, parseISODate, addDays, daysInMonth,
    formatDateLong, formatMonthYear,
    roundHours, formatHours, sumHours, heatLevel,
    compareEntries, sortEntries, entriesForGoal, goalTotals, dailyTotals, calcStreak,
    monthSummary, monthGrid,
    validateGoalName, validateEntry, validateData, emptyData,
    TRACKS, MAX_MINUTES, getTrack, getLevel, defaultLimits, normalizeLimits, limitFor, isOverLimit,
    chronological, median, trackStats, niceScale, formatMinutes, validateProblem, validateLimit,
    subgoalTotals, goalSummary, timeItems, validateSubgoalName,
    catalogUrl, catalogLabel, searchCatalog, isHttpUrl,
    WEEKDAYS_MON, isoWeekday, parseTimeMinutes, formatClock, timeChoices, windowHours,
    windowsOverlap, formatClock12, formatTimeRange, adjustWindow, swapWeekdays,
    BREAK_LENGTHS, breakMinutes, windowStudyHours, formatDuration, validateBreaks, fitBreaks, moveBreaks, suggestBreak,
    SHIFT_OFFSETS, formatOffset, shiftWindow, windowOptions, breakStartChoices, placedHours, effectiveWeeklyHours, isAutoTarget, validateWeeklyHours, validateWindow, windowConflicts,
    schedulesForGoal, plannedItems, plannedDailyTotals, plannedHoursOn, plannedMonthSummary, plannedWeekSummary,
    windowEntry, widgetDay, windowLogEntry,
  };
});
