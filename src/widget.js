'use strict';

// The desktop widget: one day of planned time windows. Ticking a window logs
// its hours (breaks already taken off) as an entry; unticking removes it.

const L = window.Logic;
// On the phone (web/web-api.js) there is no app window to open, no window to
// close or pin, and no sign-in item.
const WEB = window.api.platform === 'web';

const ICONS = {
  prev: '<path d="M15 18l-6-6 6-6"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  open: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  cup: '<path d="M5 9h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V9z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/>',
};
const GOAL_COLORS = 8;

function icon(name, width = 1.8) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const state = {
  data: L.emptyData(),
  today: L.todayLocal(),
  date: L.todayLocal(),
  choosing: null,   // window id whose OR goal picker is open
  notice: null,     // the data file couldn't be loaded
  error: null,      // last save failed
  menu: null,       // { pinned, loginAvailable, openAtLogin } while the menu is open
};

const el = {
  day: document.getElementById('day'),
  list: document.getElementById('list'),
  foot: document.getElementById('foot'),
  menu: document.getElementById('menu'),
  menuBtn: document.getElementById('menu-btn'),
};

document.querySelectorAll('.bar [data-action]').forEach((b) => {
  const name = { prev: 'prev', next: 'next', menu: 'more', 'open-app': 'open', close: 'close' }[b.dataset.action];
  b.innerHTML = icon(name);
});
if (WEB) document.querySelectorAll('.bar [data-action="open-app"], .bar [data-action="close"]').forEach((b) => b.remove());

const goalById = (id) => state.data.goals.find((g) => g.id === id);
// Same colour per goal as the main app (its position in the goal list).
const goalColor = (id) => `gc${Math.max(state.data.goals.findIndex((g) => g.id === id), 0) % GOAL_COLORS}`;

function minutesNow() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

// ---------- Rendering ----------

function dayLabel() {
  const d = L.parseISODate(state.date);
  const short = d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
  const rel = { 0: 'Today', '-1': 'Yesterday', 1: 'Tomorrow' }[
    Math.round((d - L.parseISODate(state.today)) / 86400000)];
  return rel ? `<b>${rel}</b><span>${esc(short)}</span>` : `<b>${esc(short)}</b>`;
}

function rowHtml(it) {
  const goals = [it.goalId, ...it.options].map(goalById).filter(Boolean);
  const loggedTo = it.entry ? goalById(it.entry.goalId) : null;
  const shown = loggedTo || goalById(it.goalId);
  const name = loggedTo ? loggedTo.name : goals.map((g) => g.name).join(' or ');
  const future = state.date > state.today;
  const now = state.date === state.today
    && minutesNow() >= L.parseTimeMinutes(it.start)
    && minutesNow() < L.parseTimeMinutes(it.end, { allowMidnight: true });
  const brMin = L.breakMinutes(it);
  const hours = it.entry ? it.entry.hours : it.hours;
  const range = L.formatTimeRange(it.start, it.end);
  const label = it.entry
    ? `${name}, ${range}, logged ${L.formatDuration(hours)}. Click to undo`
    : `${name}, ${range}, ${L.formatDuration(hours)}${brMin ? ` after ${brMin} min of breaks` : ''}. ${future ? 'Upcoming' : 'Click to log'}`;

  const chooser = state.choosing === it.id && !it.entry ? `
    <div class="choose" role="group" aria-label="Log this time to">
      ${goals.map((g) => `<button type="button" class="${goalColor(g.id)}" data-action="log-to" data-win="${it.id}" data-goal="${g.id}">${esc(g.name)}</button>`).join('')}
    </div>` : '';

  return `
    <button type="button" class="row ${goalColor(shown.id)}${it.entry ? ' done' : ''}" data-action="toggle" data-win="${it.id}"
      aria-pressed="${!!it.entry}" aria-label="${esc(label)}" ${future ? 'disabled' : ''}>
      <span class="tick">${icon('check', 2.6)}</span>
      <span class="body">
        <span class="name">${esc(name)}</span>
        <span class="meta">
          ${now ? '<span class="now">Now</span> · ' : ''}${esc(range)}
          ${brMin ? ` · ${icon('cup')}${brMin}m` : ''}
        </span>
      </span>
      <span class="hrs">${L.formatDuration(hours)}</span>
    </button>${chooser}`;
}

function render() {
  el.day.innerHTML = dayLabel();
  const day = L.widgetDay(state.data, state.date);

  if (state.notice) {
    el.list.innerHTML = `<div class="empty"><p class="notice">${esc(state.notice)}</p>
      ${WEB ? '' : '<button type="button" class="link" data-action="open-app">Open Study Tracker</button>'}</div>`;
  } else if (!day.items.length) {
    el.list.innerHTML = `<div class="empty"><p>Nothing planned ${state.date === state.today ? 'today' : 'this day'}.</p>
      ${WEB ? '<p>Plan it in the PC app, then rebuild the phone app.</p>' : '<button type="button" class="link" data-action="open-app">Plan your week</button>'}</div>`;
  } else {
    el.list.innerHTML = day.items.map(rowHtml).join('');
  }

  el.foot.hidden = !day.items.length && !state.error;
  el.foot.classList.toggle('err', !!state.error);
  if (state.error) {
    el.foot.innerHTML = `<div class="foot-line">${esc(state.error)}</div>`;
  } else {
    const pct = day.planned ? Math.min(100, Math.round((day.logged / day.planned) * 100)) : 0;
    el.foot.innerHTML = `
      <div class="foot-line"><span><b>${L.formatDuration(day.logged)}</b> of ${L.formatDuration(day.planned)} logged</span><span>${pct}%</span></div>
      <div class="meter" role="progressbar" aria-label="Logged" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i></i></div>`;
    // Set through the DOM: the page's CSP doesn't allow inline style attributes.
    el.foot.querySelector('.meter i').style.width = `${pct}%`;
  }
}

// Re-render without losing keyboard focus on the row that was clicked.
function renderKeepingFocus() {
  const a = document.activeElement;
  const key = a && a.dataset ? `${a.dataset.action}|${a.dataset.win || ''}|${a.dataset.goal || ''}` : null;
  render();
  if (!key) return;
  const [action, win, goal] = key.split('|');
  const sel = `[data-action="${action}"]${win ? `[data-win="${win}"]` : ''}${goal ? `[data-goal="${goal}"]` : ''}`;
  const next = document.querySelector(sel) || (win && document.querySelector(`[data-action="toggle"][data-win="${win}"]`));
  if (next) next.focus();
}

// ---------- Logging ----------

async function save(previous) {
  const res = await window.api.saveData(state.data);
  if (res.ok) {
    state.error = null;
  } else {
    state.data = previous;
    state.error = `Couldn't save: ${res.error}`;
  }
  renderKeepingFocus();
}

function itemFor(winId) {
  return L.widgetDay(state.data, state.date).items.find((it) => it.id === winId);
}

function logWindow(it, goalId) {
  const previous = state.data;
  state.data = {
    ...state.data,
    entries: [...state.data.entries, {
      id: `e_${crypto.randomUUID()}`,
      ...L.windowLogEntry(it, goalId),
      createdAt: new Date().toISOString(),
    }],
  };
  state.choosing = null;
  renderKeepingFocus();
  save(previous);
}

function unlogWindow(it) {
  const previous = state.data;
  state.data = { ...state.data, entries: state.data.entries.filter((e) => e.id !== it.entry.id) };
  renderKeepingFocus();
  save(previous);
}

function toggle(winId) {
  const it = itemFor(winId);
  if (!it || state.date > state.today) return;
  if (it.entry) unlogWindow(it);
  else if (it.options.length) {
    // An OR window: ask which goal the time counts towards.
    state.choosing = state.choosing === winId ? null : winId;
    renderKeepingFocus();
    if (state.choosing) {
      const first = document.querySelector(`[data-action="log-to"][data-win="${winId}"]`);
      if (first) first.focus();
    }
  } else logWindow(it);
}

function shiftDay(n) {
  state.date = L.addDays(state.date, n);
  state.choosing = null;
  render();
}

// ---------- Options menu ----------

function renderMenu() {
  const m = state.menu;
  const chk = (on) => `<span class="chk">${on ? icon('check', 2.4) : ''}</span>`;
  if (WEB) {
    el.menu.innerHTML = `<button type="button" role="menuitem" data-action="today">${chk(false)}Back to today</button>`;
    return;
  }
  el.menu.innerHTML = `
    <button type="button" role="menuitemcheckbox" aria-checked="${m.pinned}" data-action="pin">${chk(m.pinned)}Keep on top</button>
    <button type="button" role="menuitemcheckbox" aria-checked="${m.openAtLogin}" data-action="login" ${m.loginAvailable ? '' : 'disabled'}>
      ${chk(m.openAtLogin)}<span>Open when I sign in${m.loginAvailable ? '' : '<small>Only in the installed app</small>'}</span>
    </button>
    <button type="button" role="menuitem" data-action="today">${chk(false)}Back to today</button>`;
}

async function openMenu() {
  state.menu = WEB ? {} : await window.api.widgetState();
  renderMenu();
  el.menu.hidden = false;
  el.menuBtn.setAttribute('aria-expanded', 'true');
  el.menu.querySelector('button:not(:disabled)').focus();
}

function closeMenu({ focus = false } = {}) {
  if (el.menu.hidden) return;
  el.menu.hidden = true;
  el.menuBtn.setAttribute('aria-expanded', 'false');
  state.menu = null;
  if (focus) el.menuBtn.focus();
}

// ---------- Events ----------

document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!el.menu.hidden && !ev.target.closest('#menu') && btn !== el.menuBtn) closeMenu();
  if (!btn) return;
  switch (btn.dataset.action) {
    case 'prev': shiftDay(-1); break;
    case 'next': shiftDay(1); break;
    case 'today': closeMenu(); state.date = state.today; render(); break;
    case 'menu': if (el.menu.hidden) openMenu(); else closeMenu(); break;
    case 'pin': state.menu = await window.api.setWidgetPinned(!state.menu.pinned); renderMenu(); break;
    case 'login': state.menu = await window.api.setWidgetAtLogin(!state.menu.openAtLogin); renderMenu(); break;
    case 'open-app': window.api.openApp(); break;
    case 'close': window.api.closeWidget(); break;
    case 'toggle': toggle(btn.dataset.win); break;
    case 'log-to': {
      const it = itemFor(btn.dataset.win);
      if (it && !it.entry) logWindow(it, btn.dataset.goal);
      break;
    }
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (!el.menu.hidden) closeMenu({ focus: true });
    else if (state.choosing) {
      const id = state.choosing;
      state.choosing = null;
      render();
      const row = document.querySelector(`[data-action="toggle"][data-win="${id}"]`);
      if (row) row.focus();
    }
    return;
  }
  if (!el.menu.hidden) return;
  if (ev.key === 'ArrowLeft') shiftDay(-1);
  else if (ev.key === 'ArrowRight') shiftDay(1);
});

// Saves made in the main app window show up here straight away.
window.api.onDataChanged((data) => {
  state.data = data;
  renderKeepingFocus();
});

// Keep "today" and the "Now" marker current.
function tick() {
  const now = L.todayLocal();
  if (now !== state.today) {
    if (state.date === state.today) state.date = now;
    state.today = now;
  }
  renderKeepingFocus();
}
setInterval(tick, 60 * 1000);
// Phones pause timers while the app is in the background.
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

(async function init() {
  const res = await window.api.loadData();
  state.data = res.data;
  if (res.notice) {
    state.notice = res.notice.kind === 'corrupt'
      ? 'Your data file couldn\'t be read. Open the app for details.'
      : 'Your data file couldn\'t be opened, so nothing can be saved.';
  }
  render();
})();
