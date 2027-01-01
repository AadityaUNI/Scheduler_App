import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as G from '../electron/group-sync';
import * as SUPABASE_CONFIG from '../electron/supabase-config';
import * as ST from '../src/shared/study-timer';
import type { StudyProfile } from '../src/shared/types';

const VALID_URL = SUPABASE_CONFIG.SUPABASE_URL;
const PUBLISHABLE_KEY = SUPABASE_CONFIG.SUPABASE_ANON_KEY;

function sampleProfile(overrides: Partial<StudyProfile> = {}): StudyProfile {
  return {
    userId: 'user-1111-2222-3333-444444444444',
    secret: 'sec-1111-2222-3333-444444444444',
    displayName: 'Aaditya',
    ...overrides,
  };
}

function sampleTimer(nowMs: number) {
  let timer = ST.emptyTimer(nowMs);
  timer.dailySeconds = 1800;
  timer = ST.startTimer(timer, { subject: 'Algorithms' }, nowMs);
  return timer;
}

function mockJsonResponse(status: number, body: unknown): Response {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  if (status >= 200 && status <= 599) {
    return new Response(payload, {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return {
    ok: false,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    async text() {
      return payload;
    },
    async json() {
      return typeof body === 'string' ? JSON.parse(body) : body;
    },
  } as unknown as Response;
}

describe('group-sync (@supabase/supabase-js)', () => {
  it('validates built-in supabase-config and createClient inputs', () => {
    expect(VALID_URL).toBe('https://vcxbluorofzhlfoqpmls.supabase.co');
    expect(PUBLISHABLE_KEY.startsWith('sb_publishable_')).toBe(true);
    expect(G.validateSupabaseConfig({ url: VALID_URL, anonKey: PUBLISHABLE_KEY }).ok).toBe(true);

    expect(() => G.createClient()).toThrow();
    expect(() => G.createClient({ url: '', anonKey: PUBLISHABLE_KEY })).toThrow();
    expect(() => G.createClient({ url: 'ftp://abc.supabase.co', anonKey: PUBLISHABLE_KEY })).toThrow();
    expect(() => G.createClient({ url: VALID_URL, anonKey: '' })).toThrow();
    expect(() => G.createClient({ url: VALID_URL, anonKey: 'sb_secret_forbidden_key_value' })).toThrow();
    expect(() => G.createClient({ url: VALID_URL, anonKey: 'short' })).toThrow();

    const client = G.createClient(
      { url: `${VALID_URL}/`, anonKey: PUBLISHABLE_KEY },
      { fetchFn: async () => mockJsonResponse(200, []) }
    );
    expect(typeof client.createStudyGroup).toBe('function');
    expect(typeof client.joinStudyGroup).toBe('function');
    expect(typeof client.syncStudyStatus).toBe('function');
    expect(typeof client.syncStudyHistory).toBe('function');
    expect(typeof client.getMyGroups).toBe('function');
    expect(typeof client.getGroupBoard).toBe('function');
    expect(typeof client.getGroupWeeklyBoard).toBe('function');
    expect(typeof client.leaveStudyGroup).toBe('function');
  });

  it('calls all 6 RPCs via @supabase/supabase-js with exact parameter names and apikey', async () => {
    const nowMs = new Date(2027, 0, 1, 10, 30, 0).getTime();
    const profile = sampleProfile();
    const timer = sampleTimer(nowMs);
    const expectedSync = ST.syncPayload(timer, profile.displayName, nowMs);

    interface RecordedCall {
      url: string;
      method: string;
      headers: Headers;
      signal: AbortSignal | null | undefined;
      body: Record<string, unknown>;
    }
    const calls: RecordedCall[] = [];

    const fetchFn: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      const rawBody = typeof init?.body === 'string' ? init.body : '{}';
      calls.push({
        url,
        method: init?.method || 'GET',
        headers,
        signal: init?.signal,
        body: JSON.parse(rawBody) as Record<string, unknown>,
      });

      if (url.endsWith('/get_my_groups')) return mockJsonResponse(200, []);
      if (url.endsWith('/get_group_board')) return mockJsonResponse(200, { group: { id: 'g1', name: 'HFT', invite_code: 'K7M-4NP' }, members: [] });
      if (url.endsWith('/sync_study_status')) return mockJsonResponse(200, { updated: 1 });
      if (url.endsWith('/leave_study_group')) return mockJsonResponse(200, { ok: true });
      return mockJsonResponse(200, { id: 'g1', name: 'HFT Prep', invite_code: 'K7M-4NP' });
    };

    const client = G.createClient({ url: `${VALID_URL}/`, anonKey: PUBLISHABLE_KEY }, { fetchFn });

    const cases = [
      {
        run: () => client.createStudyGroup({ name: 'HFT Prep', profile, timer, nowMs }),
        rpc: 'create_study_group',
        expectedBody: {
          p_name: 'HFT Prep',
          p_user_id: profile.userId,
          p_secret: profile.secret,
          p_display_name: expectedSync.display_name,
          p_study_day: expectedSync.study_day,
          p_accumulated_seconds: expectedSync.accumulated_seconds,
          p_status: expectedSync.status,
          p_started_at: expectedSync.started_at,
          p_subject: expectedSync.subject,
        },
      },
      {
        run: () => client.joinStudyGroup({ inviteCode: 'K7M-4NP', profile, timer, nowMs }),
        rpc: 'join_study_group',
        expectedBody: {
          p_invite_code: 'K7M-4NP',
          p_user_id: profile.userId,
          p_secret: profile.secret,
          p_display_name: expectedSync.display_name,
          p_study_day: expectedSync.study_day,
          p_accumulated_seconds: expectedSync.accumulated_seconds,
          p_status: expectedSync.status,
          p_started_at: expectedSync.started_at,
          p_subject: expectedSync.subject,
        },
      },
      {
        run: () => client.syncStudyStatus({ profile, timer, nowMs }),
        rpc: 'sync_study_status',
        expectedBody: {
          p_user_id: profile.userId,
          p_secret: profile.secret,
          p_display_name: expectedSync.display_name,
          p_study_day: expectedSync.study_day,
          p_accumulated_seconds: expectedSync.accumulated_seconds,
          p_status: expectedSync.status,
          p_started_at: expectedSync.started_at,
          p_subject: expectedSync.subject,
        },
      },
      {
        run: () => client.getMyGroups({ profile, studyDay: '2027-01-01' }),
        rpc: 'get_my_groups',
        expectedBody: {
          p_user_id: profile.userId,
          p_secret: profile.secret,
          p_study_day: '2027-01-01',
        },
      },
      {
        run: () => client.getGroupBoard({ groupId: 'group-uuid-1', profile }),
        rpc: 'get_group_board',
        expectedBody: {
          p_group_id: 'group-uuid-1',
          p_user_id: profile.userId,
          p_secret: profile.secret,
        },
      },
      {
        run: () => client.leaveStudyGroup({ groupId: 'group-uuid-1', profile }),
        rpc: 'leave_study_group',
        expectedBody: {
          p_group_id: 'group-uuid-1',
          p_user_id: profile.userId,
          p_secret: profile.secret,
        },
      },
    ];

    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      await c.run();
      const recorded = calls[i];
      expect(recorded.url).toBe(`${VALID_URL}/rest/v1/rpc/${c.rpc}`);
      expect(recorded.method).toBe('POST');
      expect(recorded.headers.get('apikey')).toBe(PUBLISHABLE_KEY);
      expect(recorded.signal).toBeInstanceOf(AbortSignal);
      expect(recorded.body).toEqual(c.expectedBody);
    }
  });

  it('aborts stalled requests after timeoutMs and marks err.offline = true', async () => {
    let aborted = false;
    const fetchFn: typeof globalThis.fetch = (_url, options) =>
      new Promise((_resolve, reject) => {
        const signal = options?.signal;
        expect(signal).toBeInstanceOf(AbortSignal);
        signal?.addEventListener(
          'abort',
          () => {
            aborted = true;
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true }
        );
      });

    const client = G.createClient({ url: VALID_URL, anonKey: PUBLISHABLE_KEY }, { fetchFn, timeoutMs: 25 });
    let caught: G.GroupSyncError | null = null;
    try {
      await client.getMyGroups({ profile: sampleProfile(), studyDay: '2027-01-01' });
    } catch (err) {
      caught = err as G.GroupSyncError;
    }

    expect(aborted).toBe(true);
    expect(caught).not.toBeNull();
    expect(caught?.offline).toBe(true);
    expect(caught?.message).toMatch(/timed out/i);
  });

  it('maps status: 0, TypeError, and network failures to err.offline = true', async () => {
    const networkErrors = [
      new TypeError('fetch failed'),
      new Error('net::ERR_INTERNET_DISCONNECTED'),
      new Error('connect ECONNREFUSED 127.0.0.1:443'),
      new Error('getaddrinfo ENOTFOUND vcxbluorofzhlfoqpmls.supabase.co'),
    ];

    for (const rawErr of networkErrors) {
      const client = G.createClient(
        { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
        {
          fetchFn: async () => {
            throw rawErr;
          },
        }
      );
      let caught: G.GroupSyncError | null = null;
      try {
        await client.syncStudyStatus({ profile: sampleProfile(), timer: ST.emptyTimer(Date.now()) });
      } catch (err) {
        caught = err as G.GroupSyncError;
      }
      expect(caught?.offline).toBe(true);
      expect(caught?.message.length).toBeGreaterThan(0);
    }

    // Explicit status: 0 response (without thrown fetch error) also maps to err.offline = true
    const zeroStatusClient = G.createClient(
      { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
      { fetchFn: async () => mockJsonResponse(0, { message: 'Network unavailable' }) }
    );
    let zeroCaught: G.GroupSyncError | null = null;
    try {
      await zeroStatusClient.getMyGroups({ profile: sampleProfile(), studyDay: '2027-01-01' });
    } catch (err) {
      zeroCaught = err as G.GroupSyncError;
    }
    expect(zeroCaught?.offline).toBe(true);
  });

  it('maps HTTP 401/403, 404/PGRST202, and Postgres raise exception messages', async () => {
    const profile = sampleProfile();

    for (const status of [401, 403]) {
      const client = G.createClient(
        { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
        { fetchFn: async () => mockJsonResponse(status, { message: 'Invalid API key' }) }
      );
      let caught: G.GroupSyncError | null = null;
      try {
        await client.getMyGroups({ profile, studyDay: '2027-01-01' });
      } catch (err) {
        caught = err as G.GroupSyncError;
      }
      expect(caught?.offline).toBeFalsy();
      expect(caught?.message).toBe('Invalid Supabase API key.');
      expect(caught?.status).toBe(status);
    }

    const schemaErrorResponses = [
      mockJsonResponse(404, { code: 'PGRST202', message: 'Could not find the function public.get_my_groups' }),
      mockJsonResponse(404, { message: 'Not Found' }),
      mockJsonResponse(400, { code: 'PGRST202', message: 'Could not find the function public.get_my_groups' }),
    ];

    for (const res of schemaErrorResponses) {
      const client = G.createClient(
        { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
        { fetchFn: async () => res }
      );
      let caught: G.GroupSyncError | null = null;
      try {
        await client.getMyGroups({ profile, studyDay: '2027-01-01' });
      } catch (err) {
        caught = err as G.GroupSyncError;
      }
      expect(caught?.offline).toBeFalsy();
      expect(caught?.message).toMatch(/supabase\/schema\.sql/i);
    }

    const pgExceptions = [
      'No study group found for that invite code.',
      'You are not a member of this group.',
    ];

    for (const pgMsg of pgExceptions) {
      const client = G.createClient(
        { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
        { fetchFn: async () => mockJsonResponse(400, { code: 'P0001', message: pgMsg, details: null, hint: null }) }
      );
      let caught: G.GroupSyncError | null = null;
      try {
        await client.getGroupBoard({ groupId: 'g1', profile });
      } catch (err) {
        caught = err as G.GroupSyncError;
      }
      expect(caught?.offline).toBeFalsy();
      expect(caught?.message).toBe(pgMsg);
    }
  });

  it('removes SCHEMA_SQL, buildHeaders, isLegacyJwt, and raw fetch/header boilerplate in favor of @supabase/supabase-js', () => {
    const groupSyncSrc = fs.readFileSync(path.resolve(__dirname, '../electron/group-sync.ts'), 'utf8');
    const configSrc = fs.readFileSync(path.resolve(__dirname, '../electron/supabase-config.ts'), 'utf8');

    expect(groupSyncSrc).toContain("from '@supabase/supabase-js'");
    expect(groupSyncSrc).toContain('supabase.rpc(');

    for (const forbidden of ['SCHEMA_SQL', 'buildHeaders', 'isLegacyJwt', '/rest/v1/rpc/']) {
      expect(groupSyncSrc).not.toContain(forbidden);
      expect(configSrc).not.toContain(forbidden);
    }

    expect((G as Record<string, unknown>).SCHEMA_SQL).toBeUndefined();
    expect((G as Record<string, unknown>).buildHeaders).toBeUndefined();
    expect((G as Record<string, unknown>).isLegacyJwt).toBeUndefined();
    expect((SUPABASE_CONFIG as Record<string, unknown>).SCHEMA_SQL).toBeUndefined();
  });

  it('calls sync_study_history and get_group_weekly_board with exact RPC names, payloads, and response mapping', async () => {
    const profile = sampleProfile();
    const logs = [
      { study_day: '2026-12-30', accumulated_seconds: 5400 },
      { study_day: '2026-12-29', accumulated_seconds: 3600 },
    ];
    const weeklyBoardPayload = {
      group: { id: 'group-uuid-1', name: 'HFT Prep', invite_code: 'K7M-4NP' },
      week_start: '2026-12-28',
      week_end: '2027-01-03',
      members: [
        {
          user_id: profile.userId,
          display_name: profile.displayName,
          study_day: '2027-01-01',
          accumulated_seconds: 1800,
          status: 'idle',
          started_at: null,
          subject: '',
        },
      ],
      logs: [
        { user_id: profile.userId, study_day: '2026-12-29', accumulated_seconds: 3600 },
      ],
    };

    const calls: Array<{ url: string; method: string; headers: Headers; body: Record<string, unknown> }> = [];
    const fetchFn: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
      calls.push({ url, method: init?.method || 'GET', headers, body });

      if (url.endsWith('/sync_study_history')) return mockJsonResponse(200, { synced: 2 });
      if (url.endsWith('/get_group_weekly_board')) return mockJsonResponse(200, weeklyBoardPayload);
      return mockJsonResponse(404, { message: 'Unknown RPC' });
    };

    const client = G.createClient({ url: VALID_URL, anonKey: PUBLISHABLE_KEY }, { fetchFn });

    const syncRes = await client.syncStudyHistory({ profile, logs });
    expect(syncRes).toEqual({ synced: 2 });
    expect(calls[0].url).toBe(`${VALID_URL}/rest/v1/rpc/sync_study_history`);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.get('apikey')).toBe(PUBLISHABLE_KEY);
    expect(calls[0].body).toEqual({
      p_user_id: profile.userId,
      p_secret: profile.secret,
      p_logs: logs,
    });

    const weeklyRes = await client.getGroupWeeklyBoard({
      groupId: 'group-uuid-1',
      profile,
      weekStart: '2026-12-28',
      weekEnd: '2027-01-03',
    });
    expect(weeklyRes).toEqual(weeklyBoardPayload);
    expect(calls[1].url).toBe(`${VALID_URL}/rest/v1/rpc/get_group_weekly_board`);
    expect(calls[1].method).toBe('POST');
    expect(calls[1].headers.get('apikey')).toBe(PUBLISHABLE_KEY);
    expect(calls[1].body).toEqual({
      p_group_id: 'group-uuid-1',
      p_user_id: profile.userId,
      p_secret: profile.secret,
      p_week_start: '2026-12-28',
      p_week_end: '2027-01-03',
    });
  });

  it('maps offline, timeout, and Postgres errors on syncStudyHistory and getGroupWeeklyBoard', async () => {
    const profile = sampleProfile();

    // Offline network error on syncStudyHistory
    const offlineClient = G.createClient(
      { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
      {
        fetchFn: async () => {
          throw new TypeError('fetch failed');
        },
      }
    );
    let syncErr: G.GroupSyncError | null = null;
    try {
      await offlineClient.syncStudyHistory({ profile, logs: [] });
    } catch (err) {
      syncErr = err as G.GroupSyncError;
    }
    expect(syncErr?.offline).toBe(true);

    // Timeout on getGroupWeeklyBoard
    const timeoutClient = G.createClient(
      { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
      {
        fetchFn: (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts?.signal?.addEventListener(
              'abort',
              () => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                reject(err);
              },
              { once: true }
            );
          }),
        timeoutMs: 20,
      }
    );
    let timeoutErr: G.GroupSyncError | null = null;
    try {
      await timeoutClient.getGroupWeeklyBoard({
        groupId: 'g1',
        profile,
        weekStart: '2026-12-28',
        weekEnd: '2027-01-03',
      });
    } catch (err) {
      timeoutErr = err as G.GroupSyncError;
    }
    expect(timeoutErr?.offline).toBe(true);
    expect(timeoutErr?.message).toMatch(/timed out/i);

    // Postgres authorization error on getGroupWeeklyBoard
    const authErrClient = G.createClient(
      { url: VALID_URL, anonKey: PUBLISHABLE_KEY },
      {
        fetchFn: async () =>
          mockJsonResponse(400, { code: 'P0001', message: 'You are not a member of this group.' }),
      }
    );
    let pgErr: G.GroupSyncError | null = null;
    try {
      await authErrClient.getGroupWeeklyBoard({
        groupId: 'g1',
        profile,
        weekStart: '2026-12-28',
        weekEnd: '2027-01-03',
      });
    } catch (err) {
      pgErr = err as G.GroupSyncError;
    }
    expect(pgErr?.offline).toBeFalsy();
    expect(pgErr?.message).toBe('You are not a member of this group.');
  });
});
