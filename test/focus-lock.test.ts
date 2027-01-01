import { describe, expect, it } from 'vitest';
import * as F from '../src/shared/focus-lock';

describe('focus-lock', () => {
  it('normalizeExe accepts names, .exe names and full paths', () => {
    expect(F.normalizeExe('Discord')).toBe('discord.exe');
    expect(F.normalizeExe('  Steam.EXE ')).toBe('steam.exe');
    expect(F.normalizeExe('"C:\\Program Files\\Epic\\EpicGamesLauncher.exe"')).toBe('epicgameslauncher.exe');
    expect(F.normalizeExe('')).toBe('');
    expect(F.normalizeExe(null)).toBe('');
    expect(F.normalizeExe(undefined)).toBe('');
    expect(F.normalizeExe('C:/Games/Valorant/valorant')).toBe('valorant.exe');
  });

  it('validateApp refuses Windows itself and this app', () => {
    expect(F.validateApp('explorer').ok).toBe(false);
    expect(F.validateApp('Taskmgr.exe').ok).toBe(false);
    expect(F.validateApp('electron.exe').ok).toBe(false);
    expect(F.validateApp('StudyTracker.exe').ok).toBe(false);
    expect(F.validateApp('Study Tracker').ok).toBe(false);
    expect(F.validateApp('   ').ok).toBe(false);
    expect(F.validateApp('bad|name').ok).toBe(false);
    expect(F.validateApp('a'.repeat(97)).ok).toBe(false); // 97 + '.exe' = 101 > 100
    expect(F.validateApp('discord')).toEqual({ ok: true, value: 'discord.exe' });
  });

  it('normalizeApps cleans, drops invalid, strips protected, and de-duplicates', () => {
    expect(F.normalizeApps(['Discord', 'discord.exe', 'explorer.exe', '', 'steam'])).toEqual([
      'discord.exe',
      'steam.exe',
    ]);
    expect(F.normalizeApps('discord')).toEqual([]);
    expect(F.normalizeApps(null)).toEqual([]);
    expect(F.normalizeApps(Array.from({ length: 80 }, (_, i) => `app${i}`))).toHaveLength(F.MAX_APPS);
    // Protected processes are completely stripped even with paths/uppercase/quotes
    const protectedInputs = [
      'C:\\Windows\\System32\\svchost.exe',
      '"EXPLORER.EXE"',
      'csrss',
      'StudyTracker.exe',
      'Electron.EXE',
      'chrome',
    ];
    expect(F.normalizeApps(protectedInputs)).toEqual(['chrome.exe']);
  });

  it('validateMinutes enforces whole minutes within [MIN_MINUTES, MAX_MINUTES]', () => {
    expect(F.validateMinutes(50)).toEqual({ ok: true, value: 50 });
    expect(F.validateMinutes('25')).toEqual({ ok: true, value: 25 });
    expect(F.validateMinutes(F.MIN_MINUTES)).toEqual({ ok: true, value: F.MIN_MINUTES });
    expect(F.validateMinutes(F.MAX_MINUTES)).toEqual({ ok: true, value: F.MAX_MINUTES });
    expect(F.validateMinutes(0).ok).toBe(false);
    expect(F.validateMinutes(-10).ok).toBe(false);
    expect(F.validateMinutes(2.5).ok).toBe(false);
    expect(F.validateMinutes(F.MAX_MINUTES + 1).ok).toBe(false);
    expect(F.validateMinutes('abc').ok).toBe(false);
    expect(F.validateMinutes('').ok).toBe(false);
    expect(F.validateMinutes(null).ok).toBe(false);
    expect(F.validateMinutes(NaN).ok).toBe(false);
    expect(F.validateMinutes(Infinity).ok).toBe(false);
  });

  it('activeLock keeps a running lock and drops finished or broken ones', () => {
    const now = 1_000_000_000;
    expect(F.activeLock({ until: now + 60000, apps: ['Discord'] }, now)).toEqual({
      until: now + 60000,
      apps: ['discord.exe'],
    });
    expect(F.activeLock({ until: now, apps: ['discord'] }, now)).toBeNull();
    expect(F.activeLock({ until: now - 1, apps: ['discord'] }, now)).toBeNull();
    expect(F.activeLock({ until: now + 60000, apps: [] }, now)).toBeNull();
    expect(F.activeLock({ until: now + 60000, apps: ['explorer.exe'] }, now)).toBeNull();
    expect(F.activeLock({ until: 'soon', apps: ['discord'] }, now)).toBeNull();
    expect(F.activeLock(null, now)).toBeNull();
    expect(F.activeLock(undefined, now)).toBeNull();
    // Longer than any lock can be: the clock must have jumped.
    expect(F.activeLock({ until: now + 2 * F.MAX_MINUTES * 60000, apps: ['discord'] }, now)).toBeNull();
  });

  it('parseTasklist and blockedRunning handle standard and malformed CSV lines', () => {
    const csv = [
      '"System Idle Process","0","Services","0","8 K"',
      '"Discord.exe","1234","Console","1","120,000 K"',
      '"Discord.exe","1240","Console","1","80,000 K"',
      '"chrome.exe","2000","Console","1","300,000 K"',
      '',
    ].join('\r\n');
    const names = F.parseTasklist(csv);
    expect(names).toEqual(['system idle process', 'discord.exe', 'discord.exe', 'chrome.exe']);
    expect(F.blockedRunning(names, ['discord', 'steam.exe'])).toEqual(['discord.exe']);
    expect(F.blockedRunning(names, [])).toEqual([]);
    // tasklist prints this line (not CSV) when a filter matches nothing.
    expect(F.parseTasklist('INFO: No tasks are running which match the specified criteria.')).toEqual([]);

    // Malformed / edge CSV lines
    const malformed = [
      '',
      '   ',
      '"","0","Services","0","0 K"',
      'unquoted.exe,123,Console',
      '"unterminated',
      '"Spotify.exe"',
      '\n',
    ].join('\n');
    expect(F.parseTasklist(malformed)).toEqual(['spotify.exe']);
    expect(F.parseTasklist(null)).toEqual([]);
    expect(F.parseTasklist(undefined)).toEqual([]);
  });

  it('formatRemaining and displayName', () => {
    expect(F.formatRemaining(0)).toBe('0:00');
    expect(F.formatRemaining(-5000)).toBe('0:00');
    expect(F.formatRemaining(7000)).toBe('0:07');
    expect(F.formatRemaining(42 * 60000 + 13000)).toBe('42:13');
    expect(F.formatRemaining(3909000)).toBe('1:05:09');
    expect(F.formatRemaining(500)).toBe('0:01');
    expect(F.displayName('discord.exe')).toBe('discord');
    expect(F.displayName('Discord.EXE')).toBe('Discord');
  });
});
