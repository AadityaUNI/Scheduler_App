'use strict';

const L = window.Logic;
const ENTRY_LIMIT = 10;
const SOLVE_LIMIT = 25;
const TRACK_IDS = L.TRACKS.map((t) => t.id);

const ICONS = {
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4h6v3"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/>',
  unarchive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M12 17v-5M9.5 14.5 12 12l2.5 2.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  external: '<path d="M14 5h5v5"/><path d="M19 5l-8 8"/><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/>',
  prev: '<path d="M15 18l-6-6 6-6"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// A solve name; with a link it opens the problem in the browser.
function solveName(p) {
  return p.url
    ? `<button type="button" class="link-btn" data-action="open-link" data-url="${esc(p.url)}" title="Open in browser">${esc(p.name)}${icon('external')}</button>`
    : esc(p.name);
}

function newId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

const today0 = L.parseISODate(L.todayLocal());
const state = {
  data: L.emptyData(),
  view: 'goals',
  showArchived: false,
  expanded: new Set(),
  today: L.todayLocal(),
  // goal: goal id or '' for all; part: '' for the whole goal, or one piece of it (see calParts).
  // mode: 'logged' (hours you recorded) or 'targeted' (the weekly plan).
  cal: { year: today0.getFullYear(), month: today0.getMonth(), goal: '', part: '', selected: L.todayLocal(), mode: 'logged' },
  planDays: {},     // scheduleId -> selected weekday chips (0=Mon)
  windowDraft: {},  // scheduleId -> { start, end }
  expandedSolves: new Set(),  // track ids showing every solve
  lastLevel: {},              // trackId -> last difficulty logged, to pre-select next time
  catalog: null,              // { fetchedAt, leetcode: [...], usaco: [...] } for the problem picker
  refreshing: false,
};

const el = {
  tabs: document.querySelectorAll('.seg [data-view]'),
  viewGoals: document.getElementById('view-goals'),
  viewSchedule: document.getElementById('view-schedule'),
  scheduleRoot: document.getElementById('schedule-root'),
  viewCalendar: document.getElementById('view-calendar'),
  newGoalForm: document.getElementById('new-goal-form'),
  newGoalInput: document.getElementById('new-goal-input'),
  newGoalError: document.getElementById('new-goal-error'),
  goalsToolbar: document.getElementById('goals-toolbar'),
  goalList: document.getElementById('goal-list'),
  calendarRoot: document.getElementById('calendar-root'),
  viewPractice: document.getElementById('view-practice'),
  practiceRoot: document.getElementById('practice-root'),
  chartTip: document.getElementById('chart-tip'),
  modal: document.getElementById('modal'),
  toasts: document.getElementById('toasts'),
  dataPath: document.getElementById('data-path'),
};

// ---------- Data helpers ----------

const goalById = (id) => state.data.goals.find((g) => g.id === id);
const entryById = (id) => state.data.entries.find((e) => e.id === id);
const problemById = (id) => state.data.problems.find((p) => p.id === id);
const scheduleById = (id) => (state.data.schedules || []).find((s) => s.id === id);
const scheduleForGoal = (goalId) => (state.data.schedules || []).find((s) => s.goalId === goalId);

async function persist() {
  const res = await window.api.saveData(state.data);
  if (!res.ok) toast(`Couldn't save: ${res.error}`, 'error');
}

// Every change: re-render immediately, then write to disk.
function commit() {
  render();
  persist();
}

// ---------- Toasts ----------

function toast(message, kind) {
  const t = document.createElement('div');
  t.className = `toast${kind ? ` ${kind}` : ''}`;
  t.textContent = message;
  el.toasts.appendChild(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 2400);
}

// ---------- Rendering ----------

// Interactive elements carry data-key so focus survives a re-render.
function render() {
  const activeKey = document.activeElement && document.activeElement.dataset
    ? document.activeElement.dataset.key : null;

  hideChartTip();
  if (state.view === 'goals') renderGoals();
  else if (state.view === 'schedule') renderSchedule();
  else if (state.view === 'calendar') renderCalendar();
  else renderPractice(state.view);

  if (activeKey) focusKey(activeKey);
}

function focusKey(key) {
  const target = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (target) target.focus();
}

function hoursHtml(h) {
  return `${L.formatHours(h)}<small>h</small>`;
}

function subgoalOf(e) {
  if (!e.subgoalId) return null;
  const goal = goalById(e.goalId);
  return goal ? goal.subgoals.find((s) => s.id === e.subgoalId) || null : null;
}

function entryRow(e, { showDate = true, showGoal = false } = {}) {
  const goal = showGoal ? goalById(e.goalId) : null;
  const sub = subgoalOf(e);
  return `
    <li class="entry">
      ${showDate ? `<div class="entry-date num">${esc(L.formatDateLong(e.date))}</div>` : ''}
      <div class="entry-hours num">${hoursHtml(e.hours)}</div>
      <div class="entry-desc">${goal ? `<span class="entry-goal">${esc(goal.name)}</span>` : ''}${sub ? `<span class="entry-sub">${esc(sub.name)}</span>` : ''}${esc(e.description)}</div>
      <div class="entry-actions">
        <button type="button" class="icon-btn" data-action="edit-entry" data-id="${e.id}" data-key="edit-${e.id}" title="Edit entry" aria-label="Edit entry">${icon('edit')}</button>
        <button type="button" class="icon-btn danger" data-action="delete-entry" data-id="${e.id}" data-key="delete-${e.id}" title="Delete entry" aria-label="Delete entry">${icon('trash')}</button>
      </div>
    </li>`;
}

// ---------- Goals view ----------

function renderGoals() {
  const goals = state.data.goals;
  const archivedCount = goals.filter((g) => g.archived).length;
  const visible = goals
    .filter((g) => state.showArchived || !g.archived)
    .sort((a, b) => Number(a.archived) - Number(b.archived));

  el.goalsToolbar.innerHTML = archivedCount
    ? `<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-archived" data-key="toggle-archived">
         ${state.showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
       </button>`
    : '';

  if (!goals.length) {
    el.goalList.innerHTML = `
      <div class="empty-state">
        <h2>No goals yet</h2>
        <p>Add a goal above, then log the hours you put towards it.</p>
      </div>`;
    return;
  }
  if (!visible.length) {
    el.goalList.innerHTML = `
      <div class="empty-state">
        <h2>All your goals are archived</h2>
        <p>Add a new goal above, or show archived goals.</p>
      </div>`;
    return;
  }

  el.goalList.innerHTML = visible.map(goalCard).join('');
}

// Sub-goal rows, linked-solve rows, and the controls to add sub-goals and
// choose which solves count towards this goal.
function goalParts(g, summary) {
  const { subs, general } = L.subgoalTotals(state.data.entries, g);
  const rows = subs.map(({ subgoal: s, hours, sessions }) => `
    <li class="part">
      <span class="part-name">${esc(s.name)}</span>
      <span class="part-meta">${sessions ? plural(sessions, 'session') : 'Nothing yet'}</span>
      <span class="part-hours num">${hoursHtml(hours)}</span>
      <span class="part-actions">
        <button type="button" class="btn btn-sm" data-action="log-sub" data-id="${g.id}" data-sub="${s.id}" data-key="log-sub-${s.id}" aria-label="Log hours to ${esc(s.name)}">Log</button>
        <button type="button" class="icon-btn" data-action="rename-sub" data-id="${g.id}" data-sub="${s.id}" data-key="rename-sub-${s.id}" title="Rename sub-goal" aria-label="Rename sub-goal ${esc(s.name)}">${icon('edit')}</button>
        <button type="button" class="icon-btn danger" data-action="delete-sub" data-id="${g.id}" data-sub="${s.id}" data-key="delete-sub-${s.id}" title="Delete sub-goal" aria-label="Delete sub-goal ${esc(s.name)}">${icon('trash')}</button>
      </span>
    </li>`);

  if (subs.length && general.sessions) {
    rows.push(`
      <li class="part part-quiet">
        <span class="part-name">Logged to the goal directly</span>
        <span class="part-meta">${plural(general.sessions, 'session')}</span>
        <span class="part-hours num">${hoursHtml(general.hours)}</span>
        <span class="part-actions"></span>
      </li>`);
  }

  for (const l of summary.linked) {
    const track = L.getTrack(l.trackId);
    rows.push(`
      <li class="part part-linked">
        <span class="part-name">${track.name} solves</span>
        <span class="part-meta">${l.count ? plural(l.count, 'solve') : 'No solves yet'}</span>
        <span class="part-hours num">${hoursHtml(l.hours)}</span>
        <span class="part-actions">
          <button type="button" class="btn btn-sm btn-ghost" data-action="open-track" data-track="${l.trackId}" data-key="open-${g.id}-${l.trackId}">Open ${track.name}</button>
        </span>
      </li>`);
  }

  const switches = L.TRACKS.map((t) => `
    <label class="switch">
      <input type="checkbox" role="switch" data-link-track="${t.id}" data-goal="${g.id}" data-key="link-${g.id}-${t.id}"${g.linkedTracks.includes(t.id) ? ' checked' : ''}>
      <span class="switch-ui" aria-hidden="true"></span>
      <span>Count ${t.name} solves</span>
    </label>`).join('');

  return `
    <div class="parts">
      ${rows.length ? `<ul class="part-list">${rows.join('')}</ul>` : ''}
      <div class="parts-foot">
        <button type="button" class="btn btn-ghost btn-sm" data-action="add-sub" data-id="${g.id}" data-key="add-sub-${g.id}">${icon('plus')}Add sub-goal</button>
        <div class="switches">${switches}</div>
      </div>
    </div>`;
}

function goalCard(g) {
  const totals = L.goalSummary(state.data, g);
  const entries = L.entriesForGoal(state.data.entries, g.id);
  const expanded = state.expanded.has(g.id);
  const shown = expanded ? entries : entries.slice(0, ENTRY_LIMIT);

  let list;
  if (!entries.length) {
    list = totals.linked.some((l) => l.count)
      ? ''
      : `<p class="empty-note">No hours logged yet. Click 'Log hours for today' to start.</p>`;
  } else {
    list = `<ul class="entries">${shown.map((e) => entryRow(e)).join('')}</ul>`;
    if (entries.length > ENTRY_LIMIT) {
      list += `
        <div class="entries-more">
          <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-more" data-id="${g.id}" data-key="more-${g.id}">
            ${expanded ? 'Show latest 10' : `Show all ${entries.length} entries`}
          </button>
        </div>`;
    }
  }

  const meta = totals.sessions
    ? `${plural(totals.sessions, 'session')}, last on ${esc(L.formatDateLong(totals.lastDate))}`
    : 'Nothing logged yet';

  return `
    <article class="goal${g.archived ? ' archived' : ''}" aria-label="${esc(g.name)}">
      <div class="goal-head">
        <div class="goal-title">
          <h2 class="goal-name">${esc(g.name)}${g.archived ? '<span class="badge">Archived</span>' : ''}</h2>
          <div class="goal-meta">${meta}</div>
        </div>
        <div class="goal-total" aria-label="${L.formatHours(totals.hours)} hours total">${L.formatHours(totals.hours)}<span class="unit">h</span></div>
        <div class="goal-actions">
          <button type="button" class="btn btn-primary" data-action="log" data-id="${g.id}" data-key="log-${g.id}">Log hours for today</button>
          <div class="goal-tools">
            <button type="button" class="icon-btn" data-action="rename-goal" data-id="${g.id}" data-key="rename-${g.id}" title="Rename goal" aria-label="Rename goal">${icon('edit')}</button>
            <button type="button" class="icon-btn" data-action="archive-goal" data-id="${g.id}" data-key="archive-${g.id}" title="${g.archived ? 'Unarchive goal' : 'Archive goal'}" aria-label="${g.archived ? 'Unarchive goal' : 'Archive goal'}">${icon(g.archived ? 'unarchive' : 'archive')}</button>
            <button type="button" class="icon-btn danger" data-action="delete-goal" data-id="${g.id}" data-key="delete-${g.id}" title="Delete goal" aria-label="Delete goal">${icon('trash')}</button>
          </div>
        </div>
      </div>
      ${goalParts(g, totals)}
      ${list}
    </article>`;
}

// ---------- Schedule view ----------

function draftFor(sid) {
  return state.windowDraft[sid] || { start: '19:00', end: '21:00' };
}

function selectedDays(sid) {
  return state.planDays[sid] || [];
}

function timeOptions(kind, selected) {
  return L.timeChoices(kind)
    .map((t) => `<option value="${t}"${t === selected ? ' selected' : ''}>${t}</option>`)
    .join('');
}

function renderSchedule() {
  const plans = (state.data.schedules || []).filter((s) => {
    const g = goalById(s.goalId);
    return g && !g.archived;
  });

  const cards = plans.map(planCard).join('');
  el.scheduleRoot.innerHTML = `
    <div class="plan-toolbar">
      <div>
        <h2>Weekly plan</h2>
        <p>Set target hours and the days and times you want to work.</p>
      </div>
      <button type="button" class="btn btn-primary" data-action="plan-new" data-key="plan-new">${icon('plus')}Plan a goal</button>
    </div>
    ${plans.length
      ? `<div class="plan-list">${cards}</div>`
      : `<div class="empty-state">
          <h2>No weekly plan yet</h2>
          <p>Pick a goal, set a weekly hour target, then stamp time windows onto days.</p>
        </div>`}`;
}

function planCard(s) {
  const goal = goalById(s.goalId);
  const placed = L.placedHours(s);
  const over = placed > s.weeklyHours;
  const days = selectedDays(s.id);
  const draft = draftFor(s.id);
  const byDay = new Map();
  for (const w of s.windows) {
    if (!byDay.has(w.weekday)) byDay.set(w.weekday, []);
    byDay.get(w.weekday).push(w);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => (a.start < b.start ? -1 : 1));
  }

  const chips = L.WEEKDAYS_MON.map((name, i) => `
    <button type="button" class="chip" data-action="plan-day" data-id="${s.id}" data-day="${i}"
      data-key="chip-${s.id}-${i}" aria-pressed="${days.includes(i)}">${name}</button>`).join('');

  const blocks = [...byDay.keys()].sort((a, b) => a - b).map((wd) => `
    <div class="win-day">
      <div class="win-day-name">${L.WEEKDAYS_MON[wd]}</div>
      <ul class="win-list">
        ${byDay.get(wd).map((w) => `
          <li class="win">
            <span class="win-range">${esc(w.start)} – ${esc(w.end)}</span>
            <span class="win-hours">${L.formatHours(L.windowHours(w.start, w.end))}h</span>
            <button type="button" class="icon-btn danger" data-action="plan-del-win" data-id="${s.id}" data-win="${w.id}"
              data-key="delwin-${w.id}" title="Remove window" aria-label="Remove ${esc(w.start)} to ${esc(w.end)} on ${L.WEEKDAYS_MON[wd]}">${icon('trash')}</button>
          </li>`).join('')}
      </ul>
    </div>`).join('');

  const n = days.length;
  const hint = n
    ? `Adds this window to ${n} selected ${n === 1 ? 'day' : 'days'}`
    : 'Select one or more days, then add a window';

  return `
    <article class="plan" aria-label="${esc(goal.name)} weekly plan">
      <div class="plan-head">
        <div>
          <h3 class="plan-name">${esc(goal.name)}</h3>
          <p class="plan-placed${over ? ' over' : ''}">${L.formatHours(placed)} h placed of ${L.formatHours(s.weeklyHours)} h</p>
        </div>
        <div class="plan-hours-field">
          <label for="wh-${s.id}">Target</label>
          <input id="wh-${s.id}" type="number" min="0.25" max="168" step="0.25" inputmode="decimal"
            value="${esc(s.weeklyHours)}" data-plan-hours="${s.id}" data-key="hours-${s.id}">
          <span class="unit">h / week</span>
        </div>
      </div>
      <div class="chips" role="group" aria-label="Days">${chips}</div>
      ${blocks ? `<div class="win-block">${blocks}</div>` : ''}
      <div class="add-window">
        <label class="sr-only" for="ws-${s.id}">Start</label>
        <select id="ws-${s.id}" data-draft="start" data-id="${s.id}" data-key="start-${s.id}">${timeOptions('start', draft.start)}</select>
        <span aria-hidden="true">to</span>
        <label class="sr-only" for="we-${s.id}">End</label>
        <select id="we-${s.id}" data-draft="end" data-id="${s.id}" data-key="end-${s.id}">${timeOptions('end', draft.end)}</select>
        <button type="button" class="btn" data-action="plan-add-win" data-id="${s.id}" data-key="addwin-${s.id}">Add to selected days</button>
        <p class="add-hint">${hint}</p>
      </div>
      <div class="plan-foot">
        <button type="button" class="btn btn-ghost btn-sm" data-action="plan-delete" data-id="${s.id}" data-key="delplan-${s.id}">Remove plan</button>
      </div>
    </article>`;
}

function openPlanForm() {
  const planned = new Set((state.data.schedules || []).map((s) => s.goalId));
  const pickable = state.data.goals.filter((g) => !g.archived && !planned.has(g.id));
  const canPick = pickable.length > 0;

  const form = openModal(`
    <h2 id="modal-title">Plan a goal</h2>
    <p class="modal-sub">Use an existing goal or create a new one. Then set how many hours you want this week.</p>
    <div class="field">
      <label for="f-plan-goal">Goal</label>
      <select id="f-plan-goal" name="goal">
        <option value="">Create a new goal</option>
        ${pickable.map((g, i) => `<option value="${g.id}"${i === 0 ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}
      </select>
    </div>
    <div class="field" id="f-plan-name-field">
      <label for="f-plan-name">New goal name</label>
      <input id="f-plan-name" name="name" type="text" maxlength="120" autocomplete="off" placeholder="e.g. Get an HFT internship">
      <p class="field-error" data-error-for="name"></p>
    </div>
    <div class="field">
      <label for="f-plan-hours">Hours per week</label>
      <input id="f-plan-hours" name="hours" type="number" min="0.25" max="168" step="0.25" inputmode="decimal" placeholder="e.g. 10" required>
      <p class="field-error" data-error-for="hours"></p>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">Add to schedule</button>
    </div>`, {
    initialFocus: '#f-plan-hours',
    onSubmit(f) {
      const hoursRes = L.validateWeeklyHours(f.elements.hours.value);
      setFieldError(f, 'hours', hoursRes.ok ? '' : hoursRes.error);
      const existing = f.elements.goal.value;
      let goalId = existing || null;
      if (!existing) {
        const nameRes = L.validateGoalName(f.elements.name.value);
        setFieldError(f, 'name', nameRes.ok ? '' : nameRes.error);
        if (!nameRes.ok || !hoursRes.ok) {
          if (!nameRes.ok) f.elements.name.focus();
          else f.elements.hours.focus();
          return false;
        }
        goalId = newId('g');
        state.data.goals.unshift({
          id: goalId, name: nameRes.value, createdAt: state.today, archived: false, subgoals: [], linkedTracks: [],
        });
      } else if (!hoursRes.ok) {
        f.elements.hours.focus();
        return false;
      }

      if (scheduleForGoal(goalId)) {
        toast('That goal already has a weekly plan.');
        return false;
      }
      if (!state.data.schedules) state.data.schedules = [];
      const sid = newId('s');
      state.data.schedules.push({ id: sid, goalId, weeklyHours: hoursRes.value, windows: [] });
      state.planDays[sid] = [0, 1, 2, 3, 4];
      commit();
      toast('Plan added — pick times and add them to the selected days');
      return true;
    },
  });

  const nameField = form.querySelector('#f-plan-name-field');
  function syncName() {
    const creating = !form.elements.goal.value;
    nameField.hidden = !creating;
    if (!creating) setFieldError(form, 'name', '');
  }
  syncName();
  form.elements.goal.addEventListener('change', syncName);
  form.addEventListener('input', (ev) => {
    if (ev.target.name) setFieldError(form, ev.target.name, '');
  });
}

function addWindowsToSelected(sid) {
  const s = scheduleById(sid);
  if (!s) return;
  const days = selectedDays(sid);
  if (!days.length) {
    toast('Select one or more days first.');
    return;
  }
  const draft = draftFor(sid);
  const wr = L.validateWindow({ weekday: days[0], start: draft.start, end: draft.end });
  if (!wr.ok) {
    toast(wr.errors.end || wr.errors.start || 'Pick a valid time window.');
    return;
  }
  let added = 0;
  let skipped = 0;
  for (const day of days) {
    const next = { id: newId('w'), weekday: day, start: wr.value.start, end: wr.value.end };
    if (L.windowConflicts(s.windows, next)) skipped++;
    else {
      s.windows.push(next);
      added++;
    }
  }
  if (!added) {
    toast('That window overlaps an existing one on the selected days.');
    return;
  }
  commit();
  toast(skipped
    ? `Added on ${added} ${added === 1 ? 'day' : 'days'}; skipped ${skipped} overlap${skipped === 1 ? '' : 's'}`
    : `Added on ${added} ${added === 1 ? 'day' : 'days'}`);
}

function setPlanHours(sid, raw) {
  const s = scheduleById(sid);
  if (!s) return;
  const res = L.validateWeeklyHours(raw);
  if (!res.ok) {
    toast(res.error, 'error');
    render();
    return;
  }
  s.weeklyHours = res.value;
  commit();
}

async function deletePlan(s) {
  const goal = goalById(s.goalId);
  const ok = await confirmDialog({
    title: 'Remove this weekly plan?',
    message: goal
      ? `The goal <strong>${esc(goal.name)}</strong> stays. Only the target hours and time windows are removed.`
      : 'This can\'t be undone.',
    confirmLabel: 'Remove plan',
    danger: true,
  });
  if (!ok) return;
  state.data.schedules = state.data.schedules.filter((x) => x.id !== s.id);
  delete state.planDays[s.id];
  delete state.windowDraft[s.id];
  commit();
  toast('Plan removed');
}

// ---------- Calendar view ----------

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// The pieces of a goal the calendar can be narrowed to: its sub-goals, hours
// logged to the goal directly, and solves from each linked track.
function calParts(goal) {
  if (!goal) return [];
  const parts = goal.subgoals.map((s) => ({ value: `sub:${s.id}`, label: s.name }));
  for (const trackId of goal.linkedTracks) {
    parts.push({ value: `track:${trackId}`, label: `${L.getTrack(trackId).name} solves` });
  }
  if (parts.length) parts.push({ value: 'direct', label: 'Logged to the goal directly' });
  return parts;
}

function renderCalendar() {
  const { year, month, selected } = state.cal;
  const targeted = state.cal.mode === 'targeted';
  if (state.cal.goal && !goalById(state.cal.goal)) state.cal.goal = '';
  const goalFilter = state.cal.goal || null;
  const parts = targeted ? [] : calParts(goalById(goalFilter));
  // Drop a sub-goal filter that no longer applies (deleted, unlinked, or goal changed).
  if (!parts.some((p) => p.value === state.cal.part)) state.cal.part = '';
  const partFilter = targeted ? null : (state.cal.part || null);

  const items = targeted ? null : L.timeItems(state.data, goalFilter, partFilter);
  const totals = targeted
    ? Object.fromEntries(L.monthGrid(year, month).flat().map((c) => [c.date, L.plannedHoursOn(state.data, c.date, goalFilter)]))
    : L.dailyTotals(items);
  const summary = targeted
    ? L.plannedMonthSummary(state.data, year, month, goalFilter)
    : L.monthSummary(items, year, month);
  const streak = targeted ? 0 : L.calcStreak(items, state.today);
  const monthName = L.formatMonthYear(year, month).split(' ')[0];

  const goalOptions = state.data.goals
    .map((g) => `<option value="${g.id}"${g.id === state.cal.goal ? ' selected' : ''}>${esc(g.name)}${g.archived ? ' (archived)' : ''}</option>`)
    .join('');

  const grid = L.monthGrid(year, month).flat();
  // Roving tabindex: the selected day if it's on screen, else the 1st of the month.
  const tabDate = grid.some((c) => c.date === selected) ? selected : `${year}-${L.pad2(month + 1)}-01`;

  const cells = grid.map((c) => {
    const h = totals[c.date] || 0;
    const cls = ['cal-day', `l${L.heatLevel(h)}`];
    if (!c.inMonth) cls.push('out');
    if (c.date === state.today) cls.push('today');
    if (c.date === selected) cls.push('selected');
    const empty = targeted ? 'nothing planned' : 'nothing logged';
    const label = `${L.formatDateLong(c.date)}, ${h ? `${L.formatHours(h)} hours` : empty}`;
    return `
      <button type="button" class="${cls.join(' ')}" data-action="cal-day" data-date="${c.date}" data-key="day-${c.date}"
        aria-label="${label}" aria-pressed="${c.date === selected}" tabindex="${c.date === tabDate ? 0 : -1}">
        <span class="cal-num">${c.day}</span>
        ${h ? `<span class="cal-hours">${L.formatHours(h)}</span>` : ''}
      </button>`;
  }).join('');

  const stats = targeted
    ? `<div class="stat">
        <div class="stat-value">${L.formatHours(summary.hours)}<small>h</small></div>
        <div class="stat-label">Planned in ${monthName}</div>
      </div>
      <div class="stat">
        <div class="stat-value">${summary.daysPlanned}<small>${summary.daysPlanned === 1 ? 'day' : 'days'}</small></div>
        <div class="stat-label">Days with a plan</div>
      </div>
      <div class="stat">
        <div class="stat-value">${L.formatHours(summary.weeklyHours)}<small>h</small></div>
        <div class="stat-label">Target each week</div>
      </div>`
    : `<div class="stat">
        <div class="stat-value">${L.formatHours(summary.hours)}<small>h</small></div>
        <div class="stat-label">Logged in ${monthName}</div>
      </div>
      <div class="stat">
        <div class="stat-value">${summary.daysWorked}<small>${summary.daysWorked === 1 ? 'day' : 'days'}</small></div>
        <div class="stat-label">Worked this month</div>
      </div>
      <div class="stat">
        <div class="stat-value">${streak}<small>${streak === 1 ? 'day' : 'days'}</small></div>
        <div class="stat-label">Current streak</div>
      </div>`;

  el.calendarRoot.innerHTML = `
    <div class="cal-toolbar">
      <h2 class="cal-month">${L.formatMonthYear(year, month)}</h2>
      <button type="button" class="icon-btn" data-action="cal-prev" data-key="cal-prev" title="Previous month" aria-label="Previous month">${icon('prev')}</button>
      <button type="button" class="icon-btn" data-action="cal-next" data-key="cal-next" title="Next month" aria-label="Next month">${icon('next')}</button>
      <button type="button" class="btn btn-sm" data-action="cal-today" data-key="cal-today">Today</button>
      <div class="seg" role="tablist" aria-label="Calendar kind">
        <button type="button" role="tab" data-action="cal-mode" data-mode="logged" data-key="cal-mode-logged" aria-selected="${!targeted}">Logged</button>
        <button type="button" role="tab" data-action="cal-mode" data-mode="targeted" data-key="cal-mode-targeted" aria-selected="${targeted}">Targeted</button>
      </div>
      <div class="spacer"></div>
      <label for="cal-goal" class="sr-only">Show goal</label>
      <select id="cal-goal" data-key="cal-goal">
        <option value="">All goals</option>
        ${goalOptions}
      </select>
      ${parts.length ? `
      <label for="cal-part" class="sr-only">Show sub-goal</label>
      <select id="cal-part" data-key="cal-part">
        <option value="">Whole goal</option>
        ${parts.map((p) => `<option value="${esc(p.value)}"${p.value === state.cal.part ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}
      </select>` : ''}
    </div>

    <div class="stats">${stats}</div>

    <div class="cal-layout">
      <div>
        <div class="cal-grid" role="group" aria-label="${L.formatMonthYear(year, month)}">
          ${DOW.map((d) => `<div class="cal-dow" aria-hidden="true">${d}</div>`).join('')}
          ${cells}
        </div>
        <div class="legend" aria-hidden="true">
          <span>Less</span><i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>More</span>
        </div>
      </div>
      ${targeted ? targetedDayPanel(selected, goalFilter) : dayPanel(selected, goalFilter, partFilter)}
    </div>`;
}

// A linked LeetCode/USACO solve as it appears in the calendar's day list.
function solveDayRow(p) {
  const track = L.getTrack(p.trackId);
  const level = L.getLevel(p.trackId, p.levelId);
  return `
    <li class="entry">
      <div class="entry-hours num">${esc(L.formatMinutes(p.minutes))}</div>
      <div class="entry-desc"><span class="entry-goal">${track.name}, ${level.name}</span>${solveName(p)}</div>
      <div class="entry-actions">
        <button type="button" class="icon-btn" data-action="edit-solve" data-id="${p.id}" data-key="edit-${p.id}" title="Edit solve" aria-label="Edit solve">${icon('edit')}</button>
        <button type="button" class="icon-btn danger" data-action="delete-solve" data-id="${p.id}" data-key="delete-${p.id}" title="Delete solve" aria-label="Delete solve">${icon('trash')}</button>
      </div>
    </li>`;
}

function planDayRow(it) {
  const goal = goalById(it.goalId);
  return `
    <li class="entry">
      <div class="entry-hours num">${hoursHtml(it.hours)}</div>
      <div class="entry-desc">${goal ? `<span class="entry-goal">${esc(goal.name)}</span>` : ''}${esc(it.start)} – ${esc(it.end)}</div>
    </li>`;
}

function targetedDayPanel(date, goalFilter) {
  const dayItems = L.plannedItems(state.data, date, goalFilter);
  const total = L.sumHours(dayItems);
  const weekday = L.WEEKDAYS_MON[L.isoWeekday(date)];
  const summary = dayItems.length
    ? `${L.formatHours(total)} h across ${plural(dayItems.length, 'window')}`
    : 'Nothing planned';
  const body = dayItems.length
    ? `<ul class="entries">${dayItems.map(planDayRow).join('')}</ul>`
    : `<p class="empty-note">Nothing planned on ${weekday}s.</p>`;

  return `
    <aside class="day-panel" aria-label="Plan for ${esc(L.formatDateLong(date))}">
      <div class="day-panel-head">
        <h3>${esc(L.formatDateLong(date))}</h3>
        <p>${summary}</p>
      </div>
      ${body}
      <div class="day-panel-foot">
        <button type="button" class="btn" data-action="plan-open" data-key="plan-open">Edit weekly plan</button>
      </div>
    </aside>`;
}

function dayPanel(date, goalFilter, partFilter) {
  const dayItems = L.sortEntries(L.timeItems(state.data, goalFilter, partFilter).filter((it) => it.date === date));
  const total = L.sumHours(dayItems);
  const summary = dayItems.length
    ? `${L.formatHours(total)} h over ${plural(dayItems.length, 'session')}`
    : 'Nothing logged';

  const rows = dayItems.map((it) => (it.kind === 'solve'
    ? solveDayRow(it.problem)
    : entryRow(entryById(it.id), { showDate: false, showGoal: true })));
  const body = dayItems.length
    ? `<ul class="entries">${rows.join('')}</ul>`
    : `<p class="empty-note">No hours logged on this day.</p>`;

  return `
    <aside class="day-panel" aria-label="Entries for ${esc(L.formatDateLong(date))}">
      <div class="day-panel-head">
        <h3>${esc(L.formatDateLong(date))}</h3>
        <p>${summary}</p>
      </div>
      ${body}
      <div class="day-panel-foot">
        <button type="button" class="btn" data-action="cal-add" data-key="cal-add">Log hours on this day</button>
      </div>
    </aside>`;
}

function selectDay(date, { focus = false } = {}) {
  const d = L.parseISODate(date);
  state.cal.selected = date;
  state.cal.year = d.getFullYear();
  state.cal.month = d.getMonth();
  render();
  if (focus) focusKey(`day-${date}`);
}

function shiftMonth(delta) {
  const d = new Date(state.cal.year, state.cal.month + delta, 1);
  state.cal.year = d.getFullYear();
  state.cal.month = d.getMonth();
  render();
}

// ---------- Practice pages (LeetCode, USACO) ----------

// Each difficulty gets a marker shape so it's identifiable without colour;
// colour is reserved for within (blue) / over (yellow) the limit.
function shapeMarkup(index, cx, cy, r, attrs = '') {
  switch (index % 4) {
    case 0: return `<circle cx="${cx}" cy="${cy}" r="${r}" ${attrs}/>`;
    case 1: {
      const s = r * 0.9;
      return `<rect x="${cx - s}" y="${cy - s}" width="${2 * s}" height="${2 * s}" rx="1.5" ${attrs}/>`;
    }
    case 2: {
      const s = r * 1.25;
      return `<path d="M${cx} ${cy - s}L${cx + s} ${cy}L${cx} ${cy + s}L${cx - s} ${cy}Z" ${attrs}/>`;
    }
    default: {
      const s = r * 1.2;
      return `<path d="M${cx} ${cy - s}L${cx + s} ${cy + s * 0.75}L${cx - s} ${cy + s * 0.75}Z" ${attrs}/>`;
    }
  }
}

// Colour class for a difficulty, e.g. lv-leetcode-easy (see styles.css).
function levelClass(trackId, levelId) {
  return `lv-${trackId}-${levelId}`;
}

function shapeIcon(index, trackId, levelId) {
  return `<svg class="${levelClass(trackId, levelId)}" viewBox="0 0 12 12" aria-hidden="true">${shapeMarkup(index, 6, 6, 4.6)}</svg>`;
}

function levelIndex(track, levelId) {
  return track.levels.findIndex((l) => l.id === levelId);
}

function shortDate(iso) {
  const d = L.parseISODate(iso);
  return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}`;
}

function catalogLine(trackId) {
  const list = catalogFor(trackId);
  const status = list.length
    ? `Problem list: ${list.length.toLocaleString('en-AU')} ${L.getTrack(trackId).name} problems, updated ${esc(L.formatDateLong(L.toISODate(new Date(state.catalog.fetchedAt))))}.`
    : 'Problem list not available.';
  return `<p class="catalog-line">${status} <button type="button" class="link-btn" data-action="refresh-catalog" data-key="refresh-catalog"${state.refreshing ? ' disabled' : ''}>${state.refreshing ? 'Refreshing…' : 'Refresh list'}</button></p>`;
}

async function refreshCatalog() {
  state.refreshing = true;
  render();
  const res = await window.api.refreshCatalog();
  state.refreshing = false;
  if (res.ok) {
    state.catalog = res.catalog;
    toast(`Problem list updated: ${res.catalog.leetcode.length.toLocaleString('en-AU')} LeetCode, ${res.catalog.usaco.length} USACO`);
  } else {
    toast(res.error, 'error');
  }
  render();
}

function renderPractice(trackId) {
  const track = L.getTrack(trackId);
  const limits = state.data.limits;
  const own = state.data.problems.filter((p) => p.trackId === trackId);
  const stats = L.trackStats(state.data.problems, trackId, limits);
  const pct = stats.count ? Math.round((stats.within / stats.count) * 100) : 0;

  const levelCells = track.levels.map((l, i) => {
    const s = stats.levels[l.id];
    const sum = s.count
      ? `<strong>${plural(s.count, 'solve')}</strong>, median ${L.formatMinutes(s.median)}${s.over ? `, ${s.over} over` : ''}`
      : 'No solves yet';
    return `
      <div class="level">
        <div class="level-name">${shapeIcon(i, trackId, l.id)}${l.name}</div>
        <label class="level-limit">Limit
          <input type="number" min="1" max="${L.MAX_MINUTES}" step="1" inputmode="numeric"
            value="${limits[trackId][l.id]}" data-limit-level="${l.id}" data-key="limit-${trackId}-${l.id}"
            aria-label="${l.name} time limit in minutes">
          min
        </label>
        <div class="level-sum">${sum}</div>
      </div>`;
  }).join('');

  const sorted = L.sortEntries(own);
  const expanded = state.expandedSolves.has(trackId);
  const shown = expanded ? sorted : sorted.slice(0, SOLVE_LIMIT);
  const rows = shown.map((p) => {
    const limit = L.limitFor(limits, p);
    const over = p.minutes > limit;
    const level = L.getLevel(trackId, p.levelId);
    return `
      <li class="solve">
        <div class="solve-date num">${esc(L.formatDateLong(p.date))}</div>
        <div class="solve-level">${shapeIcon(levelIndex(track, p.levelId), trackId, p.levelId)}${level.name}</div>
        <div class="solve-name">${solveName(p)}</div>
        <div class="solve-time">${over ? `<span class="over-tag">${L.formatMinutes(p.minutes - limit)} over</span>` : ''}${L.formatMinutes(p.minutes)}</div>
        <div class="entry-actions">
          <button type="button" class="icon-btn" data-action="edit-solve" data-id="${p.id}" data-key="edit-${p.id}" title="Edit solve" aria-label="Edit solve">${icon('edit')}</button>
          <button type="button" class="icon-btn danger" data-action="delete-solve" data-id="${p.id}" data-key="delete-${p.id}" title="Delete solve" aria-label="Delete solve">${icon('trash')}</button>
        </div>
      </li>`;
  }).join('');

  let list;
  if (!own.length) {
    list = `
      <div class="empty-state">
        <h2>No ${track.name} solves yet</h2>
        <p>Click 'Log a solve' after each problem. It'll show up on the chart against your limit.</p>
      </div>`;
  } else {
    list = `<ul class="solves">${rows}</ul>`;
    if (own.length > SOLVE_LIMIT) {
      list += `
        <div class="entries-more">
          <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-solves" data-key="more-solves-${trackId}">
            ${expanded ? `Show latest ${SOLVE_LIMIT}` : `Show all ${own.length} solves`}
          </button>
        </div>`;
    }
  }

  el.practiceRoot.innerHTML = `
    <div class="practice-head">
      <div>
        <h2>${track.name}</h2>
        <p>${stats.count ? `${plural(stats.count, 'solve')}, ${stats.within} within limit (${pct}%)` : 'Log each problem you solve and how long it took.'}</p>
        ${catalogLine(trackId)}
      </div>
      <button type="button" class="btn btn-primary" data-action="log-solve" data-key="log-solve">Log a solve</button>
    </div>

    <div class="levels">${levelCells}</div>

    <div class="chart-card">
      <div class="chart-top">
        <h3 class="chart-title">Minutes per solve</h3>
        <div class="chart-legend" aria-hidden="true">
          ${track.levels.map((l, i) => `<span>${shapeIcon(i, trackId, l.id)}${l.name}</span>`).join("")}
          <span><i class="key-line"></i>Limit</span>
        </div>
      </div>
      <div id="chart-host"></div>
    </div>

    <h3 class="section-title">Solves</h3>
    ${list}`;

  // Size the chart to the space it actually has.
  const host = document.getElementById('chart-host');
  host.innerHTML = practiceChart(track, L.chronological(own), limits[trackId], host.clientWidth);
}

function practiceChart(track, solves, trackLimits, width) {
  if (!solves.length) {
    return `<div class="chart-empty">Your solves will appear here, one dot each,<br>with a dotted line at each difficulty's limit.</div>`;
  }

  const W = Math.max(width, 420);
  const H = 300;
  const m = { top: 14, right: 104, bottom: 30, left: 40 };
  const pw = W - m.left - m.right;
  const ph = H - m.top - m.bottom;

  const limitValues = track.levels.map((l) => trackLimits[l.id]);
  const scale = L.niceScale(Math.max(...solves.map((s) => s.minutes), ...limitValues) * 1.08, 5);
  const y = (v) => m.top + ph - (v / scale.max) * ph;
  const pad = Math.min(24, pw / 8);
  const x = (i) => (solves.length === 1
    ? m.left + pw / 2
    : m.left + pad + (i / (solves.length - 1)) * (pw - 2 * pad));

  const parts = [];

  // Gridlines + y ticks (solid hairlines, recessive)
  for (const t of scale.ticks) {
    const ty = y(t);
    parts.push(`<line class="grid" x1="${m.left}" x2="${m.left + pw}" y1="${ty}" y2="${ty}"/>`);
    parts.push(`<text class="axis-text" x="${m.left - 8}" y="${ty + 4}" text-anchor="end">${t}</text>`);
  }

  // X labels: first, middle and last solve dates
  const xIdx = solves.length > 2 ? [0, Math.floor((solves.length - 1) / 2), solves.length - 1] : solves.map((_, i) => i);
  for (const i of [...new Set(xIdx)]) {
    const anchor = solves.length === 1 ? 'middle' : i === 0 ? 'start' : i === solves.length - 1 ? 'end' : 'middle';
    parts.push(`<text class="axis-text" x="${x(i)}" y="${H - 8}" text-anchor="${anchor}">${shortDate(solves[i].date)}</text>`);
  }

  // Limit lines, one per difficulty, labelled at the right edge.
  // Labels that would overlap are spread apart, keeping their order.
  const labels = track.levels
    .map((l, i) => ({ l, i, y: y(trackLimits[l.id]) }))
    .sort((a, b) => a.y - b.y);
  const GAP = 14;
  labels[0].ly = labels[0].y;
  for (let k = 1; k < labels.length; k++) {
    labels[k].ly = Math.max(labels[k].y, labels[k - 1].ly + GAP);
  }
  for (const lab of labels) {
    parts.push(`<line class="limit-line ${levelClass(track.id, lab.l.id)}" x1="${m.left}" x2="${m.left + pw}" y1="${lab.y}" y2="${lab.y}"/>`);
    const lx = m.left + pw + 10;
    parts.push(`<g transform="translate(${lx} ${lab.ly})"><g class="limit-shape ${levelClass(track.id, lab.l.id)}">${shapeMarkup(lab.i, 4, 0, 3.6, 'fill="currentColor"')}</g>`
      + `<text class="limit-label" x="13" y="4">${lab.l.name} ${trackLimits[lab.l.id]}m</text></g>`);
  }

  // Points: a 24px transparent hit area, then the visible mark.
  solves.forEach((s, i) => {
    const li = levelIndex(track, s.levelId);
    const over = s.minutes > trackLimits[s.levelId];
    const cx = x(i), cy = y(s.minutes);
    parts.push(`<circle class="hit" cx="${cx}" cy="${cy}" r="12" data-pid="${s.id}" tabindex="${i === solves.length - 1 ? 0 : -1}" role="img"
      aria-label="${esc(s.name)}, ${L.getLevel(track.id, s.levelId).name}, ${L.formatMinutes(s.minutes)}, ${over ? 'over' : 'within'} limit"/>`);
    parts.push(shapeMarkup(li, cx, cy, 5, `class="pt ${levelClass(track.id, s.levelId)}"`));
  });

  return `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="Minutes per ${track.name} solve, oldest to newest">${parts.join('')}</svg>`;
}

function showChartTip(hit, clientX, clientY) {
  const p = problemById(hit.dataset.pid);
  if (!p) return;
  const limit = L.limitFor(state.data.limits, p);
  const level = L.getLevel(p.trackId, p.levelId);
  const diff = p.minutes - limit;

  const tip = el.chartTip;
  tip.replaceChildren();
  const add = (cls, text) => {
    const d = document.createElement('div');
    d.className = cls;
    d.textContent = text;
    tip.appendChild(d);
  };
  add('tip-value', L.formatMinutes(p.minutes));
  add('tip-name', p.name);
  add('tip-meta', `${level.name}, limit ${L.formatMinutes(limit)}: ${diff > 0 ? `${L.formatMinutes(diff)} over` : diff === 0 ? 'right on it' : `${L.formatMinutes(-diff)} under`}`);
  add('tip-meta', L.formatDateLong(p.date));
  tip.hidden = false;

  const r = tip.getBoundingClientRect();
  let left = clientX + 14;
  let top = clientY - r.height - 10;
  if (left + r.width > window.innerWidth - 8) left = clientX - r.width - 14;
  if (top < 8) top = clientY + 16;
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${top}px`;
}

function hideChartTip() {
  el.chartTip.hidden = true;
}

el.practiceRoot.addEventListener('pointerover', (ev) => {
  if (ev.target.classList && ev.target.classList.contains('hit')) showChartTip(ev.target, ev.clientX, ev.clientY);
});
el.practiceRoot.addEventListener('pointermove', (ev) => {
  if (ev.target.classList && ev.target.classList.contains('hit')) showChartTip(ev.target, ev.clientX, ev.clientY);
});
el.practiceRoot.addEventListener('pointerout', (ev) => {
  if (ev.target.classList && ev.target.classList.contains('hit')) hideChartTip();
});
el.practiceRoot.addEventListener('focusin', (ev) => {
  if (ev.target.classList && ev.target.classList.contains('hit')) {
    const r = ev.target.getBoundingClientRect();
    showChartTip(ev.target, r.left + r.width / 2, r.top + r.height / 2);
  }
});
el.practiceRoot.addEventListener('focusout', (ev) => {
  if (ev.target.classList && ev.target.classList.contains('hit')) hideChartTip();
});

// Clicking a dot edits that solve; arrow keys move between dots.
el.practiceRoot.addEventListener('click', (ev) => {
  if (ev.target.classList && ev.target.classList.contains('hit')) {
    hideChartTip();
    openSolveForm(state.view, problemById(ev.target.dataset.pid));
  }
});
el.practiceRoot.addEventListener('keydown', (ev) => {
  const t = ev.target;
  if (!t.classList || !t.classList.contains('hit')) return;
  if (ev.key === 'Enter' || ev.key === ' ') {
    ev.preventDefault();
    openSolveForm(state.view, problemById(t.dataset.pid));
    return;
  }
  const step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  const hits = [...el.practiceRoot.querySelectorAll('.hit')];
  const next = hits[hits.indexOf(t) + step];
  if (next) {
    t.setAttribute('tabindex', '-1');
    next.setAttribute('tabindex', '0');
    next.focus();
  }
});

// Limits save when the field is committed (Enter or leaving it).
el.practiceRoot.addEventListener('change', (ev) => {
  const input = ev.target;
  if (!input.dataset || !input.dataset.limitLevel) return;
  const trackId = state.view;
  const res = L.validateLimit(input.value);
  if (!res.ok) {
    input.value = state.data.limits[trackId][input.dataset.limitLevel];
    toast(res.error, 'error');
    return;
  }
  state.data.limits[trackId][input.dataset.limitLevel] = res.value;
  commit();
});

let resizeFrame = 0;
window.addEventListener('resize', () => {
  if (!TRACK_IDS.includes(state.view)) return;
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(render);
});
document.querySelector('.main').addEventListener('scroll', hideChartTip, { passive: true });

function catalogFor(trackId) {
  return state.catalog ? state.catalog[trackId] || [] : [];
}

function openSolveForm(trackId, problem = null) {
  const track = L.getTrack(trackId);
  const editing = !!problem;
  const values = editing
    ? { name: problem.name, levelId: problem.levelId, minutes: problem.minutes, date: problem.date, url: problem.url || '' }
    : { name: '', levelId: state.lastLevel[trackId] || track.levels[0].id, minutes: '', date: state.today, url: '' };
  const list = catalogFor(trackId);

  // How often each problem has been logged already, keyed by link.
  const solvedCount = new Map();
  for (const p of state.data.problems) {
    if (p.trackId === trackId && p.url) solvedCount.set(p.url, (solvedCount.get(p.url) || 0) + 1);
  }

  const choices = track.levels.map((l, i) => `
    <label class="choice">
      <input type="radio" name="levelId" value="${l.id}"${l.id === values.levelId ? ' checked' : ''}>
      <span>${shapeIcon(i, trackId, l.id)}${l.name}<span class="sr-only">, limit ${state.data.limits[trackId][l.id]} minutes</span></span>
    </label>`).join('');

  const hint = list.length
    ? `Type a number or name to search ${list.length.toLocaleString('en-AU')} ${track.name} problems, or enter your own.`
    : 'Enter the problem name.';

  const form = openModal(`
    <h2 id="modal-title">${editing ? 'Edit solve' : `Log a ${track.name} solve`}</h2>
    <div class="field">
      <label for="f-pname" id="f-pname-label">Problem</label>
      <div class="combo">
        <input id="f-pname" name="name" type="text" maxlength="200" autocomplete="off" spellcheck="false"
          role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="f-plist" aria-describedby="f-pname-hint"
          value="${esc(values.name)}" placeholder="${trackId === 'leetcode' ? 'e.g. 146 or LRU Cache' : 'e.g. Candy Cane Feast'}">
        <ul id="f-plist" class="combo-list" role="listbox" aria-labelledby="f-pname-label" hidden></ul>
      </div>
      <p class="field-hint" id="f-pname-hint">${hint}</p>
      <p class="field-error" data-error-for="name"></p>
    </div>
    <div class="field">
      <label for="f-url">Link <span class="optional">Optional</span></label>
      <input id="f-url" name="url" type="url" autocomplete="off" spellcheck="false" value="${esc(values.url)}" placeholder="https://">
      <p class="field-error" data-error-for="url"></p>
    </div>
    <div class="field">
      <span class="field-label" id="f-level-label">Difficulty</span>
      <div class="choices" role="radiogroup" aria-labelledby="f-level-label" data-group="levelId">${choices}</div>
      <p class="field-error" data-error-for="levelId"></p>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="f-min">Minutes taken</label>
        <input id="f-min" name="minutes" type="number" inputmode="numeric" min="1" step="1" value="${esc(values.minutes)}" placeholder="e.g. 30">
        <p class="field-error" data-error-for="minutes"></p>
      </div>
      <div class="field">
        <label for="f-pdate">Date</label>
        <input id="f-pdate" name="date" type="date" value="${esc(values.date)}">
        <p class="field-error" data-error-for="date"></p>
      </div>
    </div>
    <div class="modal-actions">
      <span class="hint"><kbd>Ctrl</kbd> + <kbd>Enter</kbd> to save</span>
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">${editing ? 'Save changes' : 'Save solve'}</button>
    </div>`, {
    initialFocus: editing ? '#f-min' : '#f-pname',
    onSubmit(f) {
      combo.close();
      const checked = f.querySelector('input[name="levelId"]:checked');
      const result = L.validateProblem(trackId, {
        name: f.elements.name.value,
        levelId: checked ? checked.value : '',
        minutes: f.elements.minutes.value,
        date: f.elements.date.value,
        url: f.elements.url.value,
      });
      const fields = ['name', 'url', 'levelId', 'minutes', 'date'];
      fields.forEach((n) => setFieldError(f, n, result.errors[n]));
      if (!result.ok) {
        const first = fields.find((n) => result.errors[n]);
        (first === 'levelId' ? f.querySelector('input[name="levelId"]') : f.elements[first]).focus();
        return false;
      }

      const v = result.value;
      if (editing) {
        Object.assign(problem, v);
      } else {
        state.data.problems.push({
          id: newId('p'), trackId, ...v, createdAt: new Date().toISOString(),
        });
      }
      state.lastLevel[trackId] = v.levelId;

      const limit = state.data.limits[trackId][v.levelId];
      const levelName = L.getLevel(trackId, v.levelId).name;
      const verdict = v.minutes > limit
        ? `${L.formatMinutes(v.minutes - limit)} over the ${levelName} limit`
        : `within the ${levelName} limit`;
      toast(`${editing ? 'Solve updated' : 'Solve logged'}: ${verdict}`);
      commit();
      return true;
    },
  });

  const combo = problemCombobox(form, trackId, list, solvedCount);

  form.addEventListener('input', (ev) => {
    if (ev.target.name) setFieldError(form, ev.target.name, '');
  });
  form.addEventListener('change', (ev) => {
    if (ev.target.name === 'levelId') setFieldError(form, 'levelId', '');
  });
}

// Searchable problem picker (ARIA combobox). Picking a problem fills the name,
// link and difficulty; free text is still allowed.
function problemCombobox(form, trackId, list, solvedCount) {
  const track = L.getTrack(trackId);
  const input = form.elements.name;
  const listbox = form.querySelector('#f-plist');
  const urlInput = form.elements.url;
  let matches = [];
  let active = -1;
  let autoUrl = null; // the link we filled in, so it can be cleared if the name changes

  function isOpen() {
    return !listbox.hidden;
  }

  function close() {
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function setActive(i) {
    active = i;
    [...listbox.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    const li = listbox.children[i];
    if (li) {
      input.setAttribute('aria-activedescendant', li.id);
      li.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function renderList() {
    matches = L.searchCatalog(trackId, list, input.value, 8);
    if (!matches.length) {
      close();
      return;
    }
    listbox.innerHTML = matches.map((item, i) => {
      const level = L.getLevel(trackId, item.d);
      const idx = track.levels.findIndex((l) => l.id === item.d);
      const solved = solvedCount.get(L.catalogUrl(trackId, item)) || 0;
      return `
        <li id="f-opt-${i}" class="combo-opt" role="option" aria-selected="false" data-index="${i}">
          ${shapeIcon(idx, trackId, item.d)}
          <span class="combo-label">${esc(L.catalogLabel(trackId, item))}</span>
          ${item.p ? '<span class="tag">Premium</span>' : ''}
          ${solved ? `<span class="tag">Solved ${solved}×</span>` : ''}
          <span class="combo-level">${level.name}</span>
        </li>`;
    }).join('');
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(0);
  }

  function pick(i) {
    const item = matches[i];
    if (!item) return;
    input.value = L.catalogLabel(trackId, item);
    autoUrl = L.catalogUrl(trackId, item);
    urlInput.value = autoUrl;
    const radio = form.querySelector(`input[name="levelId"][value="${item.d}"]`);
    if (radio) radio.checked = true;
    ['name', 'url', 'levelId'].forEach((n) => setFieldError(form, n, ''));
    close();
    form.elements.minutes.focus();
  }

  input.addEventListener('input', () => {
    // Typing over a picked problem drops the link that was filled in for it.
    if (autoUrl && urlInput.value === autoUrl) urlInput.value = '';
    autoUrl = null;
    renderList();
  });

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!isOpen()) {
        renderList();
        return;
      }
      const step = ev.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + matches.length) % matches.length);
    } else if (ev.key === 'Enter' && !ev.ctrlKey && isOpen() && active >= 0) {
      ev.preventDefault();
      ev.stopPropagation();
      pick(active);
    } else if (ev.key === 'Escape' && isOpen()) {
      // Close the list only, not the whole dialog.
      ev.preventDefault();
      ev.stopPropagation();
      close();
    } else if (ev.key === 'Tab') {
      close();
    }
  });

  input.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement !== input) close();
  }, 0));

  // mousedown keeps focus in the input so the click can pick.
  listbox.addEventListener('mousedown', (ev) => ev.preventDefault());
  listbox.addEventListener('click', (ev) => {
    const li = ev.target.closest('.combo-opt');
    if (li) pick(Number(li.dataset.index));
  });
  listbox.addEventListener('mousemove', (ev) => {
    const li = ev.target.closest('.combo-opt');
    if (li && Number(li.dataset.index) !== active) setActive(Number(li.dataset.index));
  });

  return { isOpen, close };
}

async function deleteSolve(problem) {
  const ok = await confirmDialog({
    title: 'Delete this solve?',
    message: `${esc(problem.name)}, ${L.formatMinutes(problem.minutes)} on ${esc(L.formatDateLong(problem.date))}.`,
    confirmLabel: 'Delete solve',
    danger: true,
  });
  if (!ok) return;
  state.data.problems = state.data.problems.filter((p) => p.id !== problem.id);
  commit();
  toast('Solve deleted');
}

// ---------- Modal ----------

let modalState = null;

// Opens the shared <dialog>. onSubmit(form) returns true to close.
function openModal(html, { onSubmit, onClose, initialFocus } = {}) {
  const returnKey = document.activeElement && document.activeElement.dataset
    ? document.activeElement.dataset.key : null;
  const returnEl = document.activeElement;

  el.modal.innerHTML = `<form novalidate>${html}</form>`;
  const form = el.modal.querySelector('form');
  modalState = { onClose, returnKey, returnEl };

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!onSubmit || onSubmit(form) !== false) closeModal(true);
  });
  form.querySelectorAll('[data-modal-cancel]').forEach((b) => b.addEventListener('click', () => closeModal(false)));

  el.modal.showModal();
  const focusEl = initialFocus ? form.querySelector(initialFocus) : form.querySelector('input, textarea, select, button.btn-primary, button.btn-danger');
  if (focusEl) focusEl.focus();
  return form;
}

function closeModal(confirmed) {
  if (!modalState) return;
  const { onClose, returnKey, returnEl } = modalState;
  modalState = null;
  el.modal.close();
  if (onClose) onClose(confirmed);
  // Return focus to whatever opened the modal (it may have been re-rendered).
  if (returnEl && document.contains(returnEl)) returnEl.focus();
  else if (returnKey) focusKey(returnKey);
}

el.modal.addEventListener('cancel', (ev) => {
  ev.preventDefault();
  closeModal(false);
});
el.modal.addEventListener('click', (ev) => {
  if (ev.target === el.modal) closeModal(false); // backdrop click
});
el.modal.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    el.modal.querySelector('form').requestSubmit();
  }
});

function confirmDialog({ title, message, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    openModal(`
      <h2 id="modal-title">${esc(title)}</h2>
      <p class="modal-text">${message}</p>
      <div class="modal-actions">
        <button type="button" class="btn" data-modal-cancel>Cancel</button>
        <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(confirmLabel)}</button>
      </div>`, { onClose: resolve, initialFocus: 'button[type="submit"]' });
  });
}

function infoDialog({ title, message }) {
  return new Promise((resolve) => {
    openModal(`
      <h2 id="modal-title">${esc(title)}</h2>
      <p class="modal-text">${message}</p>
      <div class="modal-actions">
        <button type="submit" class="btn btn-primary">OK</button>
      </div>`, { onClose: () => resolve() });
  });
}

function setFieldError(form, name, message) {
  let input = form.elements[name];
  // A radio group is marked on its container.
  if (input instanceof RadioNodeList) input = form.querySelector(`[data-group="${name}"]`);
  const err = form.querySelector(`[data-error-for="${name}"]`);
  if (input) {
    input.classList.toggle('invalid', !!message);
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
  }
  if (err) err.textContent = message || '';
}

// ---------- Entry form ----------

// goalId: fixed goal context (from a goal card), or null to show a goal picker.
// subgoalId: pre-selects a sub-goal (from a sub-goal's Log button).
function openEntryForm({ goalId = null, date = state.today, entry = null, subgoalId = null }) {
  const editing = !!entry;
  const goals = state.data.goals;
  if (!goals.length) {
    toast('Add a goal first, then log hours against it.');
    setView('goals');
    el.newGoalInput.focus();
    return;
  }

  const fixedGoal = editing ? null : (goalId ? goalById(goalId) : null);
  const selectedGoal = editing ? entry.goalId : goalId;
  const pickable = goals.filter((g) => !g.archived || g.id === selectedGoal);
  const presetSub = editing ? entry.subgoalId : subgoalId;
  const presetSubObj = fixedGoal && presetSub ? fixedGoal.subgoals.find((s) => s.id === presetSub) : null;

  const goalField = fixedGoal ? '' : `
    <div class="field">
      <label for="f-goal">Goal</label>
      <select id="f-goal" name="goal">
        ${pickable.map((g) => `<option value="${g.id}"${g.id === selectedGoal ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}
      </select>
    </div>`;

  const values = editing
    ? { date: entry.date, hours: entry.hours, description: entry.description }
    : { date, hours: '', description: '' };

  const form = openModal(`
    <h2 id="modal-title">${editing ? 'Edit entry' : 'Log hours'}</h2>
    ${fixedGoal ? `<p class="modal-sub">${esc(fixedGoal.name)}${presetSubObj ? `, ${esc(presetSubObj.name)}` : ''}</p>` : ''}
    ${goalField}
    <div class="field" id="f-sub-field" hidden>
      <label for="f-sub">Sub-goal</label>
      <select id="f-sub" name="subgoal"></select>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="f-date">Date</label>
        <input id="f-date" name="date" type="date" value="${esc(values.date)}" required>
        <p class="field-error" data-error-for="date"></p>
      </div>
      <div class="field">
        <label for="f-hours">Hours</label>
        <input id="f-hours" name="hours" type="number" inputmode="decimal" step="0.25" min="0.25" max="24" value="${esc(values.hours)}" placeholder="e.g. 1.5" required>
        <p class="field-error" data-error-for="hours"></p>
      </div>
    </div>
    <div class="field">
      <label for="f-desc">What did you do? <span class="optional" id="f-desc-optional" hidden>Optional</span></label>
      <textarea id="f-desc" name="description" rows="4" placeholder="What did you actually do?">${esc(values.description)}</textarea>
      <p class="field-error" data-error-for="description"></p>
    </div>
    <div class="modal-actions">
      <span class="hint"><kbd>Ctrl</kbd> + <kbd>Enter</kbd> to save</span>
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">${editing ? 'Save changes' : 'Save entry'}</button>
    </div>`, {
    initialFocus: editing ? '#f-desc' : '#f-hours',
    onSubmit(f) {
      const result = L.validateEntry({
        date: f.elements.date.value,
        hours: f.elements.hours.value,
        description: f.elements.description.value,
        subgoalId: currentSub(),
      });
      ['date', 'hours', 'description'].forEach((n) => setFieldError(f, n, result.errors[n]));
      if (!result.ok) {
        const first = ['date', 'hours', 'description'].find((n) => result.errors[n]);
        f.elements[first].focus();
        return false;
      }

      const targetGoal = currentGoal();
      const { date: d, hours, description, subgoalId: sub } = result.value;
      const subName = sub ? targetGoal.subgoals.find((s) => s.id === sub).name : null;
      if (editing) {
        Object.assign(entry, { goalId: targetGoal.id, subgoalId: sub, date: d, hours, description });
        toast('Entry updated');
      } else {
        state.data.entries.push({
          id: newId('e'),
          goalId: targetGoal.id,
          subgoalId: sub,
          date: d,
          hours,
          description,
          createdAt: new Date().toISOString(),
        });
        toast(`Logged ${L.formatHours(hours)} h${subName ? ` to ${subName}` : ''}`);
      }
      commit();
      return true;
    },
  });

  const subField = form.querySelector('#f-sub-field');
  const subSelect = form.elements.subgoal;
  const optional = form.querySelector('#f-desc-optional');
  const desc = form.elements.description;

  function currentGoal() {
    return fixedGoal || goalById(form.elements.goal.value);
  }
  function currentSub() {
    return subField.hidden ? null : subSelect.value || null;
  }
  // The description is optional once a sub-goal is chosen.
  function syncDescription() {
    const sub = currentSub();
    optional.hidden = !sub;
    desc.placeholder = sub ? 'Add a note if you like' : 'What did you actually do?';
    if (sub) setFieldError(form, 'description', '');
  }
  // Show the sub-goal picker only when the chosen goal has sub-goals.
  function syncSubgoals(preselect) {
    const g = currentGoal();
    const subs = g ? g.subgoals : [];
    subField.hidden = !subs.length;
    subSelect.innerHTML = `<option value="">None, log to the goal itself</option>`
      + subs.map((s) => `<option value="${s.id}"${s.id === preselect ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    syncDescription();
  }

  syncSubgoals(presetSub);
  subSelect.addEventListener('change', syncDescription);
  if (form.elements.goal) form.elements.goal.addEventListener('change', () => syncSubgoals(null));

  // Clear a field's error as soon as it's edited.
  form.addEventListener('input', (ev) => {
    if (ev.target.name) setFieldError(form, ev.target.name, '');
  });
}

// ---------- Goal actions ----------

function addGoal(name) {
  const res = L.validateGoalName(name);
  if (!res.ok) {
    el.newGoalError.textContent = res.error;
    el.newGoalInput.classList.add('invalid');
    el.newGoalInput.focus();
    return;
  }
  state.data.goals.unshift({
    id: newId('g'), name: res.value, createdAt: state.today, archived: false, subgoals: [], linkedTracks: [],
  });
  el.newGoalInput.value = '';
  commit();
  toast('Goal added');
}

function renameGoal(goal) {
  openModal(`
    <h2 id="modal-title">Rename goal</h2>
    <div class="field">
      <label for="f-name">Name</label>
      <input id="f-name" name="name" type="text" maxlength="120" value="${esc(goal.name)}" autocomplete="off">
      <p class="field-error" data-error-for="name"></p>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">Rename</button>
    </div>`, {
    onSubmit(f) {
      const res = L.validateGoalName(f.elements.name.value);
      setFieldError(f, 'name', res.ok ? '' : res.error);
      if (!res.ok) return false;
      goal.name = res.value;
      commit();
      return true;
    },
  });
  el.modal.querySelector('#f-name').select();
}

async function deleteGoal(goal) {
  const own = state.data.entries.filter((e) => e.goalId === goal.id);
  const detail = own.length
    ? `This also deletes its <strong>${own.length} logged ${own.length === 1 ? 'entry' : 'entries'}</strong> (${L.formatHours(L.sumHours(own))} h). This can't be undone.`
    : 'It has no logged entries. This can\'t be undone.';
  const ok = await confirmDialog({
    title: `Delete "${goal.name}"?`,
    message: detail,
    confirmLabel: 'Delete goal',
    danger: true,
  });
  if (!ok) return;
  state.data.goals = state.data.goals.filter((g) => g.id !== goal.id);
  state.data.entries = state.data.entries.filter((e) => e.goalId !== goal.id);
  state.data.schedules = (state.data.schedules || []).filter((s) => s.goalId !== goal.id);
  state.expanded.delete(goal.id);
  commit();
  toast('Goal deleted');
}

// Shared add/rename dialog for sub-goals.
function subgoalDialog(goal, sub = null) {
  openModal(`
    <h2 id="modal-title">${sub ? 'Rename sub-goal' : 'Add a sub-goal'}</h2>
    <p class="modal-sub">${esc(goal.name)}</p>
    <div class="field">
      <label for="f-sname">Name</label>
      <input id="f-sname" name="name" type="text" maxlength="120" autocomplete="off" value="${sub ? esc(sub.name) : ''}" placeholder="e.g. Mental maths">
      <p class="field-error" data-error-for="name"></p>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">${sub ? 'Rename' : 'Add sub-goal'}</button>
    </div>`, {
    onSubmit(f) {
      const res = L.validateSubgoalName(f.elements.name.value, goal, sub ? sub.id : undefined);
      setFieldError(f, 'name', res.ok ? '' : res.error);
      if (!res.ok) return false;
      if (sub) {
        sub.name = res.value;
      } else {
        goal.subgoals.push({ id: newId('s'), name: res.value });
        toast(`Added ${res.value}`);
      }
      commit();
      return true;
    },
  });
  if (sub) el.modal.querySelector('#f-sname').select();
}

async function deleteSubgoal(goal, sub) {
  const own = state.data.entries.filter((e) => e.goalId === goal.id && e.subgoalId === sub.id);
  const ok = await confirmDialog({
    title: `Delete "${sub.name}"?`,
    message: own.length
      ? `Its ${own.length} ${own.length === 1 ? 'entry' : 'entries'} (${L.formatHours(L.sumHours(own))} h) stay on <strong>${esc(goal.name)}</strong>, logged to the goal directly. Entries without a description get "${esc(sub.name)}" as their description.`
      : 'It has no logged hours.',
    confirmLabel: 'Delete sub-goal',
    danger: true,
  });
  if (!ok) return;
  for (const e of own) {
    if (!e.description) e.description = sub.name;
    e.subgoalId = null;
  }
  goal.subgoals = goal.subgoals.filter((s) => s.id !== sub.id);
  commit();
  toast('Sub-goal deleted');
}

function setTrackLink(goal, trackId, on) {
  const set = new Set(goal.linkedTracks);
  if (on) set.add(trackId); else set.delete(trackId);
  goal.linkedTracks = L.TRACKS.map((t) => t.id).filter((id) => set.has(id));
  commit();
  const name = L.getTrack(trackId).name;
  toast(on ? `${name} solves now count towards ${goal.name}` : `${name} solves no longer count towards ${goal.name}`);
}

async function deleteEntry(entry) {
  const ok = await confirmDialog({
    title: 'Delete this entry?',
    message: `${esc(L.formatDateLong(entry.date))}, ${L.formatHours(entry.hours)} h: “${esc(entry.description)}”`,
    confirmLabel: 'Delete entry',
    danger: true,
  });
  if (!ok) return;
  state.data.entries = state.data.entries.filter((e) => e.id !== entry.id);
  commit();
  toast('Entry deleted');
}

// ---------- Backup ----------

async function exportData() {
  const res = await window.api.exportData(state.data);
  if (res.canceled) return;
  if (res.ok) toast('Data exported');
  else toast(`Couldn't export: ${res.error}`, 'error');
}

function describeData(d) {
  const entries = `${d.entries.length} ${d.entries.length === 1 ? 'entry' : 'entries'}`;
  const plans = plural((d.schedules || []).length, 'plan');
  return `${plural(d.goals.length, 'goal')}, ${entries}, ${plural(d.problems.length, 'solve')} and ${plans}`;
}

async function importData() {
  const res = await window.api.importData();
  if (res.canceled) return;
  if (!res.ok) {
    await infoDialog({ title: 'Couldn\'t import that file', message: esc(res.error) });
    return;
  }
  const cur = state.data;
  const ok = await confirmDialog({
    title: 'Replace all your data?',
    message: `The file has ${describeData(res.data)}. It will replace your current ${describeData(cur)}.`,
    confirmLabel: 'Replace data',
    danger: true,
  });
  if (!ok) return;
  state.data = res.data;
  state.expanded.clear();
  commit();
  toast('Data imported');
}

// ---------- View switching ----------

function setView(view) {
  state.view = view;
  el.tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.view === view)));
  el.viewGoals.hidden = view !== 'goals';
  el.viewSchedule.hidden = view !== 'schedule';
  el.viewCalendar.hidden = view !== 'calendar';
  el.viewPractice.hidden = !TRACK_IDS.includes(view);
  if (!el.viewPractice.hidden) el.viewPractice.setAttribute('aria-labelledby', `tab-${view}`);
  render();
}

// ---------- Events ----------

el.tabs.forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

el.newGoalForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  addGoal(el.newGoalInput.value);
});
el.newGoalInput.addEventListener('input', () => {
  el.newGoalError.textContent = '';
  el.newGoalInput.classList.remove('invalid');
});

document.getElementById('export-btn').addEventListener('click', exportData);
document.getElementById('import-btn').addEventListener('click', importData);
el.dataPath.addEventListener('click', () => window.api.revealDataFile());

document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn || el.modal.contains(btn)) return;
  const id = btn.dataset.id;

  switch (btn.dataset.action) {
    case 'log': openEntryForm({ goalId: id }); break;
    case 'rename-goal': renameGoal(goalById(id)); break;
    case 'archive-goal': {
      const g = goalById(id);
      g.archived = !g.archived;
      commit();
      toast(g.archived ? 'Goal archived' : 'Goal restored');
      break;
    }
    case 'delete-goal': deleteGoal(goalById(id)); break;
    case 'toggle-more':
      if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id);
      render();
      break;
    case 'toggle-archived':
      state.showArchived = !state.showArchived;
      render();
      break;
    case 'edit-entry': openEntryForm({ entry: entryById(id) }); break;
    case 'delete-entry': deleteEntry(entryById(id)); break;
    case 'cal-prev': shiftMonth(-1); break;
    case 'cal-next': shiftMonth(1); break;
    case 'cal-today': selectDay(state.today); break;
    case 'cal-day': selectDay(btn.dataset.date); break;
    case 'cal-add': {
      if (state.cal.mode === 'targeted') break;
      // With a sub-goal picked, the form starts on that sub-goal.
      const part = state.cal.part;
      const subgoalId = part.startsWith('sub:') ? part.slice(4) : null;
      openEntryForm({ goalId: state.cal.goal || null, date: state.cal.selected, subgoalId });
      break;
    }
    case 'cal-mode':
      state.cal.mode = btn.dataset.mode === 'targeted' ? 'targeted' : 'logged';
      render();
      break;
    case 'plan-new': openPlanForm(); break;
    case 'plan-open': setView('schedule'); break;
    case 'plan-day': {
      const sid = id;
      const day = Number(btn.dataset.day);
      const cur = new Set(selectedDays(sid));
      if (cur.has(day)) cur.delete(day); else cur.add(day);
      state.planDays[sid] = [...cur].sort((a, b) => a - b);
      render();
      break;
    }
    case 'plan-add-win': addWindowsToSelected(id); break;
    case 'plan-del-win': {
      const s = scheduleById(id);
      if (!s) break;
      s.windows = s.windows.filter((w) => w.id !== btn.dataset.win);
      commit();
      break;
    }
    case 'plan-delete': deletePlan(scheduleById(id)); break;
    case 'log-solve': openSolveForm(state.view); break;
    case 'edit-solve': {
      const p = problemById(id);
      openSolveForm(p.trackId, p);
      break;
    }
    case 'delete-solve': deleteSolve(problemById(id)); break;
    case 'toggle-solves':
      if (state.expandedSolves.has(state.view)) state.expandedSolves.delete(state.view);
      else state.expandedSolves.add(state.view);
      render();
      break;
    case 'log-sub': openEntryForm({ goalId: id, subgoalId: btn.dataset.sub }); break;
    case 'add-sub': subgoalDialog(goalById(id)); break;
    case 'rename-sub': {
      const g = goalById(id);
      subgoalDialog(g, g.subgoals.find((s) => s.id === btn.dataset.sub));
      break;
    }
    case 'delete-sub': {
      const g = goalById(id);
      deleteSubgoal(g, g.subgoals.find((s) => s.id === btn.dataset.sub));
      break;
    }
    case 'open-track': setView(btn.dataset.track); break;
    case 'open-link': window.api.openLink(btn.dataset.url); break;
    case 'refresh-catalog': refreshCatalog(); break;
  }
});

// "Count LeetCode/USACO solves" switches on goal cards.
el.goalList.addEventListener('change', (ev) => {
  const input = ev.target;
  if (!input.dataset || !input.dataset.linkTrack) return;
  setTrackLink(goalById(input.dataset.goal), input.dataset.linkTrack, input.checked);
});

el.calendarRoot.addEventListener('change', (ev) => {
  if (ev.target.id === 'cal-goal') {
    state.cal.goal = ev.target.value;
    state.cal.part = '';
    render();
  } else if (ev.target.id === 'cal-part') {
    state.cal.part = ev.target.value;
    render();
  }
});

// Arrow keys move between days in the calendar grid.
el.calendarRoot.addEventListener('keydown', (ev) => {
  if (!ev.target.classList.contains('cal-day')) return;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  selectDay(L.addDays(ev.target.dataset.date, step), { focus: true });
});

// Keep "today" correct if the app stays open past midnight.
setInterval(() => {
  const now = L.todayLocal();
  if (now !== state.today) {
    state.today = now;
    render();
  }
}, 60 * 1000);

// ---------- Startup ----------

(async function init() {
  const [res, catalog] = await Promise.all([window.api.loadData(), window.api.getCatalog()]);
  state.catalog = catalog;
  state.data = res.data;
  el.dataPath.textContent = `Data: ${res.path}`;
  render();

  if (res.notice && res.notice.kind === 'corrupt') {
    await infoDialog({
      title: 'Your data file couldn\'t be read',
      message: `${esc(res.notice.message)}<br><br>The old file was kept at <strong>${esc(res.notice.path)}</strong> and the app has started with empty data. `
        + 'If you have an export, use Import data to restore it.',
    });
  } else if (res.notice && res.notice.kind === 'unreadable') {
    await infoDialog({
      title: 'Your data file couldn\'t be opened',
      message: `${esc(res.notice.message)}<br><br>Saving is turned off for this session so the file at <strong>${esc(res.notice.path)}</strong> isn't overwritten. Close the app and check the file.`,
    });
  } else if (!state.data.goals.length) {
    el.newGoalInput.focus();
  }
})();
