# Goal & Hours Tracker: Build Guide for Claude Code

## How to use this file

Create an empty folder on your Windows PC, put this file in it, open a terminal in that folder, run `claude`, and say:

> Read STUDY_TRACKER_GUIDE.md and build the app exactly as described. Build the Windows .exe at the end and tell me where it is.

Build it **on Windows** (not WSL). That way the `.exe` packaging works without extra tools.

---

## 1. What the app is

A Windows desktop app (double-click `.exe`, no server, no hosting, no internet needed) for tracking hours spent working towards goals.

The core flow:

1. Create a **goal** (e.g. "Get an HFT internship").
2. On that goal, click **"Log hours for today"**.
3. A form asks for a **description** (required: what I actually did), the **hours** spent, and the **date** (defaults to today, but can be changed to any date, past or future).
4. Saving adds the entry to a **list directly underneath that goal**, sorted by **latest date first**.
5. A **calendar** shows which days I put in work and how many hours, so I can see my progress at a glance.

All data is stored locally on the user's computer and survives closing the app.

---

## 2. Tech stack (keep it simple)

- **Electron** (latest stable) with **plain HTML, CSS and vanilla JavaScript**. No React, no bundler, no TypeScript. The app is small and this keeps the build trivial.
- **electron-builder** to package a **portable Windows x64 `.exe`**.
- Storage: a single JSON file in Electron's `app.getPath('userData')` directory, accessed only from the main process.
- Security: `contextIsolation: true`, `nodeIntegration: false`, and a `preload.js` exposing a small API via `contextBridge`. The renderer never touches the filesystem directly.

### Project structure

```
study-tracker/
  package.json
  main.js          # window creation + IPC handlers + file storage
  preload.js       # contextBridge API: loadData(), saveData(data), exportData(), importData()
  src/
    index.html
    styles.css
    app.js         # UI logic
    logic.js       # pure functions (totals, grouping, date helpers), no DOM, easy to test
  test/
    logic.test.js  # tests for logic.js using node's built-in test runner
  STUDY_TRACKER_GUIDE.md
```

---

## 3. Data model

One JSON file, `data.json`:

```json
{
  "version": 1,
  "goals": [
    { "id": "g_abc123", "name": "Get an HFT internship", "createdAt": "2026-10-14", "archived": false }
  ],
  "entries": [
    {
      "id": "e_xyz789",
      "goalId": "g_abc123",
      "date": "2026-10-14",
      "hours": 2.5,
      "description": "Worked through probability questions on conditional expectation",
      "createdAt": "2026-10-14T04:35:00.000Z"
    }
  ]
}
```

Rules:

- IDs are generated with `crypto.randomUUID()` (prefixed or not, either is fine).
- `date` is a **local calendar date string `YYYY-MM-DD`**, never a timestamp.
- `hours` is a number, stored as entered (decimals allowed).
- Multiple entries on the same date for the same goal are allowed (different tasks on the same day).

### IMPORTANT: date handling

The user is in Australia (Adelaide, UTC+10:30). **Never use `new Date().toISOString().slice(0,10)` to get today's date**, as it returns the UTC date and will be off by a day for much of the day. Build the local date from `getFullYear()`, `getMonth()`, `getDate()`. When parsing `YYYY-MM-DD`, split the string manually (or construct with `new Date(y, m-1, d)`), never `new Date("YYYY-MM-DD")` (which parses as UTC). Put these helpers in `logic.js` and test them.

---

## 4. Features

### 4.1 Goals

- **Add goal**: a text input plus an "Add goal" button (Enter also submits). Reject empty or whitespace-only names.
- **Rename goal** (inline edit or small dialog).
- **Delete goal**: confirm first, with a message that says how many logged entries will also be deleted. Deleting a goal deletes its entries.
- **Archive goal** (optional but nice): archived goals are hidden by default, with a "Show archived" toggle. Their entries still count on the calendar.
- Each goal is shown as a **card** containing:
  - Goal name
  - **Total hours** logged and **number of sessions**
  - A prominent **"Log hours for today"** button
  - The **entries list** underneath (see 4.3)

### 4.2 Log hours

Clicking **"Log hours for today"** on a goal opens a modal (or inline form) with:

| Field | Behaviour |
|---|---|
| Date | Date picker, defaults to today (local). Can be changed to any date. |
| Hours | Number input, step 0.25, min 0.25, max 24. Required. Reject 0, negatives and non-numbers. |
| Description | Textarea. **Required**, cannot be empty or whitespace. Placeholder: "What did you actually do?" |

- Show inline validation errors. The Save button should not close the form if invalid.
- Pressing **Esc** cancels. **Ctrl+Enter** saves.
- On save, the entry appears immediately in that goal's list and the data is written to disk.
- Because the button is labelled "for today" but the date is editable, the same form is how the user backfills past days.

### 4.3 Entries list (under each goal)

- Shows all entries for that goal, **sorted by date descending** (latest first). For the same date, newest created first.
- Each row shows: **date** (readable, e.g. "Wed 14 Oct 2026"), **hours**, and the **description**.
- Each row has **Edit** and **Delete** (delete asks for confirmation).
- If a goal has many entries, the list should scroll or collapse (e.g. show the latest 10 with a "Show all" button) so the page stays usable.
- Empty state: "No hours logged yet. Click 'Log hours for today' to start."

### 4.4 Calendar

A **Calendar** view (tab or toggle at the top: "Goals | Calendar"):

- Month grid, Monday-start weeks (Australian convention), with **previous / next month** buttons and a **Today** button. The current month is shown on open.
- Each day cell shows the **total hours** logged that day (across the selected goals).
- Days with logged hours are **shaded by intensity** (e.g. 4 levels: 0, <1h, 1-3h, 3h+, or scaled relative to the user's max day). Today's date is outlined.
- A **goal filter** dropdown above the calendar: "All goals" or a specific goal.
- **Clicking a day** opens a panel listing that day's entries (goal name, hours, description), with an option to add an entry for that date (pre-fills the date in the log form, with a goal selector since there's no goal context here).
- Show a **monthly summary** above the grid: total hours this month, number of days worked, and current **streak** (consecutive days up to today with at least one entry).

### 4.5 Backup (small but important)

- **Export data**: button saves `data.json` to a location chosen via a save dialog.
- **Import data**: loads a previously exported file, validates its shape, and asks for confirmation before replacing existing data.
- Show the data file location somewhere discreet (e.g. in a footer or About section) so the user knows where it lives.

---

## 5. UI / design

- Clean, modern, readable. Light and dark mode that follows the system (`prefers-color-scheme`).
- Layout: top bar with the app name and the **Goals | Calendar** switch. Goals view shows goal cards in a single column (or a responsive grid). A prominent "New goal" input at the top.
- Use CSS variables for colours. One accent colour. No heavy UI libraries or external CDN assets: **the app must work fully offline**, so any fonts or icons must be bundled or use system fonts / inline SVG.
- Window: default about 1100x800, resizable, minimum about 800x600. Remove the default menu bar (or keep a minimal one), and set a sensible window title.
- Keyboard-friendly: focus management in modals, Tab order, Esc to close.

---

## 6. Storage details (main process)

- On startup, read `data.json` from `app.getPath('userData')`. If it doesn't exist, start with `{ version: 1, goals: [], entries: [] }`.
- **Write atomically**: write to `data.json.tmp`, then rename over `data.json`, to avoid corruption if the app closes mid-write.
- Keep one backup copy: before overwriting, copy the previous file to `data.backup.json`.
- If the file is corrupt or unparseable, don't crash and don't silently overwrite. Rename it to `data.corrupt-<timestamp>.json`, start fresh, and show the user a message explaining what happened and where the old file is.
- Save after every change (add, edit, delete). The data is small, so no debouncing is needed.
- Use a **single instance lock** (`app.requestSingleInstanceLock()`) so two copies don't write to the same file.

---

## 7. Build and packaging

`package.json` essentials:

```json
{
  "name": "study-tracker",
  "version": "1.0.0",
  "description": "Track hours towards your goals",
  "main": "main.js",
  "scripts": {
    "start": "electron .",
    "test": "node --test test/",
    "dist": "electron-builder --win portable --x64"
  },
  "build": {
    "appId": "com.local.studytracker",
    "productName": "Study Tracker",
    "files": ["main.js", "preload.js", "src/**/*", "package.json"],
    "win": { "target": [{ "target": "portable", "arch": ["x64"] }] },
    "portable": { "artifactName": "StudyTracker.exe" },
    "directories": { "output": "dist" }
  },
  "devDependencies": { "electron": "latest", "electron-builder": "latest" }
}
```

Steps:

1. `npm init -y`, then `npm install --save-dev electron electron-builder`.
2. Build the app per sections 2-6.
3. `npm test` and fix any failures.
4. `npm start` and manually check the app opens and works.
5. `npm run dist` and confirm `dist/StudyTracker.exe` exists.
6. Tell the user the exact path, and how to move the `.exe` somewhere permanent (e.g. Desktop) and pin it.

Notes to tell the user at the end:

- **Windows SmartScreen** may show "Windows protected your PC" the first time because the app isn't code-signed. Click **More info, then Run anyway**. This is normal for self-built apps.
- Portable `.exe` doesn't install anything. The data lives in `%APPDATA%\Study Tracker\` (or wherever `userData` resolves), **not** inside the `.exe`, so the user can replace or move the exe without losing data.
- Suggest an occasional use of **Export data** as a backup.

If the portable build causes problems, fall back to an **NSIS installer** target (`--win nsis`), which installs it like a normal program with a Start Menu / Desktop shortcut.

---

## 8. Tests (keep them focused)

Write `test/logic.test.js` for the pure functions in `logic.js`:

- `todayLocal()` / date formatting returns the local date, with a test that mocks a time like 23:30 local (or uses an injected `Date`) to prove it doesn't return the UTC date.
- Sorting entries: date descending, ties broken by `createdAt` descending.
- Goal totals (hours sum, session count), including floating-point sums like 0.25 + 0.5 + 1.25 displayed cleanly (round to 2 decimals for display).
- Per-day totals for the calendar, with and without a goal filter.
- Streak calculation: today with entries, today without entries but yesterday with, gaps, and empty data.
- Month grid generation: Monday-start, correct leading/trailing days, months starting on each weekday, leap-year February.
- Validation: reject empty descriptions, hours of 0, negative, over 24, or NaN.

---

## 9. Acceptance checklist

Claude Code should verify each of these before declaring the app done:

- [ ] App launches from `dist/StudyTracker.exe` with no console window and no internet connection.
- [ ] I can create a goal, and it shows 0 hours and an empty state.
- [ ] "Log hours for today" opens a form with today's local date pre-filled.
- [ ] Saving with an empty description or invalid hours is blocked with a visible error.
- [ ] After saving, the entry appears under the goal, and the goal's total hours updates.
- [ ] I can log an entry for a past date, and the list stays sorted with the latest date on top.
- [ ] I can edit and delete an entry, and totals update.
- [ ] Closing and reopening the app keeps all goals and entries.
- [ ] Calendar shows the right totals per day, and the month, goal filter, and day-click panel work.
- [ ] Deleting a goal warns how many entries will be removed.
- [ ] Export and Import round-trip correctly.
- [ ] `npm test` passes.

---

## 10. Out of scope (don't build unless asked)

User accounts, cloud sync, notifications or reminders, timers or stopwatches, mobile versions, auto-update, charts beyond the calendar. Keep it small, fast and reliable.
