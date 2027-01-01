import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { studyDayKey, syncPayload, validateSupabaseConfig } from '../src/shared/study-timer';
import type {
  DailyStudyLogInput,
  GroupBoard,
  GroupBoardGroup,
  GroupWeeklyBoard,
  StudyGroup,
  StudyProfile,
  SupabaseConfig,
  TimerState,
} from '../src/shared/types';

export { validateSupabaseConfig };

export interface GroupSyncClientOptions {
  fetchFn?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface GroupSyncError extends Error {
  offline?: boolean;
  status?: number;
  code?: string;
  errors?: Record<string, string>;
  cause?: unknown;
}

export interface GroupSyncClient {
  createStudyGroup(opts: {
    name: string;
    profile: StudyProfile;
    timer: TimerState;
    nowMs?: number;
  }): Promise<GroupBoardGroup>;
  joinStudyGroup(opts: {
    inviteCode: string;
    profile: StudyProfile;
    timer: TimerState;
    nowMs?: number;
  }): Promise<GroupBoardGroup>;
  syncStudyStatus(opts: {
    profile: StudyProfile;
    timer: TimerState;
    nowMs?: number;
  }): Promise<{ updated: number }>;
  syncStudyHistory(opts: {
    profile: StudyProfile;
    logs: DailyStudyLogInput[];
  }): Promise<{ synced: number }>;
  getMyGroups(opts: {
    profile: StudyProfile;
    studyDay?: string;
  }): Promise<StudyGroup[]>;
  getGroupBoard(opts: {
    groupId: string;
    profile: StudyProfile;
  }): Promise<GroupBoard>;
  getGroupWeeklyBoard(opts: {
    groupId: string;
    profile: StudyProfile;
    weekStart: string;
    weekEnd: string;
  }): Promise<GroupWeeklyBoard>;
  leaveStudyGroup(opts: {
    groupId: string;
    profile: StudyProfile;
  }): Promise<{ ok: boolean }>;
}

const NETWORK_ERR_RE =
  /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_TIMED_OUT|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET/i;

type ElectronSession = { fetch: typeof globalThis.fetch; setProxy(config: { mode: 'direct' }): Promise<void> };
let syncSessionPromise: Promise<ElectronSession> | null = null;

// Chromium's proxy auto-detect (WPAD) can stall the first request ~20s on Windows, so sync uses a direct-connection session.
function directSyncSession(): Promise<ElectronSession> | null {
  if (syncSessionPromise) return syncSessionPromise;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { session } = require('electron') as { session?: { fromPartition(name: string): ElectronSession } };
    const ses = session?.fromPartition('study-sync');
    if (!ses || typeof ses.fetch !== 'function') return null;
    syncSessionPromise = ses.setProxy({ mode: 'direct' }).then(() => ses);
    return syncSessionPromise;
  } catch {
    return null; // Outside Electron (e.g. Vitest / Node).
  }
}

// Uses the direct Electron session inside Electron, falling back to global fetch for tests.
function resolveFetch(fetchFn?: typeof globalThis.fetch): typeof globalThis.fetch {
  if (typeof fetchFn === 'function') return fetchFn;
  const sessionReady = directSyncSession();
  if (sessionReady) {
    return async (input, init) => (await sessionReady).fetch(input, init);
  }
  if (typeof globalThis.fetch === 'function') {
    return globalThis.fetch.bind(globalThis);
  }
  throw new Error('No fetch implementation available.');
}

function isNetworkFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string } };
  if (e.name === 'AbortError' || e.name === 'TypeError') return true;
  const msg = String(e.message || '');
  const code = String(e.code || e.cause?.code || '');
  return NETWORK_ERR_RE.test(msg) || NETWORK_ERR_RE.test(code);
}

function toOfflineError(err: unknown, timedOut: boolean): GroupSyncError {
  const e = err as { name?: string; message?: string } | undefined;
  const aborted = timedOut || e?.name === 'AbortError' || /AbortError/i.test(String(e?.message || ''));
  const out: GroupSyncError = new Error(
    aborted
      ? 'Could not reach Supabase (request timed out). Your timer is still saved locally.'
      : 'Could not reach Supabase. Check your internet connection — your timer is still saved locally.'
  );
  out.offline = true;
  out.cause = err;
  return out;
}

function timerRpcFields(profile: StudyProfile, timer: TimerState, nowMs: number) {
  const p = syncPayload(timer, profile?.displayName, nowMs);
  return {
    p_user_id: profile.userId,
    p_secret: profile.secret,
    p_display_name: p.display_name,
    p_study_day: p.study_day,
    p_accumulated_seconds: p.accumulated_seconds,
    p_status: p.status,
    p_started_at: p.started_at,
    p_subject: p.subject,
  };
}

export function createClient(
  config: Partial<SupabaseConfig> = {},
  { fetchFn, timeoutMs = 10000 }: GroupSyncClientOptions = {}
): GroupSyncClient {
  const validation = validateSupabaseConfig(config);
  if (!validation.ok) {
    const err: GroupSyncError = new Error(
      validation.errors.url || validation.errors.anonKey || 'Invalid Supabase configuration.'
    );
    err.errors = validation.errors;
    throw err;
  }

  const doFetch = resolveFetch(fetchFn);
  let lastFetchError: { err: unknown; timedOut: boolean } | null = null;

  const timedFetch: typeof globalThis.fetch = async (input, init) => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const upstreamSignal = init?.signal;
    const onUpstreamAbort = () => controller.abort();
    if (upstreamSignal) {
      if (upstreamSignal.aborted) controller.abort();
      else upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
    }

    lastFetchError = null;
    try {
      const res = await doFetch(input, { ...init, signal: controller.signal });
      if (res && typeof (res as Response).headers?.get !== 'function') {
        return Object.assign({}, res, { headers: new Headers() }) as Response;
      }
      return res;
    } catch (err) {
      lastFetchError = { err, timedOut };
      throw err;
    } finally {
      clearTimeout(timer);
      if (upstreamSignal) {
        upstreamSignal.removeEventListener('abort', onUpstreamAbort);
      }
    }
  };

  const supabase = createSupabaseClient(validation.value.url, validation.value.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: timedFetch,
    },
  });

  async function callRpc<T>(fnName: string, params: Record<string, unknown>): Promise<T> {
    const { data, error, status } = await supabase.rpc(fnName, params);
    const captured = lastFetchError;
    lastFetchError = null;

    if (error) {
      if (status === 0 || (captured && isNetworkFailure(captured.err)) || isNetworkFailure(error)) {
        throw toOfflineError(captured?.err || error, Boolean(captured?.timedOut));
      }
      if (status === 401 || status === 403) {
        const err: GroupSyncError = new Error('Invalid Supabase API key.');
        err.status = status;
        throw err;
      }
      if (status === 404 || error.code === 'PGRST202') {
        const err: GroupSyncError = new Error(
          'Group Study SQL schema is not installed on this Supabase project (see supabase/schema.sql).'
        );
        err.status = status;
        err.code = error.code;
        throw err;
      }
      if (typeof error.message === 'string' && error.message.trim()) {
        const err: GroupSyncError = new Error(error.message.trim());
        err.status = status;
        err.code = error.code;
        throw err;
      }
      const err: GroupSyncError = new Error(`Supabase request failed (${status}).`);
      err.status = status;
      throw err;
    }

    return data as T;
  }

  return {
    createStudyGroup({ name, profile, timer, nowMs = Date.now() }) {
      return callRpc<GroupBoardGroup>('create_study_group', {
        p_name: name,
        ...timerRpcFields(profile, timer, nowMs),
      });
    },

    joinStudyGroup({ inviteCode, profile, timer, nowMs = Date.now() }) {
      return callRpc<GroupBoardGroup>('join_study_group', {
        p_invite_code: inviteCode,
        ...timerRpcFields(profile, timer, nowMs),
      });
    },

    syncStudyStatus({ profile, timer, nowMs = Date.now() }) {
      return callRpc<{ updated: number }>('sync_study_status', timerRpcFields(profile, timer, nowMs));
    },

    syncStudyHistory({ profile, logs }) {
      return callRpc<{ synced: number }>('sync_study_history', {
        p_user_id: profile.userId,
        p_secret: profile.secret,
        p_logs: logs,
      });
    },

    async getMyGroups({ profile, studyDay = studyDayKey() }) {
      const rows = await callRpc<StudyGroup[]>('get_my_groups', {
        p_user_id: profile.userId,
        p_secret: profile.secret,
        p_study_day: studyDay,
      });
      return Array.isArray(rows) ? rows : [];
    },

    getGroupBoard({ groupId, profile }) {
      return callRpc<GroupBoard>('get_group_board', {
        p_group_id: groupId,
        p_user_id: profile.userId,
        p_secret: profile.secret,
      });
    },

    getGroupWeeklyBoard({ groupId, profile, weekStart, weekEnd }) {
      return callRpc<GroupWeeklyBoard>('get_group_weekly_board', {
        p_group_id: groupId,
        p_user_id: profile.userId,
        p_secret: profile.secret,
        p_week_start: weekStart,
        p_week_end: weekEnd,
      });
    },

    leaveStudyGroup({ groupId, profile }) {
      return callRpc<{ ok: boolean }>('leave_study_group', {
        p_group_id: groupId,
        p_user_id: profile.userId,
        p_secret: profile.secret,
      });
    },
  };
}
