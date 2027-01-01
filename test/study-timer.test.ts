import { describe, expect, it } from 'vitest';
import * as T from '../src/shared/study-timer';
import type { TimerState } from '../src/shared/types';

describe('study-timer', () => {
  it('studyDayKey resets at 06:00 local time', () => {
    expect(T.studyDayKey(new Date(2027, 0, 1, 5, 59, 59))).toBe('2026-12-31');
    expect(T.studyDayKey(new Date(2027, 0, 1, 6, 0, 0))).toBe('2027-01-01');
    expect(T.studyDayKey(new Date(2027, 0, 1, 23, 59, 59))).toBe('2027-01-01');
    expect(T.studyDayKey(new Date(2027, 0, 2, 2, 30, 0))).toBe('2027-01-01');
    expect(T.studyDayKey(new Date(2027, 0, 2, 6, 0, 0))).toBe('2027-01-02');
    // Month and leap-year boundary at 05:59:59 -> 06:00:00
    expect(T.studyDayKey(new Date(2028, 2, 1, 5, 59, 59))).toBe('2028-02-29');
    expect(T.studyDayKey(new Date(2028, 2, 1, 6, 0, 0))).toBe('2028-03-01');
  });

  it('nextResetAt returns upcoming 06:00 local timestamp', () => {
    const before = new Date(2027, 0, 1, 4, 15, 0);
    expect(T.nextResetAt(before)).toBe(new Date(2027, 0, 1, 6, 0, 0, 0).getTime());

    const oneSecBefore = new Date(2027, 0, 1, 5, 59, 59);
    expect(T.nextResetAt(oneSecBefore)).toBe(new Date(2027, 0, 1, 6, 0, 0, 0).getTime());

    const atReset = new Date(2027, 0, 1, 6, 0, 0);
    expect(T.nextResetAt(atReset)).toBe(new Date(2027, 0, 2, 6, 0, 0, 0).getTime());

    const afternoon = new Date(2027, 0, 1, 14, 30, 0);
    expect(T.nextResetAt(afternoon)).toBe(new Date(2027, 0, 2, 6, 0, 0, 0).getTime());
  });

  it('timer lifecycle: start, pause (break), resume, stop adds to daily total', () => {
    const t0 = new Date(2027, 0, 1, 10, 0, 0).getTime();
    let timer = T.emptyTimer(t0);

    timer = T.startTimer(timer, { subject: 'Algorithms' }, t0);
    expect(timer.status).toBe('studying');
    expect(timer.subject).toBe('Algorithms');

    // After 25 minutes of studying
    const t1 = t0 + 25 * 60 * 1000;
    expect(T.currentSessionSeconds(timer, t1)).toBe(1500);
    expect(T.todayTotalSeconds(timer, t1)).toBe(1500);

    // Pause for a 10-minute break
    timer = T.pauseTimer(timer, t1);
    expect(timer.status).toBe('break');
    expect(timer.startedAt).toBeNull();
    expect(timer.sessionSeconds).toBe(1500);

    const t2 = t1 + 10 * 60 * 1000;
    expect(T.currentSessionSeconds(timer, t2)).toBe(1500);
    expect(T.todayTotalSeconds(timer, t2)).toBe(1500);

    // Resume for 15 more minutes
    timer = T.resumeTimer(timer, t2);
    expect(timer.status).toBe('studying');

    const t3 = t2 + 15 * 60 * 1000;
    expect(T.currentSessionSeconds(timer, t3)).toBe(2400);
    expect(T.todayTotalSeconds(timer, t3)).toBe(2400);

    // Stop session: folds 40m (2400s) into dailySeconds and records session
    const stopped = T.stopTimer(timer, { id: 'sess_1' }, t3);
    timer = stopped.timer;
    expect(timer.status).toBe('idle');
    expect(timer.sessionSeconds).toBe(0);
    expect(timer.dailySeconds).toBe(2400);
    expect(timer.sessions).toHaveLength(1);
    expect(stopped.session?.seconds).toBe(2400);
    expect(stopped.session?.subject).toBe('Algorithms');

    // Start and stop a second 10m session: dailySeconds becomes 3000
    const t4 = t3 + 5 * 60 * 1000;
    timer = T.startTimer(timer, { subject: 'USACO' }, t4);
    const t5 = t4 + 10 * 60 * 1000;
    const stopped2 = T.stopTimer(timer, { id: 'sess_2' }, t5);
    expect(stopped2.timer.dailySeconds).toBe(3000);
    expect(stopped2.timer.sessions).toHaveLength(2);
    expect(stopped2.timer.sessions[0].id).toBe('sess_2');
  });

  it('6:00 AM rollover resets idle/paused timers and carries active sessions cleanly', () => {
    const beforeReset = new Date(2027, 0, 2, 5, 30, 0).getTime(); // study day 2027-01-01
    const oneSecBefore = new Date(2027, 0, 2, 5, 59, 59).getTime();
    const atExactReset = new Date(2027, 0, 2, 6, 0, 0).getTime();
    const afterReset = new Date(2027, 0, 2, 6, 20, 0).getTime(); // study day 2027-01-02

    // Idle timer stays on old day at 05:59:59, then resets completely at 06:00:00
    const idle = { ...T.emptyTimer(beforeReset), dailySeconds: 7200 };
    expect(T.rolloverTimer(idle, oneSecBefore).dailySeconds).toBe(7200);
    expect(T.rolloverTimer(idle, oneSecBefore).day).toBe('2027-01-01');

    const rolledAtExact = T.rolloverTimer(idle, atExactReset);
    expect(rolledAtExact.day).toBe('2027-01-02');
    expect(rolledAtExact.dailySeconds).toBe(0);
    expect(rolledAtExact.status).toBe('idle');

    const rolledIdle = T.rolloverTimer(idle, afterReset);
    expect(rolledIdle.day).toBe('2027-01-02');
    expect(rolledIdle.dailySeconds).toBe(0);
    expect(rolledIdle.status).toBe('idle');

    // Paused timer also resets cleanly at 6:00 AM
    let paused = T.startTimer(T.emptyTimer(beforeReset), { subject: 'Math' }, beforeReset);
    paused = T.pauseTimer(paused, beforeReset + 10 * 60 * 1000);
    const rolledPaused = T.rolloverTimer(paused, afterReset);
    expect(rolledPaused.day).toBe('2027-01-02');
    expect(rolledPaused.dailySeconds).toBe(0);
    expect(rolledPaused.status).toBe('idle');

    // Actively studying across 6:00 AM starts fresh from 06:00:00 (20 min elapsed by 06:20)
    let active = { ...T.emptyTimer(beforeReset), dailySeconds: 3600 };
    active = T.startTimer(active, { subject: 'Systems' }, beforeReset);
    const rolledActive = T.rolloverTimer(active, afterReset);
    expect(rolledActive.day).toBe('2027-01-02');
    expect(rolledActive.dailySeconds).toBe(0);
    expect(rolledActive.status).toBe('studying');
    expect(T.todayTotalSeconds(rolledActive, afterReset)).toBe(20 * 60);

    // Stale studying session older than 24h is discarded on rollover
    const twoDaysLater = afterReset + 48 * 3600 * 1000;
    const staleRolled = T.rolloverTimer(active, twoDaysLater);
    expect(staleRolled.status).toBe('idle');
    expect(staleRolled.dailySeconds).toBe(0);
  });

  it('syncPayload computes exact accumulated_seconds and started_at for Supabase', () => {
    const t0 = new Date(2027, 0, 1, 9, 0, 0).getTime();
    let timer = { ...T.emptyTimer(t0), dailySeconds: 1800 };
    timer = T.startTimer(timer, { subject: 'LeetCode' }, t0);
    timer = T.pauseTimer(timer, t0 + 600 * 1000); // 600s paused session
    const t1 = t0 + 900 * 1000;
    timer = T.resumeTimer(timer, t1);

    const p = T.syncPayload(timer, 'Aaditya', t1 + 30 * 1000);
    expect(p.study_day).toBe('2027-01-01');
    expect(p.accumulated_seconds).toBe(2400); // 1800 + 600
    expect(p.status).toBe('studying');
    expect(p.started_at).toBe(new Date(t1).toISOString());

    // Live member calculation from that payload matches local todayTotalSeconds
    const now = t1 + 125 * 1000;
    expect(T.memberLiveSeconds(p, '2027-01-01', now)).toBe(T.todayTotalSeconds(timer, now));
  });

  it('memberLiveSeconds and sortMembers handle stale study days and tie-breaking', () => {
    const now = new Date(2027, 0, 2, 12, 0, 0).getTime();
    const day = '2027-01-02';
    const members = [
      {
        user_id: 'u1',
        display_name: 'Sam',
        study_day: '2027-01-01',
        accumulated_seconds: 9999,
        status: 'studying' as const,
        started_at: new Date(now - 60000).toISOString(),
      },
      {
        user_id: 'u2',
        display_name: 'Alex',
        study_day: day,
        accumulated_seconds: 1200,
        status: 'studying' as const,
        started_at: new Date(now - 600 * 1000).toISOString(),
      },
      {
        user_id: 'u3',
        display_name: 'Maya',
        study_day: day,
        accumulated_seconds: 2500,
        status: 'break' as const,
        started_at: null,
      },
      {
        user_id: 'u4',
        display_name: 'Ben',
        study_day: day,
        accumulated_seconds: 1800,
        status: 'idle' as const,
        started_at: null,
      },
    ];

    const sorted = T.sortMembers(members, day, now);
    expect(sorted.map((m) => m.display_name)).toEqual(['Maya', 'Alex', 'Ben', 'Sam']);
    expect(sorted[0].liveSeconds).toBe(2500);
    expect(sorted[1].liveSeconds).toBe(1800);
    expect(sorted[1].effectiveStatus).toBe('studying'); // ties broken: studying beats idle
    expect(sorted[2].liveSeconds).toBe(1800);
    expect(sorted[3].liveSeconds).toBe(0); // yesterday's data resets to 0
    expect(sorted[3].effectiveStatus).toBe('idle');

    // Full tie-breaking: studying > break > idle, then alphabetical display_name
    const tied = [
      { user_id: '1', display_name: 'zoe', study_day: day, accumulated_seconds: 100, status: 'idle', started_at: null },
      { user_id: '2', display_name: 'amy', study_day: day, accumulated_seconds: 100, status: 'idle', started_at: null },
      { user_id: '3', display_name: 'dan', study_day: day, accumulated_seconds: 100, status: 'break', started_at: null },
      { user_id: '4', display_name: 'bob', study_day: day, accumulated_seconds: 100, status: 'studying', started_at: now },
      { user_id: '5', display_name: 'ada', study_day: day, accumulated_seconds: 100, status: 'studying', started_at: now },
    ];
    expect(T.sortMembers(tied, day, now).map((m) => m.display_name)).toEqual(['ada', 'bob', 'dan', 'amy', 'zoe']);
    expect(T.sortMembers(null, day, now)).toEqual([]);
  });

  it('stress: rapid 250 start/pause/resume/stop transitions maintain invariants', () => {
    let now = new Date(2027, 0, 1, 7, 0, 0).getTime();
    let timer: TimerState = T.emptyTimer(now);

    for (let i = 0; i < 65; i++) {
      // Transition 1: start (idle -> studying)
      timer = T.startTimer(timer, { subject: `  Topic   ${i}  ` }, now);
      expect(timer.status).toBe('studying');

      // No-op invalid transitions while studying
      expect(T.resumeTimer(timer, now).status).toBe('studying');

      now += 15 * 1000;
      // Transition 2: pause (studying -> break)
      timer = T.pauseTimer(timer, now);
      expect(timer.status).toBe('break');
      expect(T.pauseTimer(timer, now).status).toBe('break');

      now += 5 * 1000;
      // Transition 3: resume (break -> studying)
      timer = T.resumeTimer(timer, now);
      expect(timer.status).toBe('studying');

      now += 20 * 1000;
      // Transition 4: stop (studying -> idle)
      const res = T.stopTimer(timer, { id: `rapid_${i}` }, now);
      timer = res.timer;
      expect(timer.status).toBe('idle');
      expect(res.session?.seconds).toBe(35);
      expect(timer.sessions.length).toBeLessThanOrEqual(100);

      // No-op stop/pause/resume while idle
      expect(T.stopTimer(timer, {}, now).session).toBeNull();
      expect(T.pauseTimer(timer, now).status).toBe('idle');
      expect(T.resumeTimer(timer, now).status).toBe('idle');

      now += 5 * 1000;
    }

    // 65 * 4 = 260 primary transitions + no-op guards
    expect(timer.dailySeconds).toBe(65 * 35);
    expect(timer.sessions).toHaveLength(65);
    expect(timer.sessions[0].id).toBe('rapid_64');
  });

  it('handles invalid subjects, extreme/negative durations, and malformed timer objects', () => {
    const now = new Date(2027, 0, 1, 10, 0, 0).getTime();
    const longSubj = '  Algo   '.repeat(20);
    const t = T.startTimer(T.emptyTimer(now), { subject: longSubj }, now);
    expect(t.subject.length).toBeLessThanOrEqual(T.SUBJECT_MAX);
    expect(t.subject).not.toMatch(/\s{2,}/);

    const normalized = T.normalizeTimer(
      {
        day: 'not-a-date',
        dailySeconds: 999999,
        status: 'studying',
        startedAt: null, // missing startedAt forces idle
        sessionSeconds: -50,
        subject: '   Graph   Theory   ',
        sessions: [
          null,
          { seconds: 0 }, // < 1s dropped
          { seconds: 120, endedAt: now, subject: 'DP' },
        ],
      },
      now
    );
    expect(normalized.day).toBe('2027-01-01');
    expect(normalized.dailySeconds).toBe(T.MAX_DAY_SECONDS);
    expect(normalized.status).toBe('idle');
    expect(normalized.sessionSeconds).toBe(0);
    expect(normalized.subject).toBe('Graph Theory');
    expect(normalized.sessions).toHaveLength(1);
    expect(normalized.sessions[0].seconds).toBe(120);

    // Zero-second stop produces no session record
    const tZero = T.startTimer(T.emptyTimer(now), {}, now);
    const stoppedZero = T.stopTimer(tZero, {}, now);
    expect(stoppedZero.session).toBeNull();
    expect(stoppedZero.timer.sessions).toHaveLength(0);
  });

  it('formatting helpers and validators', () => {
    expect(T.formatClockHMS(0)).toBe('00:00:00');
    expect(T.formatClockHMS(3665)).toBe('01:01:05');
    expect(T.formatClockHMS(-10)).toBe('00:00:00');
    expect(T.formatShortDuration(0)).toBe('0m');
    expect(T.formatShortDuration(45)).toBe('45s');
    expect(T.formatShortDuration(1500)).toBe('25m');
    expect(T.formatShortDuration(5400)).toBe('1h 30m');
    expect(T.formatShortDuration(7200)).toBe('2h');
    expect(T.secondsToLogHours(1800)).toBe(0.5);
    expect(T.secondsToLogHours(2700)).toBe(0.75);
    expect(T.secondsToLogHours(10)).toBe(0.01);
    expect(T.secondsToLogHours(999999)).toBe(24);

    expect(T.validateDisplayName('  Aaditya  ')).toEqual({ ok: true, value: 'Aaditya' });
    expect(T.validateDisplayName('   ').ok).toBe(false);
    expect(T.validateDisplayName('x'.repeat(T.DISPLAY_NAME_MAX + 1)).ok).toBe(false);
    expect(T.validateGroupName('HFT Prep').ok).toBe(true);
    expect(T.validateGroupName('').ok).toBe(false);
    expect(T.validateGroupName('x'.repeat(T.GROUP_NAME_MAX + 1)).ok).toBe(false);
    expect(T.normalizeInviteCode(' k7m4np ')).toBe('K7M-4NP');
    expect(T.validateInviteCode('k7m-4np')).toEqual({ ok: true, value: 'K7M-4NP' });
    expect(T.validateInviteCode('12').ok).toBe(false);
    expect(T.validateInviteCode('A'.repeat(13)).ok).toBe(false);

    expect(
      T.validateSupabaseConfig({ url: 'https://abc.supabase.co/', anonKey: 'sb_publishable_1234567890abcdef' })
    ).toEqual({
      ok: true,
      errors: {},
      value: { url: 'https://abc.supabase.co', anonKey: 'sb_publishable_1234567890abcdef' },
    });
    expect(
      T.validateSupabaseConfig({ url: 'https://abc.supabase.co', anonKey: 'sb_secret_not_allowed_here' }).ok
    ).toBe(false);
    expect(T.validateSupabaseConfig({ url: 'ftp://abc.supabase.co', anonKey: 'sb_publishable_1234567890abcdef' }).ok).toBe(false);
    expect(T.validateSupabaseConfig({ url: 'not-a-url', anonKey: 'short' }).ok).toBe(false);
  });

  it('editTimerSession updates duration, timestamps, subject, dailySeconds, and syncPayload', () => {
    const t0 = new Date(2027, 0, 1, 9, 0, 0).getTime();
    let timer = T.emptyTimer(t0);
    timer = T.startTimer(timer, { subject: 'Algorithms' }, t0);
    const t1 = t0 + 1800 * 1000; // 30m = 1800s
    timer = T.stopTimer(timer, { id: 'sess_1' }, t1).timer;

    // Second session: 20m = 1200s
    const t2 = t1 + 300 * 1000;
    timer = T.startTimer(timer, { subject: 'DP' }, t2);
    const t3 = t2 + 1200 * 1000;
    timer = T.stopTimer(timer, { id: 'sess_2' }, t3).timer;
    expect(timer.dailySeconds).toBe(3000);

    // Duration increase (+600s -> 2400s): dailySeconds increases by exact delta (+600)
    timer = T.editTimerSession(timer, 'sess_1', { seconds: 2400 }, t3);
    expect(timer.dailySeconds).toBe(3600);
    const s1AfterInc = timer.sessions.find((s) => s.id === 'sess_1')!;
    expect(s1AfterInc.seconds).toBe(2400);
    expect(s1AfterInc.endedAt).toBe(s1AfterInc.startedAt + 2400 * 1000);
    expect(T.syncPayload(timer, 'Aaditya', t3).accumulated_seconds).toBe(3600);

    // Duration decrease (-900s -> 1500s): dailySeconds decreases by exact delta (-900)
    timer = T.editTimerSession(timer, 'sess_1', { seconds: 1500 }, t3);
    expect(timer.dailySeconds).toBe(2700);
    expect(T.syncPayload(timer, 'Aaditya', t3).accumulated_seconds).toBe(2700);

    // Editing both startedAt & endedAt keeps seconds consistent and updates dailySeconds
    const newStart = t0 + 60 * 1000;
    const newEnd = newStart + 3600 * 1000; // 3600s (+2100 delta)
    timer = T.editTimerSession(timer, 'sess_1', { startedAt: newStart, endedAt: newEnd }, t3);
    const s1Range = timer.sessions.find((s) => s.id === 'sess_1')!;
    expect(s1Range.startedAt).toBe(newStart);
    expect(s1Range.endedAt).toBe(newEnd);
    expect(s1Range.seconds).toBe(3600);
    expect(timer.dailySeconds).toBe(4800);

    // Editing startedAt only or endedAt only
    timer = T.editTimerSession(timer, 'sess_1', { startedAt: newStart + 600 * 1000 }, t3);
    expect(timer.sessions.find((s) => s.id === 'sess_1')!.seconds).toBe(3000);
    expect(timer.dailySeconds).toBe(4200);

    timer = T.editTimerSession(timer, 'sess_1', { endedAt: newEnd + 300 * 1000 }, t3);
    expect(timer.sessions.find((s) => s.id === 'sess_1')!.seconds).toBe(3300);
    expect(timer.dailySeconds).toBe(4500);

    // Editing seconds + endedAt anchors start to endedAt - seconds*1000
    timer = T.editTimerSession(timer, 'sess_2', { seconds: 600, endedAt: t3 }, t3);
    const s2Edited = timer.sessions.find((s) => s.id === 'sess_2')!;
    expect(s2Edited.endedAt).toBe(t3);
    expect(s2Edited.startedAt).toBe(t3 - 600 * 1000);
    expect(s2Edited.seconds).toBe(600);
    expect(timer.dailySeconds).toBe(3900);

    // Subject sanitization and clearing to empty string (including null coercion)
    timer = T.editTimerSession(timer, 'sess_1', { subject: '  Graph   Theory  ' }, t3);
    expect(timer.sessions.find((s) => s.id === 'sess_1')!.subject).toBe('Graph Theory');
    timer = T.editTimerSession(timer, 'sess_1', { subject: null as unknown as string }, t3);
    expect(timer.sessions.find((s) => s.id === 'sess_1')!.subject).toBe('');

    // Unknown sessionId is a safe no-op
    const untouched = T.editTimerSession(timer, 'missing_id', { seconds: 999 }, t3);
    expect(untouched.dailySeconds).toBe(timer.dailySeconds);

    // Rejects invalid / non-positive ranges & durations
    expect(() => T.editTimerSession(timer, 'sess_1', { seconds: 0 }, t3)).toThrow();
    expect(() => T.editTimerSession(timer, 'sess_1', { seconds: -30 }, t3)).toThrow();
    expect(() => T.editTimerSession(timer, 'sess_1', { seconds: NaN }, t3)).toThrow();
    expect(() => T.editTimerSession(timer, 'sess_1', { startedAt: t1, endedAt: t1 }, t3)).toThrow();
    expect(() => T.editTimerSession(timer, 'sess_1', { startedAt: t1, endedAt: t1 - 1000 }, t3)).toThrow();
    expect(() => T.editTimerSession(timer, 'sess_1', { startedAt: t1, endedAt: t1 + 500 }, t3)).toThrow();
    expect(() => T.editTimerSession(timer, 'sess_1', { startedAt: Infinity }, t3)).toThrow();
    expect(() => T.editTimerSession(timer, 'sess_1', { endedAt: NaN }, t3)).toThrow();
  });

  it('deleteTimerSession and clamping at 0 and MAX_DAY_SECONDS (86400)', () => {
    const t0 = new Date(2027, 0, 1, 8, 0, 0).getTime();
    let timer = T.emptyTimer(t0);
    timer = T.startTimer(timer, { subject: 'A' }, t0);
    const t1 = t0 + 1800 * 1000;
    timer = T.stopTimer(timer, { id: 's1' }, t1).timer;

    timer = T.startTimer(timer, { subject: 'B' }, t1 + 60_000);
    const t2 = t1 + 60_000 + 3600 * 1000;
    timer = T.stopTimer(timer, { id: 's2' }, t2).timer;
    expect(timer.dailySeconds).toBe(5400);

    // Over-24h edit clamps both session seconds and dailySeconds to MAX_DAY_SECONDS (86400)
    const maxed = T.editTimerSession(
      timer,
      's1',
      { startedAt: t0, endedAt: t0 + (T.MAX_DAY_SECONDS + 7200) * 1000 },
      t2
    );
    expect(maxed.sessions.find((s) => s.id === 's1')!.seconds).toBe(T.MAX_DAY_SECONDS);
    expect(maxed.dailySeconds).toBe(T.MAX_DAY_SECONDS);
    expect(T.syncPayload(maxed, 'Aaditya', t2).accumulated_seconds).toBe(T.MAX_DAY_SECONDS);

    // Deleting a session removes it and subtracts its seconds from dailySeconds
    const afterDelete = T.deleteTimerSession(timer, 's2', t2);
    expect(afterDelete.sessions.map((s) => s.id)).toEqual(['s1']);
    expect(afterDelete.dailySeconds).toBe(1800);
    expect(T.syncPayload(afterDelete, 'Aaditya', t2).accumulated_seconds).toBe(1800);

    // Deleting a session when dailySeconds was smaller clamps at 0
    const lowDaily: TimerState = { ...timer, dailySeconds: 500 };
    const clampedZero = T.deleteTimerSession(lowDaily, 's2', t2);
    expect(clampedZero.dailySeconds).toBe(0);
    expect(T.syncPayload(clampedZero, 'Aaditya', t2).accumulated_seconds).toBe(0);

    // Deleting a missing session is a safe no-op
    expect(T.deleteTimerSession(afterDelete, 'nope', t2).dailySeconds).toBe(1800);
  });

  it('finalizedDaySeconds and recordTimerInHistory capture 6:00 AM rollover boundaries accurately', () => {
    // Studying started at 05:30 on 2027-01-02 (still study day 2027-01-01), with 1800s already accumulated.
    const startBefore = new Date(2027, 0, 2, 5, 30, 0).getTime();
    const oneSecBeforeReset = new Date(2027, 0, 2, 5, 59, 59).getTime();
    const atExactReset = new Date(2027, 0, 2, 6, 0, 0).getTime();
    const twentyMinAfterReset = new Date(2027, 0, 2, 6, 20, 0).getTime();

    let active = { ...T.emptyTimer(startBefore), dailySeconds: 1800 };
    active = T.startTimer(active, { subject: 'Systems' }, startBefore);

    // At 05:59:59, still on 2027-01-01: 1800 + 1799s = 3599s
    expect(T.finalizedDaySeconds(active, oneSecBeforeReset)).toEqual({
      day: '2027-01-01',
      seconds: 3599,
    });

    // At 06:00:00 and 06:20:00, pre-rollover active session for 2027-01-01 is capped at 06:00:00 (30m = 1800s -> 3600s total)
    expect(T.finalizedDaySeconds(active, atExactReset)).toEqual({
      day: '2027-01-01',
      seconds: 3600,
    });
    expect(T.finalizedDaySeconds(active, twentyMinAfterReset)).toEqual({
      day: '2027-01-01',
      seconds: 3600,
    });

    // Post-06:00 carried into 2027-01-02 has 20m = 1200s at 06:20:00
    const carried = T.rolloverTimer(active, twentyMinAfterReset);
    expect(carried.day).toBe('2027-01-02');
    expect(T.todayTotalSeconds(carried, twentyMinAfterReset)).toBe(1200);

    // recordTimerInHistory saves finalized previous day and updates current day when edited down to 0
    let hist = T.recordTimerInHistory({}, active, twentyMinAfterReset);
    expect(hist['2027-01-01']).toBe(3600);

    // Paused timer across 6:00 AM keeps dailySeconds + sessionSeconds without extra wall time
    let paused = { ...T.emptyTimer(startBefore), dailySeconds: 900 };
    paused = T.startTimer(paused, { subject: 'Math' }, startBefore);
    paused = T.pauseTimer(paused, startBefore + 600_000); // +600s = 1500s
    expect(T.finalizedDaySeconds(paused, twentyMinAfterReset)).toEqual({
      day: '2027-01-01',
      seconds: 1500,
    });

    // Editing/deleting all sessions on current day down to 0 overwrites existing entry in history
    const day2Start = new Date(2027, 0, 2, 10, 0, 0).getTime();
    let day2 = T.startTimer(T.emptyTimer(day2Start), { subject: 'DP' }, day2Start);
    day2 = T.stopTimer(day2, { id: 's_del' }, day2Start + 1800_000).timer;
    hist = T.recordTimerInHistory(hist, day2, day2Start + 1800_000);
    expect(hist['2027-01-02']).toBe(1800);

    const zeroed = T.deleteTimerSession(day2, 's_del', day2Start + 1800_000);
    hist = T.recordTimerInHistory(hist, zeroed, day2Start + 1800_000);
    expect(hist['2027-01-02']).toBe(0);

    const entries = T.historyLogEntries(hist, zeroed, day2Start + 1800_000);
    expect(entries).toEqual([
      { study_day: '2027-01-02', accumulated_seconds: 0 },
      { study_day: '2027-01-01', accumulated_seconds: 3600 },
    ]);
  });

  it('weekDays aligns any date to Mon-Sun local dates', () => {
    // 2027-01-01 is Friday; its Monday is 2026-12-28 and Sunday is 2027-01-03
    expect(T.weekDays('2027-01-01')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    // Sunday 2027-01-03 maps to the same Mon-Sun week
    expect(T.weekDays('2027-01-03')[0]).toBe('2026-12-28');
    expect(T.weekDays('2027-01-03')[6]).toBe('2027-01-03');
  });

  it('buildWeeklyMemberRows buckets Mon-Sun, handles live ticking, stale peers, zero states, session edits, and sorting', () => {
    const nowMs = new Date(2027, 0, 1, 14, 0, 0).getTime(); // Fri 2027-01-01 14:00 (study_day 2027-01-01)
    const weekStart = '2026-12-28';
    const currentStudyDay = '2027-01-01';

    // Self has 1800s logged earlier today, currently studying for 10m (600s) -> 2400s live today,
    // plus 7200s on Mon (2026-12-28) and 3600s on Wed (2026-12-30) in selfDailyHistory.
    let selfTimer = { ...T.emptyTimer(nowMs), dailySeconds: 1800 };
    selfTimer = T.startTimer(selfTimer, { subject: 'Graphs' }, nowMs - 600_000);

    const members = [
      {
        user_id: 'self-u1',
        display_name: 'Aaditya',
        study_day: currentStudyDay,
        accumulated_seconds: 100, // stale server copy should be overridden by selfTimer
        status: 'idle' as const,
        started_at: null,
        subject: 'Old Subject',
      },
      {
        user_id: 'peer-active',
        display_name: 'Maya',
        study_day: currentStudyDay,
        accumulated_seconds: 3600,
        status: 'studying' as const,
        started_at: new Date(nowMs - 900_000).toISOString(), // +15m = 4500s live today
        subject: 'USACO',
      },
      {
        user_id: 'peer-stale',
        display_name: 'Ben',
        study_day: '2026-12-30', // stale study_day -> 0s for today, preserves earlier days from logs
        accumulated_seconds: 9999,
        status: 'studying' as const,
        started_at: new Date(nowMs - 60_000).toISOString(),
        subject: 'DP',
      },
      {
        user_id: 'peer-zero',
        display_name: 'Zoe',
        study_day: '2026-12-29',
        accumulated_seconds: 0,
        status: 'idle' as const,
        started_at: null,
        subject: '',
      },
    ];

    const logs = [
      { user_id: 'self-u1', study_day: '2026-12-28', accumulated_seconds: 7200 },
      { user_id: 'peer-active', study_day: '2026-12-29', accumulated_seconds: 10800 },
      { user_id: 'peer-stale', study_day: '2026-12-29', accumulated_seconds: 3600 },
      { user_id: 'peer-stale', study_day: '2026-12-30', accumulated_seconds: 5400 },
    ];

    const rows = T.buildWeeklyMemberRows({
      members,
      logs,
      weekStart,
      currentStudyDay,
      nowMs,
      selfUserId: 'self-u1',
      selfTimer,
      selfDailyHistory: { '2026-12-28': 7200, '2026-12-30': 3600 },
    });

    // Weekly totals: Maya = 10800 + 4500 = 15300, Aaditya = 7200 + 3600 + 2400 = 13200, Ben = 3600 + 5400 = 9000, Zoe = 0
    expect(rows.map((r) => r.user_id)).toEqual(['peer-active', 'self-u1', 'peer-stale', 'peer-zero']);
    expect(rows[0].totalSeconds).toBe(15300);
    expect(rows[0].dailySecondsByDay['2027-01-01']).toBe(4500);
    expect(rows[0].effectiveStatus).toBe('studying');

    // Optimistic self overrides
    const selfRow = rows[1];
    expect(selfRow.effectiveStatus).toBe('studying');
    expect(selfRow.subject).toBe('Graphs');
    expect(selfRow.dailySecondsByDay['2026-12-28']).toBe(7200);
    expect(selfRow.dailySecondsByDay['2026-12-29']).toBe(0);
    expect(selfRow.dailySecondsByDay['2026-12-30']).toBe(3600);
    expect(selfRow.dailySecondsByDay['2027-01-01']).toBe(2400);
    expect(selfRow.totalSeconds).toBe(13200);

    // Stale peer has 0 today, preserves Mon-Thu logs
    const staleRow = rows[2];
    expect(staleRow.effectiveStatus).toBe('idle');
    expect(staleRow.dailySecondsByDay['2026-12-29']).toBe(3600);
    expect(staleRow.dailySecondsByDay['2026-12-30']).toBe(5400);
    expect(staleRow.dailySecondsByDay['2027-01-01']).toBe(0);
    expect(staleRow.totalSeconds).toBe(9000);

    // Zero-activity member has 0 across all 7 days
    const zeroRow = rows[3];
    expect(Object.values(zeroRow.dailySecondsByDay)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(zeroRow.totalSeconds).toBe(0);

    // Deleting a session on self down to 0 immediately updates weekly total & today's bucket
    let dayTimer = T.startTimer(T.emptyTimer(nowMs), { subject: 'Temp' }, nowMs - 1800_000);
    dayTimer = T.stopTimer(dayTimer, { id: 'del_me' }, nowMs).timer;
    const deletedTimer = T.deleteTimerSession(dayTimer, 'del_me', nowMs);
    const updatedHistory = T.recordTimerInHistory({ '2026-12-28': 7200, '2027-01-01': 1800 }, deletedTimer, nowMs);
    const afterDeleteRows = T.buildWeeklyMemberRows({
      members: [members[0]],
      logs: [{ user_id: 'self-u1', study_day: '2027-01-01', accumulated_seconds: 1800 }],
      weekStart,
      currentStudyDay,
      nowMs,
      selfUserId: 'self-u1',
      selfTimer: deletedTimer,
      selfDailyHistory: updatedHistory,
    });
    expect(afterDeleteRows[0].dailySecondsByDay['2027-01-01']).toBe(0);
    expect(afterDeleteRows[0].totalSeconds).toBe(7200);
  });
});
