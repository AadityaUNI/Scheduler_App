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
  cup: '<path d="M5 9h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V9z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3.5v2M11 3.5v2M14 3.5v2"/>',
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
  cal: { year: today0.getFullYear(), month: today0.getMonth(), goal: '', part: '', selected: L.todayLocal() },
  // The Planner: the weekly plan as one Monday–Sunday week.
  planner: { goal: '' },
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
  viewPlanner: document.getElementById('view-planner'),
  plannerRoot: document.getElementById('planner-root'),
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
  else if (state.view === 'planner') renderPlanner();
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
    .map((t) => `<option value="${t}"${t === selected ? ' selected' : ''}>${t === '24:00' ? 'Midnight' : L.formatClock12(t)}</option>`)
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
      <div class="plan-toolbar-actions">
        ${plans.length ? '<button type="button" class="btn" data-action="swap-days" data-key="plan-swap">Swap days</button>' : ''}
        <button type="button" class="btn btn-primary" data-action="plan-new" data-key="plan-new">${icon('plus')}Plan a goal</button>
      </div>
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
  const auto = L.isAutoTarget(s);
  const over = !auto && placed > s.weeklyHours;
  const placedText = auto
    ? `${L.formatDuration(placed)} / week from your schedule`
    : `${L.formatDuration(placed)} placed of ${L.formatHours(s.weeklyHours)} h target`;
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
            <span class="win-range">
              <select class="win-time" data-win-edit="start" data-id="${s.id}" data-win="${w.id}" data-key="wstart-${w.id}"
                title="Change start time" aria-label="Start time, ${L.WEEKDAYS_MON[wd]}">${timeOptions('start', w.start)}</select>
              <span aria-hidden="true">–</span>
              <select class="win-time" data-win-edit="end" data-id="${s.id}" data-win="${w.id}" data-key="wend-${w.id}"
                title="Change end time" aria-label="End time, ${L.WEEKDAYS_MON[wd]}">${timeOptions('end', w.end)}</select>
            </span>
            <span class="win-hours" title="${w.breaks && w.breaks.length ? `Study time after ${L.breakMinutes(w)} min of breaks` : 'Study time'}">${L.formatDuration(L.windowStudyHours(w))}</span>
            <select class="win-shift" data-win-shift="1" data-id="${s.id}" data-win="${w.id}" data-key="wshift-${w.id}"
              title="Move this whole window, breaks included" aria-label="Shift ${L.WEEKDAYS_MON[wd]} ${esc(L.formatTimeRange(w.start, w.end))} earlier or later">${shiftOptions(w)}</select>
            <button type="button" class="btn btn-ghost btn-sm win-break-btn" data-action="win-add-break" data-id="${s.id}" data-win="${w.id}"
              data-key="addbr-${w.id}" title="Add a break inside this window">${icon('cup')}Break</button>
            ${orPicker(s, w, wd)}
            <button type="button" class="icon-btn danger" data-action="plan-del-win" data-id="${s.id}" data-win="${w.id}"
              data-key="delwin-${w.id}" title="Remove window" aria-label="Remove ${esc(w.start)} to ${esc(w.end)} on ${L.WEEKDAYS_MON[wd]}">${icon('trash')}</button>
            ${L.windowOptions(w).length ? `
            <ul class="win-opts" aria-label="Or options">
              ${L.windowOptions(w).map(goalById).filter(Boolean).map((g) => `
                <li class="win-opt">
                  <span class="opt-or">or</span><span class="win-opt-name">${esc(g.name)}</span>
                  <button type="button" class="icon-btn danger" data-action="win-del-opt" data-id="${s.id}" data-win="${w.id}" data-goal="${g.id}"
                    data-key="delopt-${w.id}-${g.id}" title="Remove option" aria-label="Remove ${esc(g.name)} as an option">${icon('trash')}</button>
                </li>`).join('')}
            </ul>` : ''}
            ${(w.breaks || []).length ? `
            <ul class="win-breaks" aria-label="Breaks">
              ${w.breaks.map((b, i) => breakRow(w, b, i, { id: s.id, win: w.id })).join('')}
            </ul>` : ''}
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
          <p class="plan-placed${over ? ' over' : ''}">${placedText}</p>
        </div>
        <div class="plan-hours-field">
          <label for="wh-${s.id}">Target</label>
          <input id="wh-${s.id}" type="number" min="0.25" max="168" step="0.25" inputmode="decimal"
            value="${auto ? '' : esc(s.weeklyHours)}" placeholder="${auto ? `Auto (${L.formatHours(placed)})` : ''}"
            title="Leave blank to use the hours from your schedule"
            data-plan-hours="${s.id}" data-key="hours-${s.id}">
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
    <p class="modal-sub">Use an existing goal or create a new one. Set a weekly hour target, or leave it blank and the hours will come from the times you schedule.</p>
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
      <label for="f-plan-hours">Hours per week <span class="optional">Optional</span></label>
      <input id="f-plan-hours" name="hours" type="number" min="0.25" max="168" step="0.25" inputmode="decimal" placeholder="Blank = work it out from my schedule">
      <p class="field-error" data-error-for="hours"></p>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">Add to schedule</button>
    </div>`, {
    initialFocus: '#f-plan-hours',
    onSubmit(f) {
      const hoursRes = L.validateWeeklyHours(f.elements.hours.value, { optional: true });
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
    const next = { id: newId('w'), weekday: day, start: wr.value.start, end: wr.value.end, breaks: [], options: [] };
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
  // Blank clears the target, so the weekly hours follow the schedule.
  const res = L.validateWeeklyHours(raw, { optional: true });
  if (!res.ok) {
    toast(res.error, 'error');
    render();
    return;
  }
  if (res.value === s.weeklyHours) return;
  s.weeklyHours = res.value;
  commit();
}

// Remember the Start/End picks so "Add to selected days" uses them and they
// survive re-renders (e.g. toggling a day chip).
function setDraftTime(sid, kind, value) {
  // Keep the window valid: moving one end past the other drags it along.
  state.windowDraft[sid] = L.adjustWindow(draftFor(sid), kind, value) || draftFor(sid);
  render();
}

// Change the start or end of a window that's already on the plan.
function updateWindow(sid, wid, kind, value) {
  const s = scheduleById(sid);
  const w = s && s.windows.find((x) => x.id === wid);
  if (!w) return;
  const next = L.adjustWindow(w, kind, value);
  if (!next) {
    render();
    return;
  }
  if (L.windowConflicts(s.windows, { ...w, ...next }, w.id)) {
    toast(`That overlaps another window on ${L.WEEKDAYS_MON[w.weekday]}.`, 'error');
    render();
    return;
  }
  const before = (w.breaks || []).length;
  w.breaks = L.moveBreaks(w, next, w.breaks);
  w.start = next.start;
  w.end = next.end;
  commit();
  const dropped = before - w.breaks.length;
  if (dropped) toast(`Removed ${plural(dropped, 'break')} that no longer fit`);
}

// ---------- Breaks inside a window ----------

// "Shift…" picker for moving a whole window (times + breaks). Offsets that
// would push it out of the day are disabled.
function shiftOptions(win) {
  return `<option value="" selected>Shift…</option>${L.SHIFT_OFFSETS
    .map((m) => `<option value="${m}"${L.shiftWindow(win, m) ? '' : ' disabled'}>${L.formatOffset(m)}</option>`)
    .join('')}`;
}

// "Or…" picker: add another goal as an option for this window's time.
// Always rendered (disabled when every goal is already on it) so the rows'
// columns stay lined up.
function orPicker(s, w, wd) {
  const taken = new Set([s.goalId, ...L.windowOptions(w)]);
  const choices = state.data.goals.filter((g) => !g.archived && !taken.has(g.id));
  return `
    <select class="win-or" data-win-or="1" data-id="${s.id}" data-win="${w.id}" data-key="wor-${w.id}"${choices.length ? '' : ' disabled'}
      title="${choices.length ? 'Add another goal you could do in this time instead' : 'Every goal is already an option here'}"
      aria-label="Add an or option to ${L.WEEKDAYS_MON[wd]} ${esc(L.formatTimeRange(w.start, w.end))}">
      <option value="" selected>Or…</option>
      ${choices.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}
    </select>`;
}

function addWindowOption(sid, wid, goalId) {
  const s = scheduleById(sid);
  const w = windowFor(sid, wid);
  if (!w || !goalById(goalId) || goalId === s.goalId) return;
  w.options = [...new Set([...L.windowOptions(w), goalId])];
  commit();
  focusKey(`wor-${w.id}`);
}

function shiftScheduleWindow(sid, wid, delta) {
  const s = scheduleById(sid);
  const w = windowFor(sid, wid);
  if (!w) return;
  const moved = L.shiftWindow(w, delta);
  if (!moved) {
    toast('That would move it past the start or end of the day.', 'error');
    render();
    return;
  }
  if (L.windowConflicts(s.windows, { ...w, ...moved }, w.id)) {
    toast(`That overlaps another window on ${L.WEEKDAYS_MON[w.weekday]}.`, 'error');
    render();
    return;
  }
  const from = L.formatTimeRange(w.start, w.end);
  Object.assign(w, moved);
  commit();
  toast(`Moved ${from} to ${L.formatTimeRange(w.start, w.end)}`);
}

function breakStartOptions(win, selected) {
  return L.breakStartChoices(win)
    .map((t) => `<option value="${t}"${t === selected ? ' selected' : ''}>${L.formatClock12(t)}</option>`)
    .join('');
}

function breakLengthOptions(selected) {
  return L.BREAK_LENGTHS
    .map((m) => `<option value="${m}"${m === selected ? ' selected' : ''}>${m} min</option>`)
    .join('');
}

// One editable break. `ref` holds the data-* that say which window it's in
// (Schedule tab); in the Planner dialog it's null and rows are found by index.
function breakRow(win, b, i, ref) {
  const where = ref ? `data-id="${ref.id}" data-win="${ref.win}"` : '';
  const key = ref ? ref.win : 'dlg';
  return `
    <li class="br-row">
      <span class="br-icon" aria-hidden="true">${icon('cup')}</span>
      <span class="br-label">Break at</span>
      <select class="br-select" data-br-field="start" data-idx="${i}" ${where} data-key="brs-${key}-${i}" aria-label="Break ${i + 1} start">${breakStartOptions(win, b.start)}</select>
      <span class="br-label">for</span>
      <select class="br-select" data-br-field="minutes" data-idx="${i}" ${where} data-key="brm-${key}-${i}" aria-label="Break ${i + 1} length">${breakLengthOptions(b.minutes)}</select>
      <button type="button" class="icon-btn danger" ${ref ? 'data-action="win-del-break"' : 'data-br-del'} data-idx="${i}" ${where}
        data-key="brd-${key}-${i}" title="Remove break" aria-label="Remove break ${i + 1}">${icon('trash')}</button>
    </li>`;
}

// Apply one field change to a list of breaks; returns { ok, value | error }.
function changeBreak(win, breaks, i, field, value) {
  const next = breaks.map((b, j) => (j === i ? { ...b, [field]: field === 'minutes' ? Number(value) : value } : b));
  return L.validateBreaks(win, next);
}

function windowFor(sid, wid) {
  const s = scheduleById(sid);
  return s ? s.windows.find((x) => x.id === wid) : null;
}

function addBreak(sid, wid) {
  const w = windowFor(sid, wid);
  if (!w) return;
  const br = L.suggestBreak(w, 10) || L.suggestBreak(w, 5);
  if (!br) {
    toast('There\'s no room for another break in this window.');
    return;
  }
  w.breaks = L.validateBreaks(w, [...(w.breaks || []), br]).value;
  commit();
  focusKey(`brs-${w.id}-${w.breaks.findIndex((b) => b.start === br.start)}`);
}

function updateBreak(sid, wid, i, field, value) {
  const w = windowFor(sid, wid);
  if (!w) return;
  const res = changeBreak(w, w.breaks || [], i, field, value);
  if (!res.ok) {
    toast(res.error, 'error');
    render();
    return;
  }
  w.breaks = res.value;
  commit();
}

el.scheduleRoot.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.dataset.winOr) {
    if (t.value) addWindowOption(t.dataset.id, t.dataset.win, t.value);
  } else if (t.dataset.winShift) {
    if (t.value) shiftScheduleWindow(t.dataset.id, t.dataset.win, Number(t.value));
  } else if (t.dataset.brField) updateBreak(t.dataset.id, t.dataset.win, Number(t.dataset.idx), t.dataset.brField, t.value);
  else if (t.dataset.winEdit) updateWindow(t.dataset.id, t.dataset.win, t.dataset.winEdit, t.value);
  else if (t.dataset.draft) setDraftTime(t.dataset.id, t.dataset.draft, t.value);
  else if (t.dataset.planHours) setPlanHours(t.dataset.planHours, t.value);
});

el.scheduleRoot.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && ev.target.dataset.planHours) ev.target.blur();
});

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
  if (state.cal.goal && !goalById(state.cal.goal)) state.cal.goal = '';
  const goalFilter = state.cal.goal || null;
  const parts = calParts(goalById(goalFilter));
  // Drop a sub-goal filter that no longer applies (deleted, unlinked, or goal changed).
  if (!parts.some((p) => p.value === state.cal.part)) state.cal.part = '';
  const partFilter = state.cal.part || null;

  const items = L.timeItems(state.data, goalFilter, partFilter);
  const totals = L.dailyTotals(items);
  const summary = L.monthSummary(items, year, month);
  const streak = L.calcStreak(items, state.today);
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
    const label = `${L.formatDateLong(c.date)}, ${h ? `${L.formatHours(h)} hours` : 'nothing logged'}`;
    return `
      <button type="button" class="${cls.join(' ')}" data-action="cal-day" data-date="${c.date}" data-key="day-${c.date}"
        aria-label="${label}" aria-pressed="${c.date === selected}" tabindex="${c.date === tabDate ? 0 : -1}">
        <span class="cal-num">${c.day}</span>
        ${h ? `<span class="cal-hours">${L.formatHours(h)}</span>` : ''}
      </button>`;
  }).join('');

  const stats = `<div class="stat">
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
      ${dayPanel(selected, goalFilter, partFilter)}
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

// ---------- Planner view (the weekly plan as one week) ----------

const WEEKDAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const GOAL_COLORS = 8;

// Each goal keeps a stable colour (by its position in the goal list).
function goalColor(goalId) {
  const i = state.data.goals.findIndex((g) => g.id === goalId);
  return `gc${Math.max(i, 0) % GOAL_COLORS}`;
}

// Archived goals stay off the planner unless you filter to one.
function plannerItems(date, goalFilter) {
  return L.plannedItems(state.data, date, goalFilter).filter((it) => {
    const g = goalById(it.goalId);
    return g && (!g.archived || it.goalId === goalFilter);
  });
}

// The goal names on a block: its own goal, then any OR options.
function blockGoals(goalId, options) {
  return [goalId, ...(options || [])].map(goalById).filter(Boolean);
}

function plannerEvent(it, date) {
  const goal = goalById(it.goalId);
  const range = L.formatTimeRange(it.start, it.end);
  const names = blockGoals(it.goalId, it.options).map((g) => g.name);
  const isOr = names.length > 1;
  const nameHtml = names.map((n) => esc(n)).join('<i class="ev-or"> or </i>');
  const nameText = names.join(' or ');
  const brs = it.breaks || [];
  const brText = brs.map((b) => `${b.minutes} min at ${L.formatClock12(b.start)}`).join(', ');
  const brTitle = brs.length ? `\nBreaks: ${brText}\n${L.formatDuration(it.hours)} of work` : '';
  return `
    <button type="button" class="ev ${goalColor(it.goalId)}${isOr ? ' ev-choice' : ''}" data-action="pl-edit" data-id="${it.scheduleId}" data-win="${it.id}"
      data-date="${date}" data-key="ev-${date}-${it.id}" title="${esc(range)}  ${esc(nameText)}${isOr ? '\nDo one of these' : ''}${esc(brTitle)}"
      aria-label="${esc(range)}, ${isOr ? `one of: ${esc(names.join(', '))}` : esc(goal.name)}${brs.length ? `, ${plural(brs.length, 'break')}: ${esc(brText)}` : ''}. Edit">
      <span class="ev-time">${esc(range)}</span>
      <span class="ev-name">${nameHtml}</span>
      ${brs.length ? `<span class="ev-breaks" aria-hidden="true">${icon('cup')}${brs.length > 1 ? brs.length : ''}</span>` : ''}
    </button>`;
}

// The dates of this week, Monday first. The plan repeats weekly, so these only
// stand in for "every Monday", "every Tuesday" and so on.
function thisWeek() {
  const monday = L.addDays(state.today, -L.isoWeekday(state.today));
  return WEEKDAYS_LONG.map((_, i) => L.addDays(monday, i));
}

function renderPlanner() {
  const p = state.planner;
  if (p.goal && !goalById(p.goal)) p.goal = '';
  const goalFilter = p.goal || null;
  const summary = L.plannedWeekSummary(state.data, goalFilter);

  const cells = thisWeek().map((date, wd) => {
    const items = plannerItems(date, goalFilter);
    const hours = L.sumHours(items);
    return `
      <div class="pl-day${date === state.today ? ' today' : ''}" data-date="${date}">
        <div class="pl-day-head">
          <span class="pl-total">${hours ? L.formatDuration(hours) : ''}</span>
          <button type="button" class="pl-add" data-action="pl-add" data-date="${date}" data-key="pladd-${wd}"
            title="Add time" aria-label="Add time every ${WEEKDAYS_LONG[wd]}">${icon('plus')}</button>
        </div>
        <div class="pl-events">${items.map((it) => plannerEvent(it, date)).join('')}</div>
      </div>`;
  }).join('');
  const todayWd = L.isoWeekday(state.today);

  const planned = new Set((state.data.schedules || []).filter((s) => s.windows.length).map((s) => s.goalId));
  const legend = state.data.goals
    .filter((g) => planned.has(g.id) && !g.archived && (!goalFilter || g.id === goalFilter))
    .map((g) => `<span class="pl-key"><i class="${goalColor(g.id)}"></i>${esc(g.name)}</span>`)
    .join('');

  const goalOptions = state.data.goals
    .map((g) => `<option value="${g.id}"${g.id === p.goal ? ' selected' : ''}>${esc(g.name)}${g.archived ? ' (archived)' : ''}</option>`)
    .join('');

  el.plannerRoot.innerHTML = `
    <div class="cal-toolbar">
      <h2 class="cal-month">Every week</h2>
      <div class="spacer"></div>
      <label for="pl-goal" class="sr-only">Show goal</label>
      <select id="pl-goal" data-key="pl-goal">
        <option value="">All goals</option>
        ${goalOptions}
      </select>
      <button type="button" class="btn btn-sm" data-action="swap-days" data-key="pl-swap">Swap days</button>
      <button type="button" class="btn btn-primary btn-sm" data-action="pl-add" data-date="${state.today}" data-key="pl-add-top">${icon('plus')}Add time</button>
    </div>

    <div class="stats">
      <div class="stat">
        <div class="stat-value">${L.formatHours(Math.round(summary.hours * 10) / 10)}<small>h</small></div>
        <div class="stat-label">Planned each week</div>
      </div>
      <div class="stat">
        <div class="stat-value">${summary.daysPlanned}<small>of 7 days</small></div>
        <div class="stat-label">Days with a plan</div>
      </div>
      <div class="stat">
        <div class="stat-value">${L.formatHours(Math.round(summary.weeklyHours * 10) / 10)}<small>h</small></div>
        <div class="stat-label">Target each week</div>
      </div>
    </div>

    <div class="pl-grid pl-week" role="group" aria-label="Weekly plan">
      ${DOW.map((d, i) => `<div class="cal-dow${i === todayWd ? ' today' : ''}" aria-hidden="true">${d}</div>`).join('')}
      ${cells}
    </div>
    <div class="pl-foot">
      <div class="pl-legend">${legend}</div>
      <p class="pl-hint">This week repeats every week. Click a day to add time, or click a time to change it.</p>
    </div>`;
}

// Add a time block (date given), or edit one (scheduleId + windowId). A block
// is a weekly window, so it shows on that weekday every week.
function openEventForm({ scheduleId = null, windowId = null, date = state.today }) {
  const s0 = scheduleId ? scheduleById(scheduleId) : null;
  const w0 = s0 ? s0.windows.find((w) => w.id === windowId) : null;
  if (scheduleId && !w0) return;
  const editing = !!w0;

  const goals = state.data.goals.filter((g) => !g.archived || (s0 && g.id === s0.goalId));
  const preGoal = editing ? s0.goalId
    : (goals.some((g) => g.id === state.planner.goal) ? state.planner.goal : (goals[0] ? goals[0].id : ''));
  const weekday = editing ? w0.weekday : L.isoWeekday(date);
  const start = editing ? w0.start : '17:00';
  const end = editing ? w0.end : '18:00';

  const form = openModal(`
    <h2 id="modal-title">${editing ? 'Edit time' : 'Add time'}</h2>
    <div class="field">
      <label for="f-ev-goal">What</label>
      <select id="f-ev-goal" name="goal">
        ${goals.map((g) => `<option value="${g.id}"${g.id === preGoal ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}
        <option value=""${preGoal ? '' : ' selected'}>New goal…</option>
      </select>
    </div>
    <div class="field" id="f-ev-name-field">
      <label for="f-ev-name">New goal name</label>
      <input id="f-ev-name" name="name" type="text" maxlength="120" autocomplete="off" placeholder="e.g. Gym, Cooking">
      <p class="field-error" data-error-for="name"></p>
    </div>
    <div class="opt-block">
      <ul class="opt-list" data-opt-list aria-label="Or options"></ul>
      <div class="opt-foot">
        <button type="button" class="btn btn-sm" data-opt-add>${icon('plus')}Or…</button>
        <span class="field-hint" data-opt-hint></span>
      </div>
    </div>
    <div class="field">
      <label for="f-ev-day">Every</label>
      <select id="f-ev-day" name="weekday">
        ${WEEKDAYS_LONG.map((d, i) => `<option value="${i}"${i === weekday ? ' selected' : ''}>${d}</option>`).join('')}
      </select>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="f-ev-start">From</label>
        <select id="f-ev-start" name="start">${timeOptions('start', start)}</select>
      </div>
      <div class="field">
        <label for="f-ev-end">To</label>
        <select id="f-ev-end" name="end">${timeOptions('end', end)}</select>
      </div>
    </div>
    <div class="shift-row">
      <label for="f-ev-shift">Move the whole block</label>
      <select id="f-ev-shift" data-ev-shift title="Shifts the start, end and breaks together"></select>
    </div>
    <p class="field-error" data-error-for="end"></p>
    <div class="field">
      <div class="field-label">Breaks</div>
      <ul class="br-list" data-br-list></ul>
      <div class="br-foot">
        <button type="button" class="btn btn-sm" data-br-add>${icon('cup')}Add break</button>
        <span class="field-hint" data-br-summary></span>
      </div>
      <p class="field-error" data-error-for="breaks"></p>
    </div>
    <div class="modal-actions">
      ${editing ? '<button type="button" class="btn btn-ghost ev-delete" data-ev-delete>Delete</button>' : ''}
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">${editing ? 'Save' : 'Add'}</button>
    </div>`, {
    initialFocus: editing ? '#f-ev-start' : '#f-ev-goal',
    onSubmit(f) {
      // Validate everything before changing anything.
      const existing = f.elements.goal.value;
      let nameRes = null;
      if (!existing) {
        nameRes = L.validateGoalName(f.elements.name.value);
        setFieldError(f, 'name', nameRes.ok ? '' : nameRes.error);
        if (!nameRes.ok) {
          f.elements.name.focus();
          return false;
        }
      }
      const wr = L.validateWindow({ weekday: f.elements.weekday.value, start: f.elements.start.value, end: f.elements.end.value });
      if (!wr.ok) {
        setFieldError(f, 'end', wr.errors.end || wr.errors.start || 'Pick a valid time.');
        return false;
      }
      const goalId = existing || newId('g');
      let target = existing ? scheduleForGoal(existing) : null;
      const creatingPlan = !target;
      if (creatingPlan) target = { id: newId('s'), goalId, weeklyHours: null, windows: [] };
      const br = L.validateBreaks(wr.value, breaks);
      if (!br.ok) {
        setFieldError(f, 'breaks', br.error);
        return false;
      }
      const next = {
        id: editing ? w0.id : newId('w'),
        weekday: wr.value.weekday,
        start: wr.value.start,
        end: wr.value.end,
        breaks: br.value,
        options: [...new Set(options)].filter((id) => id !== goalId && goalById(id)),
      };
      const clash = target.windows.find((w) => (!editing || w.id !== w0.id) && L.windowsOverlap(w, next));
      if (clash) {
        setFieldError(f, 'end', `This goal already has ${L.formatTimeRange(clash.start, clash.end)} on ${WEEKDAYS_LONG[clash.weekday]}s.`);
        return false;
      }

      if (!existing) {
        state.data.goals.unshift({
          id: goalId, name: nameRes.value, createdAt: state.today, archived: false, subgoals: [], linkedTracks: [],
        });
      }
      if (creatingPlan) {
        if (!state.data.schedules) state.data.schedules = [];
        state.data.schedules.push(target);
      }
      if (editing) s0.windows = s0.windows.filter((w) => w.id !== w0.id);
      target.windows.push(next);
      commit();
      toast(editing ? 'Saved' : `Added every ${WEEKDAYS_LONG[next.weekday]}`);
      return true;
    },
  });

  const nameField = form.querySelector('#f-ev-name-field');
  function syncName() {
    const creating = !form.elements.goal.value;
    nameField.hidden = !creating;
    if (!creating) setFieldError(form, 'name', '');
  }
  syncName();
  form.elements.goal.addEventListener('change', () => {
    syncName();
    renderOptions();
    if (!form.elements.goal.value) form.elements.name.focus();
  });

  // OR options: other goals you could do in this time instead. Edited locally,
  // saved with the rest of the form.
  let options = editing ? [...L.windowOptions(w0)] : [];
  const optList = form.querySelector('[data-opt-list]');
  const optAdd = form.querySelector('[data-opt-add]');
  // Goals an option row can pick: not the main goal, not picked in another row.
  function optionChoices(current) {
    const main = form.elements.goal.value;
    return state.data.goals.filter((g) => g.id !== main
      && (g.id === current || (!g.archived && !options.includes(g.id))));
  }
  function renderOptions(focusIdx) {
    const main = form.elements.goal.value;
    options = options.filter((id) => id !== main && goalById(id));
    optList.innerHTML = options.map((id, i) => `
      <li class="opt-row">
        <span class="opt-or">or</span>
        <select data-opt-idx="${i}" aria-label="Or option ${i + 1}">
          ${optionChoices(id).map((g) => `<option value="${g.id}"${g.id === id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}
        </select>
        <button type="button" class="icon-btn danger" data-opt-del="${i}" title="Remove option" aria-label="Remove ${esc(goalById(id).name)}">${icon('trash')}</button>
      </li>`).join('');
    const canAdd = optionChoices(null).length > 0;
    optAdd.hidden = !canAdd;
    const mainName = main ? goalById(main).name : 'the new goal';
    form.querySelector('[data-opt-hint]').textContent = options.length
      ? `Do one of these. The hours count towards ${mainName}.`
      : (canAdd ? 'Add another goal you could do in this time instead' : '');
    if (focusIdx != null) {
      const s = optList.querySelector(`[data-opt-idx="${focusIdx}"]`);
      if (s) s.focus();
    }
  }
  renderOptions();
  optAdd.addEventListener('click', () => {
    const pick = optionChoices(null)[0];
    if (!pick) return;
    options.push(pick.id);
    renderOptions(options.length - 1);
  });
  optList.addEventListener('change', (ev) => {
    const i = ev.target.dataset.optIdx;
    if (i === undefined) return;
    options[Number(i)] = ev.target.value;
    renderOptions(Number(i));
  });
  optList.addEventListener('click', (ev) => {
    const del = ev.target.closest('[data-opt-del]');
    if (!del) return;
    options.splice(Number(del.dataset.optDel), 1);
    renderOptions();
    if (!optAdd.hidden) optAdd.focus();
  });

  // Breaks are edited locally and saved with the rest of the form.
  let breaks = editing ? (w0.breaks || []).map((b) => ({ ...b })) : [];
  const brList = form.querySelector('[data-br-list]');
  const curWin = () => ({ start: form.elements.start.value, end: form.elements.end.value, breaks });
  const shiftSel = form.querySelector('[data-ev-shift]');
  function renderBreaks(focusIdx) {
    const win = curWin();
    shiftSel.innerHTML = shiftOptions(win);
    brList.innerHTML = breaks.map((b, i) => breakRow(win, b, i, null)).join('');
    const mins = L.breakMinutes(win);
    form.querySelector('[data-br-summary]').textContent = mins
      ? `${L.formatDuration(L.windowStudyHours(win))} of work, ${mins} min of breaks`
      : 'Short breaks between work, e.g. 5 or 10 min';
    setFieldError(form, 'breaks', '');
    if (focusIdx != null) {
      const s = brList.querySelector(`[data-br-field="start"][data-idx="${focusIdx}"]`);
      if (s) s.focus();
    }
  }
  renderBreaks();
  form.querySelector('[data-br-add]').addEventListener('click', () => {
    const win = curWin();
    const br = L.suggestBreak(win, 10) || L.suggestBreak(win, 5);
    if (!br) {
      setFieldError(form, 'breaks', 'There\'s no room for another break in this time.');
      return;
    }
    breaks = L.validateBreaks(win, [...breaks, br]).value;
    renderBreaks(breaks.findIndex((b) => b.start === br.start));
  });
  brList.addEventListener('click', (ev) => {
    const del = ev.target.closest('[data-br-del]');
    if (!del) return;
    breaks = breaks.filter((_, i) => i !== Number(del.dataset.idx));
    renderBreaks();
    form.querySelector('[data-br-add]').focus();
  });

  // Moving one end past the other drags the other end along (keeping the length).
  let prev = { start, end };
  form.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.evShift !== undefined) {
      if (!t.value) return;
      const moved = L.shiftWindow(curWin(), Number(t.value));
      if (moved) {
        form.elements.start.value = moved.start;
        form.elements.end.value = moved.end;
        breaks = moved.breaks;
        prev = { start: moved.start, end: moved.end };
        setFieldError(form, 'end', '');
      }
      renderBreaks();
      shiftSel.focus();
      return;
    }
    if (t.dataset.brField) {
      const idx = Number(t.dataset.idx);
      const field = t.dataset.brField;
      const res = changeBreak(curWin(), breaks, idx, field, t.value);
      if (res.ok) {
        const changed = { ...breaks[idx], [field]: field === 'minutes' ? Number(t.value) : t.value };
        breaks = res.value;
        renderBreaks();
        const at = breaks.findIndex((b) => b.start === changed.start);
        const sel = brList.querySelector(`[data-br-field="${field}"][data-idx="${at}"]`);
        if (sel) sel.focus();
      } else {
        renderBreaks();
        setFieldError(form, 'breaks', res.error);
      }
      return;
    }
    const kind = t.name;
    if (kind !== 'start' && kind !== 'end') return;
    const adj = L.adjustWindow(prev, kind, t.value);
    if (adj) {
      form.elements.start.value = adj.start;
      form.elements.end.value = adj.end;
      const before = breaks.length;
      breaks = L.moveBreaks(prev, adj, breaks);
      prev = adj;
      renderBreaks();
      if (breaks.length < before) setFieldError(form, 'breaks', `Removed ${plural(before - breaks.length, 'break')} that no longer fit.`);
    }
    setFieldError(form, 'end', '');
  });
  form.addEventListener('input', (ev) => {
    if (ev.target.name === 'name') setFieldError(form, 'name', '');
  });
  const del = form.querySelector('[data-ev-delete]');
  if (del) {
    del.addEventListener('click', () => {
      s0.windows = s0.windows.filter((w) => w.id !== w0.id);
      closeModal(true);
      commit();
      toast('Removed');
    });
  }
}

// What's planned on a weekday, as a short line for the swap dialog.
function weekdaySummary(wd) {
  const items = [];
  for (const s of state.data.schedules || []) {
    const g = goalById(s.goalId);
    if (!g || g.archived) continue;
    for (const w of s.windows) {
      if (w.weekday === wd) items.push({ ...w, name: blockGoals(s.goalId, w.options).map((x) => x.name).join(' or ') });
    }
  }
  items.sort((a, b) => (a.start < b.start ? -1 : 1));
  return items.length
    ? items.map((w) => `${esc(L.formatTimeRange(w.start, w.end))} ${esc(w.name)}`).join(', ')
    : 'Nothing planned';
}

// Swap everything planned on two weekdays, across every goal.
function openSwapDaysForm(firstDay = 0) {
  const dayOptions = (sel) => WEEKDAYS_LONG
    .map((d, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${d}</option>`).join('');
  const form = openModal(`
    <h2 id="modal-title">Swap two days</h2>
    <p class="modal-sub">Everything planned on one day moves to the other, for every goal and every week.</p>
    <div class="field-row">
      <div class="field">
        <label for="f-swap-a">Swap</label>
        <select id="f-swap-a" name="a">${dayOptions(firstDay)}</select>
        <p class="field-hint" data-swap-preview="a"></p>
      </div>
      <div class="field">
        <label for="f-swap-b">With</label>
        <select id="f-swap-b" name="b">${dayOptions((firstDay + 1) % 7)}</select>
        <p class="field-hint" data-swap-preview="b"></p>
      </div>
    </div>
    <p class="field-error" data-error-for="b"></p>
    <div class="modal-actions">
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary">Swap days</button>
    </div>`, {
    initialFocus: '#f-swap-a',
    onSubmit(f) {
      const a = Number(f.elements.a.value);
      const b = Number(f.elements.b.value);
      if (a === b) {
        setFieldError(f, 'b', 'Pick two different days.');
        return false;
      }
      state.data.schedules = L.swapWeekdays(state.data.schedules, a, b);
      commit();
      toast(`Swapped ${WEEKDAYS_LONG[a]} and ${WEEKDAYS_LONG[b]}`);
      return true;
    },
  });

  function syncPreview() {
    for (const k of ['a', 'b']) {
      form.querySelector(`[data-swap-preview="${k}"]`).innerHTML = weekdaySummary(Number(form.elements[k].value));
    }
    setFieldError(form, 'b', '');
  }
  syncPreview();
  form.addEventListener('change', syncPreview);
}

el.plannerRoot.addEventListener('change', (ev) => {
  if (ev.target.id === 'pl-goal') {
    state.planner.goal = ev.target.value;
    render();
  }
});

// Clicking the empty part of a day adds time on it.
el.plannerRoot.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-action]')) return;
  const day = ev.target.closest('.pl-day');
  if (day) openEventForm({ date: day.dataset.date });
});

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
  // It's no longer an OR option on other goals' windows either.
  for (const s of state.data.schedules) {
    for (const w of s.windows) w.options = L.windowOptions(w).filter((id) => id !== goal.id);
  }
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
  el.viewPlanner.hidden = view !== 'planner';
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
document.getElementById('widget-btn').addEventListener('click', () => window.api.openWidget());

// A window ticked off in the widget (or any save from it) shows up here at once.
window.api.onDataChanged((data) => {
  state.data = data;
  render();
});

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
      // With a sub-goal picked, the form starts on that sub-goal.
      const part = state.cal.part;
      const subgoalId = part.startsWith('sub:') ? part.slice(4) : null;
      openEntryForm({ goalId: state.cal.goal || null, date: state.cal.selected, subgoalId });
      break;
    }
    case 'plan-new': openPlanForm(); break;
    case 'plan-open': setView('schedule'); break;
    case 'swap-days': openSwapDaysForm(); break;
    case 'win-add-break': addBreak(id, btn.dataset.win); break;
    case 'win-del-opt': {
      const w = windowFor(id, btn.dataset.win);
      if (!w) break;
      w.options = L.windowOptions(w).filter((g) => g !== btn.dataset.goal);
      commit();
      focusKey(`wor-${w.id}`);
      break;
    }
    case 'win-del-break': {
      const w = windowFor(id, btn.dataset.win);
      if (!w) break;
      w.breaks = (w.breaks || []).filter((_, i) => i !== Number(btn.dataset.idx));
      commit();
      break;
    }
    case 'pl-add': openEventForm({ date: btn.dataset.date }); break;
    case 'pl-edit': openEventForm({ scheduleId: id, windowId: btn.dataset.win, date: btn.dataset.date }); break;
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

// Zoom (Ctrl +/-/0, handled in main.js). The window buttons are drawn at a fixed
// screen height, so the top bar is sized to match at any zoom level.
let lastZoom = null;
let zoomToast = null;
window.api.onZoomChanged((factor) => {
  document.documentElement.style.setProperty('--titlebar-h', `${52 / factor}px`);
  if (lastZoom !== null && factor !== lastZoom) {
    if (zoomToast) zoomToast.remove();
    toast(`Zoom ${Math.round(factor * 100)}%`);
    zoomToast = el.toasts.lastElementChild;
  }
  lastZoom = factor;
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
