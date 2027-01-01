# Study Tracker — Agent Guide

Desktop study tracker built with **Electron 44 + React 18 + TypeScript + Vite**, with a companion **Today Desktop Widget**, an **Android/Capacitor** widget build, and **Supabase** group study timer sync.

## Stack & Commands
- **UI**: React 18, TypeScript, Vite (`scripts/build-renderer.mjs` → `dist-renderer/`), `lucide-react` icons, plain CSS with light/dark `prefers-color-scheme` tokens.
- **Electron**: TypeScript (`electron/*.ts`, `preload.ts` → `dist-electron/` and `preload.js`). Strict renderer sandbox (`contextIsolation: true`, `nodeIntegration: false`, strict CSP `'self'`).
- **Tests**: Vitest + React Testing Library (`test/*.test.ts(x)`).
- **Commands**:
  - `npm run typecheck` — typechecks renderer, Electron main, and preload tsconfigs.
  - `npm test` — runs full Vitest suite.
  - `npm run build` — compiles Electron TS + Vite renderer bundles.
  - `npm start` — builds and launches Electron desktop app.
  - `npm run dist` — builds Windows portable `dist/StudyTracker.exe` (close any running `StudyTracker.exe` first to avoid file lock).
  - `npm run build:web` / `npm run apk` — builds Capacitor/Android widget (`dist-web/`).
  - `.github/workflows/build.yml` — builds Windows (`.exe`) and macOS (`arm64` + `x64` `.dmg`/`.zip`) on `workflow_dispatch` or `v*` tags.

## Directory Layout
```text
electron/
  main.ts                # Windows, IPC handlers, atomic JSON storage, Windows Focus Lock, macOS guards
  group-sync.ts          # @supabase/supabase-js client calling the 6 Postgres RPCs
  supabase-config.ts     # Baked-in Supabase URL & public publishable key (sb_publishable_...)
preload.ts               # Exposes typed window.api bridge (compiles to preload.js)
main.js                  # Thin CJS shim loading dist-electron/electron/main.js
src/
  shared/
    types.ts             # Shared TypeScript interfaces for data, timer, groups, IPC
    logic.ts             # Pure date/goal/schedule/task/practice/validation helpers (local dates only!)
    study-timer.ts       # Pure 6:00 AM study-day reset, timer state machine, session edit/delete, leaderboard
    focus-lock.ts        # Pure Windows process-blocking helpers
    catalog.ts           # LeetCode/USACO catalog helpers
  app/
    App.tsx              # Topbar (5 global tabs + live timer pill) and view router
    hooks/useStudyTracker.ts # Central state, optimistic updates, 1s ticker, 10s board poll, IPC subscriptions
    components/
      GoalsLogView.tsx   # Global "Goals & Log" tab -> sub-tabs: Goals, Logged (heatmap calendar)
      ScheduleView.tsx   # Global "Schedule" tab -> sub-tabs: Create a Plan, Time Table
      TasksView.tsx      # Global "Tasks" tab -> weekly tasks + carry-over
      PracticeView.tsx   # Global "Practice" tab -> sub-tabs: LeetCode, USACO
      GroupsView.tsx     # Global "Groups" tab -> daily timer, editable sessions, live group leaderboard
      Modal.tsx          # Shared accessible dialog & confirm modals
  widget/
    WidgetApp.tsx        # Compact Today widget (schedule, weekly tasks, Focus Lock, synced study timer)
  styles.css / widget.css
web/                     # Capacitor/web shim (web-api.ts, index.html, mobile.css)
supabase/schema.sql      # Deployed Postgres schema + 6 SECURITY DEFINER RPCs
test/                    # Vitest suites (logic, study-timer, focus-lock, group-sync, data-preservation, UI, compat, challenger)
```

## Key Architecture & Invariants
1. **Local Dates Only (Australia/Adelaide UTC+10:30)**: Never use `new Date().toISOString().slice(0, 10)` or `new Date('YYYY-MM-DD')` for calendar dates; always use `Logic.todayLocal()` / `Logic.parseISODate()`.
2. **6:00 AM Study-Day Reset**: Group Study Timer rolls over daily at `06:00` local time via `StudyTimer.studyDayKey()` and `rolloverTimer()`.
3. **Storage Separation (in `app.getPath('userData')`)**:
   - `data.json` — goals, entries, problems, limits, schedules, tasks (atomic `.tmp` + `.backup.json`; exported/imported by user).
   - `study-groups.json` — local `profile` (`userId`, `secret`, `displayName`), `timer` state & today's sessions, cached `groups` (never exported, keeps `secret` local).
   - `settings.json` — window zoom, widget bounds/mode/pin, Focus Lock state.
   - Preserve backwards compatibility with existing user data files on upgrade.
4. **Supabase Group Sync**:
   - Project: `study-tracker` (`vcxbluorofzhlfoqpmls`, `ap-southeast-2`).
   - Direct table access on `study_groups` / `study_members` is revoked with RLS enabled; all calls go through 6 `SECURITY DEFINER` RPCs in `supabase/schema.sql` (`create_study_group`, `join_study_group`, `sync_study_status`, `get_my_groups`, `get_group_board`, `leave_study_group`) verified by `(user_id, member_secret)`.
   - All network I/O stays in `electron/main.ts` (`group-sync.ts`). Sync is completely automatic and silent (subtle indicator shown **only** when offline or on error; never expose raw Supabase URL or test/reset/SQL buttons in UI).
   - Cross-window sync: `data:changed`, `study:changed`, and `lock:changed` keep main app and Today widget in sync in real time.
5. **macOS Compatibility**: Guard Windows-only APIs (`setAppUserModelId`, `tasklist`/`taskkill` Focus Lock) behind `process.platform === 'win32'`. On `darwin`, use `titleBarStyle: 'hiddenInset'`, `body.mac` topbar padding, and a native App/Edit/Window menu.

## Code Style & User Preferences
- **Readability & debuggability first**: Simple, idiomatic TypeScript/React functions and standard SDKs (`@supabase/supabase-js`, `lucide-react`) over low-level boilerplate.
- **Balanced component size**: Medium-sized domain components — avoid fragmenting into dozens of tiny files.
- **Minimal comments**: Concise one-liner function comments where helpful; don't scatter comments everywhere.
- **Zero-lag UI**: Every click updates local state/UI optimistically before any async disk/network call.
- **Theme**: Clean monochrome (`--bg`, `--surface`, `--border`, `--text`, `--primary`) with blue (`--accent`) as the single accent color, automatic light/dark mode.
