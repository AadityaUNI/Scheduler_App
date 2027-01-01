import type { ActiveLock, ValidationResult } from './types';

export const MIN_MINUTES = 1;
export const MAX_MINUTES = 12 * 60;
export const MAX_APPS = 50;
export const PRESETS = [25, 50, 90] as const;

// Used until the list is first changed; removing them all keeps it empty.
export const DEFAULT_APPS = ['discord.exe'];

// Never closed, even if listed: Windows itself, and this app.
export const PROTECTED = new Set<string>([
  'explorer.exe', 'svchost.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe', 'lsass.exe',
  'services.exe', 'smss.exe', 'dwm.exe', 'system', 'registry', 'fontdrvhost.exe',
  'sihost.exe', 'taskhostw.exe', 'ctfmon.exe', 'conhost.exe', 'runtimebroker.exe',
  'searchhost.exe', 'startmenuexperiencehost.exe', 'shellexperiencehost.exe',
  'textinputhost.exe', 'taskmgr.exe', 'logonui.exe', 'audiodg.exe', 'spoolsv.exe',
  'electron.exe', 'studytracker.exe', 'study tracker.exe',
]);

// "Discord", "discord.exe", "C:\...\Discord.exe" -> "discord.exe"
export function normalizeExe(name: unknown): string {
  let s = String(name == null ? '' : name).trim().replace(/^"+|"+$/g, '');
  s = (s.split(/[\\/]/).pop() ?? '').trim().toLowerCase();
  if (!s) return '';
  if (!s.endsWith('.exe')) s += '.exe';
  return s;
}

export function validateApp(name: unknown): ValidationResult<string> {
  const exe = normalizeExe(name);
  if (!exe || exe === '.exe') return { ok: false, error: 'Type an app name, like discord.exe.' };
  if (/[<>:"|?*]/.test(exe) || exe.length > 100) return { ok: false, error: "That isn't a valid program name." };
  if (PROTECTED.has(exe)) return { ok: false, error: `${exe} is part of Windows or this app, so it can't be blocked.` };
  return { ok: true, value: exe };
}

// Cleaned, de-duplicated list; anything invalid is dropped.
export function normalizeApps(list: unknown): string[] {
  const out: string[] = [];
  for (const a of Array.isArray(list) ? list : []) {
    const r = validateApp(a);
    if (r.ok && !out.includes(r.value)) out.push(r.value);
    if (out.length >= MAX_APPS) break;
  }
  return out;
}

export function validateMinutes(m: unknown): ValidationResult<number> {
  const n = Number(m);
  if (!Number.isFinite(n) || Math.round(n) !== n) {
    return { ok: false, error: 'Enter a whole number of minutes.' };
  }
  if (n < MIN_MINUTES) return { ok: false, error: 'Lock for at least 1 minute.' };
  if (n > MAX_MINUTES) return { ok: false, error: 'The longest lock is 12 hours.' };
  return { ok: true, value: n };
}

// A saved lock, or null if it's missing, malformed or already over.
export function activeLock(lock: unknown, now = Date.now()): ActiveLock | null {
  if (!lock || typeof lock !== 'object') return null;
  const raw = lock as { until?: unknown; apps?: unknown };
  const until = Number(raw.until);
  if (!Number.isFinite(until) || until <= now) return null;
  // A clock jump can't stretch a lock past its longest length.
  if (until - now > MAX_MINUTES * 60000 + 60000) return null;
  const apps = normalizeApps(raw.apps);
  if (!apps.length) return null;
  return { until, apps };
}

// Image names from `tasklist /fo csv /nh` output, lower-cased.
export function parseTasklist(csv: unknown): string[] {
  const names: string[] = [];
  for (const line of String(csv).split(/\r?\n/)) {
    const m = line.match(/^"([^"]*)"/);
    if (m && m[1]) names.push(m[1].toLowerCase());
  }
  return names;
}

// Which blocked apps are in a list of running image names.
export function blockedRunning(running: string[], apps: string[]): string[] {
  const set = new Set(apps.map(normalizeExe));
  return [...new Set(running.map((r) => r.toLowerCase()).filter((r) => set.has(r)))];
}

// "1:05:09" / "42:13" / "0:07"
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

// "discord.exe" -> "discord"
export function displayName(exe: string): string {
  return String(exe).replace(/\.exe$/i, '');
}
