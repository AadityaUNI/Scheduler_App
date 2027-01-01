import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  WifiOff,
} from 'lucide-react';
import * as Logic from '../../shared/logic';
import * as StudyTimer from '../../shared/study-timer';
import type {
  Goal,
  GroupBoardMember,
  StudyGroup,
  StudySession,
  TimerSessionPatch,
} from '../../shared/types';
import { plural, type GroupsBoardMode, type StudyUiState } from '../hooks/useStudyTracker';
import { ConfirmDialog, Modal } from './Modal';

function memberInitials(name: string): string {
  const parts = String(name || 'S').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function toTimeInputValue(epochMs: number): string {
  const d = new Date(epochMs);
  return `${StudyTimer.pad2(d.getHours())}:${StudyTimer.pad2(d.getMinutes())}`;
}

function parseTimeInputOnDay(baseEpochMs: number, hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  const d = new Date(baseEpochMs);
  d.setHours(h, min, 0, 0);
  return d.getTime();
}

// Placeholder for days later this week that haven't happened yet.
function FutureDayCell() {
  return (
    <td className="num study-weekly-cell is-future" title="Upcoming" aria-label="Upcoming">
      –
    </td>
  );
}

function weeklyTitle(weekStart: string, curWeekStart: string): string {
  if (weekStart === curWeekStart) return 'This week';
  if (weekStart === Logic.addDays(curWeekStart, -7)) return 'Last week';
  return `Week of ${Logic.formatWeekRange(weekStart)}`;
}

export interface GroupsViewProps {
  study: StudyUiState;
  goals: Goal[];
  hasInFlightSaves: boolean;
  boardMode?: GroupsBoardMode;
  onBoardModeChange?: (mode: GroupsBoardMode) => void;
  weekStart?: string;
  onWeekChange?: (weekStart: string) => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  subjectDraft?: string;
  onSubjectFocus: (focused: boolean) => void;
  onSubjectChange: (subject: string) => void;
  onLogSession: (session: StudySession) => void;
  onEditSession: (
    sessionId: string,
    patch: TimerSessionPatch
  ) => { ok: true } | { ok: false; error: string };
  onDeleteSession: (sessionId: string) => void;
  onSelectGroup: (groupId: string) => void;
  onRefreshBoard: () => void;
  onRefreshWeeklyBoard?: () => void;
  onCreateGroup: (name: string) => Promise<{ ok: boolean; error?: string }>;
  onJoinGroup: (inviteCode: string) => Promise<{ ok: boolean; error?: string }>;
  onLeaveGroup: (groupId: string, groupName: string) => void;
  onUpdateDisplayName: (displayName: string) => Promise<{ ok: boolean; error?: string }>;
  onToast: (message: string, kind?: 'error') => void;
}

export function GroupsView({
  study,
  goals,
  hasInFlightSaves,
  boardMode = 'today',
  onBoardModeChange,
  weekStart: weekStartProp,
  onWeekChange,
  onStart,
  onPause,
  onResume,
  onStop,
  subjectDraft,
  onSubjectFocus,
  onSubjectChange,
  onLogSession,
  onEditSession,
  onDeleteSession,
  onSelectGroup,
  onRefreshBoard,
  onRefreshWeeklyBoard,
  onCreateGroup,
  onJoinGroup,
  onLeaveGroup,
  onUpdateDisplayName,
  onToast,
}: GroupsViewProps) {
  const [nameModalOpen, setNameModalOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [leaveTarget, setLeaveTarget] = useState<StudyGroup | null>(null);
  const [editingSession, setEditingSession] = useState<StudySession | null>(null);
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<StudySession | null>(null);

  const nowMs = Date.now();
  const timer = StudyTimer.rolloverTimer(study.timer, nowMs);
  const totalSec = StudyTimer.todayTotalSeconds(timer, nowMs);
  const sessSec = StudyTimer.currentSessionSeconds(timer, nowMs);

  const activeGroup = useMemo(() => {
    if (!study.groups.length) return null;
    return study.groups.find((g) => g.id === study.activeGroupId) || study.groups[0];
  }, [study.groups, study.activeGroupId]);

  const effectiveMembers = useMemo((): GroupBoardMember[] => {
    const board = study.board;
    if (!board || !Array.isArray(board.members)) return [];
    const uid = study.profile.userId;
    if (!uid) return board.members;
    const payload = StudyTimer.syncPayload(timer, study.profile.displayName, nowMs);
    return board.members.map((m) => (m.user_id === uid ? { ...m, ...payload } : m));
  }, [study.board, study.profile.userId, study.profile.displayName, hasInFlightSaves, timer, nowMs]);

  const hasBoardForGroup = Boolean(
    activeGroup && study.board && study.board.group && study.board.group.id === activeGroup.id
  );
  const sortedMembers = useMemo(
    () => (hasBoardForGroup ? StudyTimer.sortMembers(effectiveMembers, timer.day, nowMs) : []),
    [hasBoardForGroup, effectiveMembers, timer.day, nowMs]
  );
  const maxBoardSeconds = Math.max(3600, ...sortedMembers.map((m) => m.liveSeconds));
  const studyingCount = sortedMembers.filter((m) => m.effectiveStatus === 'studying').length;

  const curWeekStart = Logic.weekStart(timer.day);
  const effectiveWeekStart =
    weekStartProp && Logic.isValidISODate(weekStartProp)
      ? Logic.weekStart(weekStartProp)
      : curWeekStart;
  const weekDays = useMemo(() => StudyTimer.weekDays(effectiveWeekStart), [effectiveWeekStart]);
  const hasWeeklyBoard = Boolean(
    activeGroup &&
    study.weeklyBoard &&
    study.weeklyBoard.group &&
    study.weeklyBoard.group.id === activeGroup.id &&
    study.weeklyBoard.week_start === effectiveWeekStart
  );
  const weeklyRows = useMemo(() => {
    if (!hasWeeklyBoard || !study.weeklyBoard) return [];
    return StudyTimer.buildWeeklyMemberRows({
      members: study.weeklyBoard.members,
      logs: study.weeklyBoard.logs,
      weekStart: effectiveWeekStart,
      currentStudyDay: timer.day,
      nowMs,
      selfUserId: study.profile.userId,
      selfTimer: timer,
      selfDailyHistory: study.dailyHistory,
    });
  }, [
    hasWeeklyBoard,
    study.weeklyBoard,
    effectiveWeekStart,
    timer,
    nowMs,
    study.profile.userId,
    study.dailyHistory,
  ]);
  const weeklyStudyingCount = weeklyRows.filter((r) => r.effectiveStatus === 'studying').length;
  const weeklyDayTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const day of weekDays) totals[day] = 0;
    for (const row of weeklyRows) {
      for (const day of weekDays) {
        totals[day] += row.dailySecondsByDay[day] || 0;
      }
    }
    return totals;
  }, [weekDays, weeklyRows]);
  const grandWeeklyTotal = useMemo(
    () => weeklyRows.reduce((acc, row) => acc + row.totalSeconds, 0),
    [weeklyRows]
  );

  const handleRefresh = () => {
    if (boardMode === 'weekly') {
      (onRefreshWeeklyBoard || onRefreshBoard)();
    } else {
      onRefreshBoard();
    }
  };

  const statusLabel =
    timer.status === 'studying' ? 'Studying' : timer.status === 'break' ? 'On break' : 'Idle';
  const sessionText =
    timer.status === 'idle' ? 'Ready to start' : `Session ${StudyTimer.formatClockHMS(sessSec)}`;

  const showSyncIndicator = study.syncStatus === 'offline' || study.syncStatus === 'error';

  const copyInviteCode = async () => {
    if (!activeGroup?.invite_code) return;
    try {
      await navigator.clipboard.writeText(activeGroup.invite_code);
      onToast(`Copied invite code ${activeGroup.invite_code}`);
    } catch {
      onToast(`Invite code: ${activeGroup.invite_code}`);
    }
  };

  return (
    <section id="view-groups" className="view" role="tabpanel" aria-labelledby="tab-groups">
      <div className="container container-wide">
        <div className="study-layout">
          <section className="study-card study-timer-card" aria-label="Study timer">
            <div className="study-card-top">
              <div>
                <div className="study-day-label">{StudyTimer.formatStudyDayLabel(timer.day)}</div>
                <div className="study-reset-note">Resets at 6:00 AM</div>
              </div>
              <div className="study-top-right">
                <button
                  type="button"
                  id="study-name-btn"
                  className="btn btn-ghost btn-sm study-name-btn"
                  title="Edit display name"
                  onClick={() => setNameModalOpen(true)}
                >
                  {study.profile.displayName || 'Student'}
                </button>
                {showSyncIndicator ? (
                  <span
                    className={`sync-indicator ${study.syncStatus}`}
                    title={
                      study.syncError ||
                      (study.syncStatus === 'offline'
                        ? 'Offline — saved locally and will sync when back online'
                        : 'Sync failed')
                    }
                    role="status"
                  >
                    {study.syncStatus === 'offline' ? (
                      <WifiOff size={12} aria-hidden="true" />
                    ) : (
                      <AlertCircle size={12} aria-hidden="true" />
                    )}
                    {study.syncStatus === 'offline' ? 'Offline' : 'Sync error'}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="study-clock-wrap">
              <div className="study-status-row">
                <span className={`study-status-badge ${timer.status}`}>
                  <i className="study-status-dot" aria-hidden="true" />
                  {statusLabel}
                </span>
                <span id="study-clock-session" className="study-clock-session num">
                  {sessionText}
                </span>
              </div>
              <div id="study-clock-total" className="study-clock-total num">
                {StudyTimer.formatClockHMS(totalSec)}
              </div>
            </div>

            <div className="study-subject-wrap">
              <label htmlFor="study-subject-input" className="sr-only">
                What are you studying?
              </label>
              <input
                id="study-subject-input"
                type="text"
                maxLength={StudyTimer.SUBJECT_MAX}
                list="study-subject-list"
                placeholder="What are you studying? (optional)"
                value={subjectDraft ?? timer.subject ?? ''}
                autoComplete="off"
                onFocus={() => onSubjectFocus(true)}
                onBlur={() => onSubjectFocus(false)}
                onChange={(e) => onSubjectChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
              <datalist id="study-subject-list">
                {goals
                  .filter((g) => !g.archived)
                  .map((g) => (
                    <option key={g.id} value={g.name} />
                  ))}
              </datalist>
            </div>

            <div className="study-controls">
              {timer.status === 'idle' ? (
                <button type="button" className="btn btn-primary study-btn-main" onClick={onStart}>
                  <Play size={14} aria-hidden="true" />
                  Start studying
                </button>
              ) : timer.status === 'studying' ? (
                <>
                  <button type="button" className="btn study-btn-main" onClick={onPause}>
                    <Pause size={14} aria-hidden="true" />
                    Take a break
                  </button>
                  <button type="button" className="btn btn-danger" onClick={onStop}>
                    <Square size={14} aria-hidden="true" />
                    Stop &amp; save
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-primary study-btn-main" onClick={onResume}>
                    <Play size={14} aria-hidden="true" />
                    Resume
                  </button>
                  <button type="button" className="btn btn-danger" onClick={onStop}>
                    <Square size={14} aria-hidden="true" />
                    Stop &amp; save
                  </button>
                </>
              )}
            </div>

            <div id="study-sessions" className="study-sessions">
              <div className="study-sessions-head">
                <h3>Today&apos;s sessions</h3>
                {timer.sessions.length > 0 ? (
                  <span>{plural(timer.sessions.length, 'session')}</span>
                ) : null}
              </div>
              {timer.sessions.length > 0 ? (
                <ul className="study-sessions-list">
                  {timer.sessions.map((sess) => (
                    <li key={sess.id} className="study-session-row">
                      <span className="study-session-time num">
                        {StudyTimer.formatTimeOfDay(sess.startedAt)}
                      </span>
                      <span className="study-session-dur num">
                        {StudyTimer.formatShortDuration(sess.seconds)}
                      </span>
                      <span className="study-session-subj">
                        {sess.subject || 'Study session'}
                      </span>
                      <span className="study-session-act">
                        {sess.loggedEntryId ? (
                          <span className="study-logged-badge">Logged ✓</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onLogSession(sess)}
                          >
                            Log to goal
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          title="Edit session"
                          aria-label="Edit session"
                          onClick={() => setEditingSession(sess)}
                        >
                          <Pencil size={15} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="Delete session"
                          aria-label="Delete session"
                          onClick={() => setDeleteSessionTarget(sess)}
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="study-sessions-empty">
                  Completed sessions appear here so you can log them to a goal in one click.
                </p>
              )}
            </div>
          </section>

          <section className="study-card study-groups-card" aria-label="Study groups">
            <div className="study-groups-bar">
              <div className="study-group-pills" role="tablist" aria-label="Your groups">
                {study.groups.length > 0 ? (
                  study.groups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className={`study-group-pill${activeGroup?.id === g.id ? ' active' : ''}`}
                      onClick={() => onSelectGroup(g.id)}
                    >
                      {g.name}
                    </button>
                  ))
                ) : (
                  <span className="study-no-groups-label">Groups</span>
                )}
              </div>
              <div className="study-groups-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setCreateModalOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" />
                  Create group
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setJoinModalOpen(true)}
                >
                  Join with code
                </button>
              </div>
            </div>

            <div className="study-groups-body">
              {!study.groups.length || !activeGroup ? (
                <div className="empty-state study-empty">
                  <h2>No study groups yet</h2>
                  <p>
                    Create a group and share its invite code, or join a friend&apos;s group to see
                    live study timers.
                  </p>
                  <div className="study-empty-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setCreateModalOpen(true)}
                    >
                      <Plus size={14} aria-hidden="true" />
                      Create group
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setJoinModalOpen(true)}
                    >
                      Join with code
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="study-group-head">
                    <div className="study-group-title">
                      <h2>{activeGroup.name}</h2>
                      <p id="study-group-summary" className="study-group-summary">
                        {boardMode === 'weekly'
                          ? hasWeeklyBoard
                            ? `${weeklyStudyingCount} studying · ${plural(weeklyRows.length, 'member')}`
                            : study.weeklyBoardLoading
                              ? 'Loading week…'
                              : 'Weekly breakdown'
                          : hasBoardForGroup
                            ? `${studyingCount} studying · ${plural(sortedMembers.length, 'member')}`
                            : study.boardLoading
                              ? 'Loading group…'
                              : 'Cached group'}
                      </p>
                    </div>
                    <div className="study-group-tools">
                      <div className="sub-seg study-board-seg" role="tablist" aria-label="Board view">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={boardMode === 'today'}
                          onClick={() => onBoardModeChange?.('today')}
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={boardMode === 'weekly'}
                          onClick={() => onBoardModeChange?.('weekly')}
                        >
                          Weekly
                        </button>
                      </div>
                      <button
                        type="button"
                        className="study-code-btn"
                        title="Copy invite code"
                        onClick={copyInviteCode}
                      >
                        <Copy size={13} aria-hidden="true" />
                        <span className="num">{activeGroup.invite_code}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={boardMode === 'weekly' ? 'Refresh weekly breakdown' : 'Refresh leaderboard'}
                        aria-label={boardMode === 'weekly' ? 'Refresh weekly breakdown' : 'Refresh leaderboard'}
                        onClick={handleRefresh}
                      >
                        <RefreshCw size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm study-leave-btn"
                        onClick={() => setLeaveTarget(activeGroup)}
                      >
                        Leave
                      </button>
                    </div>
                  </div>

                  {boardMode === 'weekly' ? (
                    <>
                      <div className="study-week-bar">
                        <div>
                          <h3>{weeklyTitle(effectiveWeekStart, curWeekStart)}</h3>
                          <p className="study-week-range">
                            {Logic.formatWeekRange(effectiveWeekStart)}
                            {hasWeeklyBoard
                              ? ` · Team total ${StudyTimer.formatShortDuration(grandWeeklyTotal)}`
                              : ''}
                          </p>
                        </div>
                        <div className="plan-toolbar-actions week-nav">
                          <button
                            type="button"
                            className="icon-btn"
                            title="Previous week"
                            aria-label="Previous week"
                            onClick={() => onWeekChange?.(Logic.addDays(effectiveWeekStart, -7))}
                          >
                            <ChevronLeft size={16} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={effectiveWeekStart === curWeekStart}
                            onClick={() => onWeekChange?.(curWeekStart)}
                          >
                            This week
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Next week"
                            aria-label="Next week"
                            disabled={effectiveWeekStart >= curWeekStart}
                            onClick={() => onWeekChange?.(Logic.addDays(effectiveWeekStart, 7))}
                          >
                            <ChevronRight size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {study.weeklyBoardError && hasWeeklyBoard ? (
                        <p className="study-inline-err">{study.weeklyBoardError}</p>
                      ) : null}

                      {study.weeklyBoardError && !hasWeeklyBoard ? (
                        <div className="study-board-msg">
                          <p>{study.weeklyBoardError}</p>
                          <button type="button" className="btn btn-sm" onClick={handleRefresh}>
                            Retry
                          </button>
                        </div>
                      ) : !hasWeeklyBoard && study.weeklyBoardLoading ? (
                        <div className="study-board-msg">
                          <p>Loading weekly breakdown…</p>
                        </div>
                      ) : !hasWeeklyBoard ? (
                        <div className="study-board-msg">
                          <p>Weekly breakdown unavailable.</p>
                          <button type="button" className="btn btn-sm" onClick={handleRefresh}>
                            Retry
                          </button>
                        </div>
                      ) : !weeklyRows.length ? (
                        <div className="study-board-msg">
                          <p>No activity recorded this week.</p>
                        </div>
                      ) : (
                        <div className="study-weekly-table-wrap">
                          <table className="study-weekly-table" aria-label="Weekly group study hours">
                            <thead>
                              <tr>
                                <th scope="col" className="study-weekly-member-col">
                                  Member
                                </th>
                                {weekDays.map((day, idx) => (
                                  <th
                                    key={day}
                                    scope="col"
                                    className={`num study-weekly-day-col${day === timer.day ? ' is-today' : ''}`}
                                  >
                                    <span className="study-weekly-dow">
                                      {Logic.WEEKDAYS_MON[idx]}
                                    </span>
                                    <span className="study-weekly-dom">
                                      {Logic.parseISODate(day).getDate()}
                                    </span>
                                  </th>
                                ))}
                                <th scope="col" className="num study-weekly-total-col">
                                  Total
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {weeklyRows.map((row) => {
                                const isYou = row.user_id === study.profile.userId;
                                return (
                                  <tr key={row.user_id} className={isYou ? 'is-you' : undefined}>
                                    <th scope="row" className="study-weekly-member-cell">
                                      <div className="study-weekly-member">
                                        <span
                                          className={`study-avatar-sm ${row.effectiveStatus}`}
                                          aria-hidden="true"
                                        >
                                          {memberInitials(row.display_name)}
                                        </span>
                                        <span className="study-weekly-member-name">
                                          {row.display_name}
                                        </span>
                                        {isYou ? <span className="study-you-tag">You</span> : null}
                                        {row.effectiveStatus === 'studying' ? (
                                          <span
                                            className="study-weekly-dot"
                                            title={
                                              row.subject
                                                ? `Studying · ${row.subject}`
                                                : 'Studying'
                                            }
                                            aria-label="Currently studying"
                                          />
                                        ) : null}
                                      </div>
                                    </th>
                                    {weekDays.map((day) => {
                                      if (day > timer.day) return <FutureDayCell key={day} />;
                                      const secs = row.dailySecondsByDay[day] || 0;
                                      const lvl = secs > 0 ? Logic.heatLevel(secs / 3600) : 0;
                                      return (
                                        <td
                                          key={day}
                                          className={`num study-weekly-cell${secs === 0 ? ' is-zero' : ` has-time heat-${lvl}`}${day === timer.day ? ' is-today' : ''}`}
                                          title={StudyTimer.formatClockHMS(secs)}
                                        >
                                          {StudyTimer.formatShortDuration(secs)}
                                        </td>
                                      );
                                    })}
                                    <td
                                      className={`num study-weekly-total-cell${row.totalSeconds === 0 ? ' is-zero' : ''}`}
                                      title={StudyTimer.formatClockHMS(row.totalSeconds)}
                                    >
                                      {StudyTimer.formatShortDuration(row.totalSeconds)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                            <tfoot>
                              <tr className="study-weekly-foot">
                                <th scope="row" className="study-weekly-member-cell">
                                  Team total
                                </th>
                                {weekDays.map((day) => {
                                  if (day > timer.day) return <FutureDayCell key={day} />;
                                  const secs = weeklyDayTotals[day] || 0;
                                  return (
                                    <td
                                      key={day}
                                      className={`num study-weekly-cell${secs === 0 ? ' is-zero' : ''}${day === timer.day ? ' is-today' : ''}`}
                                      title={StudyTimer.formatClockHMS(secs)}
                                    >
                                      {StudyTimer.formatShortDuration(secs)}
                                    </td>
                                  );
                                })}
                                <td
                                  className={`num study-weekly-total-cell${grandWeeklyTotal === 0 ? ' is-zero' : ''}`}
                                  title={StudyTimer.formatClockHMS(grandWeeklyTotal)}
                                >
                                  {StudyTimer.formatShortDuration(grandWeeklyTotal)}
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {study.boardError && hasBoardForGroup ? (
                        <p className="study-inline-err">{study.boardError}</p>
                      ) : null}

                      {study.boardError && !hasBoardForGroup ? (
                        <div className="study-board-msg">
                          <p>{study.boardError}</p>
                          <button type="button" className="btn btn-sm" onClick={onRefreshBoard}>
                            Retry
                          </button>
                        </div>
                      ) : !hasBoardForGroup && study.boardLoading ? (
                        <div className="study-board-msg">
                          <p>Loading leaderboard…</p>
                        </div>
                      ) : !sortedMembers.length ? (
                        <div className="study-board-msg">
                          <p>No activity recorded yet today.</p>
                        </div>
                      ) : (
                        <ul id="study-board-list" className="study-board">
                          {sortedMembers.map((m) => {
                            const isYou = m.user_id === study.profile.userId;
                            const statusText =
                              m.effectiveStatus === 'studying'
                                ? `Studying${m.subject ? ` · ${m.subject}` : ''}`
                                : m.effectiveStatus === 'break'
                                  ? `On break${m.subject ? ` · ${m.subject}` : ''}`
                                  : 'Idle';
                            const pct =
                              m.liveSeconds > 0
                                ? Math.max(4, Math.round((m.liveSeconds / maxBoardSeconds) * 100))
                                : 0;
                            return (
                              <li
                                key={m.user_id}
                                className={`study-member ${m.effectiveStatus}${isYou ? ' is-you' : ''}`}
                              >
                                <div className={`study-avatar ${m.effectiveStatus}`} aria-hidden="true">
                                  {memberInitials(m.display_name)}
                                </div>
                                <div className="study-member-info">
                                  <div className="study-member-top">
                                    <span className="study-member-name">
                                      {m.display_name}
                                      {isYou ? <span className="study-you-tag">You</span> : null}
                                    </span>
                                    <span className="study-member-clock num">
                                      {StudyTimer.formatClockHMS(m.liveSeconds)}
                                    </span>
                                  </div>
                                  <div className="study-member-sub">{statusText}</div>
                                  <div className="study-member-meter">
                                    <i style={{ width: `${pct}%` }} />
                                  </div>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Modals */}
      <DisplayNameModal
        open={nameModalOpen}
        currentName={study.profile.displayName || 'Andrew Tate'}
        onClose={() => setNameModalOpen(false)}
        onSave={onUpdateDisplayName}
      />

      <CreateGroupModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreate={onCreateGroup}
      />

      <JoinGroupModal
        open={joinModalOpen}
        onClose={() => setJoinModalOpen(false)}
        onJoin={onJoinGroup}
      />

      <EditSessionModal
        session={editingSession}
        goals={goals}
        onClose={() => setEditingSession(null)}
        onSave={(sessionId, patch) => {
          const res = onEditSession(sessionId, patch);
          if (res.ok) setEditingSession(null);
          return res;
        }}
      />

      <ConfirmDialog
        open={!!leaveTarget}
        title={leaveTarget ? `Leave "${leaveTarget.name}"?` : ''}
        message="Your study timer stays on this device. You can rejoin later with the invite code."
        confirmLabel="Leave group"
        danger
        onCancel={() => setLeaveTarget(null)}
        onConfirm={() => {
          if (leaveTarget) onLeaveGroup(leaveTarget.id, leaveTarget.name);
          setLeaveTarget(null);
        }}
      />

      <ConfirmDialog
        open={!!deleteSessionTarget}
        title="Delete this session?"
        message={
          deleteSessionTarget
            ? `${StudyTimer.formatShortDuration(deleteSessionTarget.seconds)}${deleteSessionTarget.subject ? ` · ${deleteSessionTarget.subject}` : ''} will be removed from today's total.`
            : ''
        }
        confirmLabel="Delete session"
        danger
        onCancel={() => setDeleteSessionTarget(null)}
        onConfirm={() => {
          if (deleteSessionTarget) onDeleteSession(deleteSessionTarget.id);
          setDeleteSessionTarget(null);
        }}
      />
    </section>
  );
}

function DisplayNameModal({
  open,
  currentName,
  onClose,
  onSave,
}: {
  open: boolean;
  currentName: string;
  onClose: () => void;
  onSave: (displayName: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [name, setName] = useState(currentName);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(currentName);
    setError('');
    setBusy(false);
    requestAnimationFrame(() => inputRef.current?.select());
  }, [open, currentName]);

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const res = StudyTimer.validateDisplayName(name);
    if (!res.ok) {
      setError(res.error);
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const out = await onSave(res.value);
      if (out?.ok) {
        onClose();
      } else {
        setError(out?.error || 'Could not save display name.');
        inputRef.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={inputRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">Edit display name</h2>
        <div className="field">
          <label htmlFor="f-study-name">Display name</label>
          <input
            ref={inputRef}
            id="f-study-name"
            name="displayName"
            type="text"
            maxLength={StudyTimer.DISPLAY_NAME_MAX}
            autoComplete="off"
            value={name}
            className={error ? 'invalid' : undefined}
            aria-invalid={error ? 'true' : 'false'}
            onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
          />
          <p className="field-error">{error}</p>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CreateGroupModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setError('');
    setBusy(false);
  }, [open]);

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const res = StudyTimer.validateGroupName(name);
    if (!res.ok) {
      setError(res.error);
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const out = await onCreate(res.value);
      if (out?.ok) {
        onClose();
      } else {
        setError(out?.error || 'Could not create group.');
        inputRef.current?.focus();
      }
    } catch (err) {
      setError((err as Error).message || 'Could not create group.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={inputRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">Create study group</h2>
        <p className="modal-sub">You&apos;ll get a short invite code to share with friends.</p>
        <div className="field">
          <label htmlFor="f-group-name">Group name</label>
          <input
            ref={inputRef}
            id="f-group-name"
            name="name"
            type="text"
            maxLength={StudyTimer.GROUP_NAME_MAX}
            autoComplete="off"
            placeholder="e.g. Library Grind, Finals Week"
            value={name}
            className={error ? 'invalid' : undefined}
            aria-invalid={error ? 'true' : 'false'}
            onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
          />
          <p className="field-error">{error}</p>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create group'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function JoinGroupModal({
  open,
  onClose,
  onJoin,
}: {
  open: boolean;
  onClose: () => void;
  onJoin: (inviteCode: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setCode('');
    setError('');
    setBusy(false);
  }, [open]);

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const normalized = StudyTimer.normalizeInviteCode(code);
    const res = StudyTimer.validateInviteCode(normalized);
    if (!res.ok) {
      setError(res.error);
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const out = await onJoin(res.value);
      if (out?.ok) {
        onClose();
      } else {
        setError(out?.error || 'Could not join group.');
        inputRef.current?.focus();
      }
    } catch (err) {
      setError((err as Error).message || 'Could not join group.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={inputRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">Join study group</h2>
        <p className="modal-sub">Enter the invite code shared by a friend.</p>
        <div className="field">
          <label htmlFor="f-invite-code">Invite code</label>
          <input
            ref={inputRef}
            id="f-invite-code"
            name="code"
            type="text"
            maxLength={14}
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g. K7M-4NP"
            value={code}
            className={error ? 'invalid' : undefined}
            aria-invalid={error ? 'true' : 'false'}
            onChange={(e) => {
              setCode(e.target.value);
              setError('');
            }}
          />
          <p className="field-error">{error}</p>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Joining…' : 'Join group'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// Edits a completed timer session's subject, start/end times, and duration.
function EditSessionModal({
  session,
  goals,
  onClose,
  onSave,
}: {
  session: StudySession | null;
  goals: Goal[];
  onClose: () => void;
  onSave: (
    sessionId: string,
    patch: TimerSessionPatch
  ) => { ok: true } | { ok: false; error: string };
}) {
  const [subject, setSubject] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [hoursStr, setHoursStr] = useState('0');
  const [minutesStr, setMinutesStr] = useState('0');
  const [editMode, setEditMode] = useState<'duration' | 'times'>('duration');
  const [error, setError] = useState('');
  const subjectRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!session) return;
    setSubject(session.subject || '');
    setStartTime(toTimeInputValue(session.startedAt));
    setEndTime(toTimeInputValue(session.endedAt));
    const totalMins = Math.floor(session.seconds / 60);
    setHoursStr(String(Math.floor(totalMins / 60)));
    setMinutesStr(String(totalMins % 60));
    setEditMode('duration');
    setError('');
  }, [session]);

  const syncDurationFromTimes = (nextStart: string, nextEnd: string) => {
    if (!session) return;
    const sMs = parseTimeInputOnDay(session.startedAt, nextStart);
    let eMs = parseTimeInputOnDay(session.startedAt, nextEnd);
    if (sMs === null || eMs === null) return;
    if (eMs === sMs) {
      setHoursStr('0');
      setMinutesStr('0');
      return;
    }
    if (eMs < sMs) eMs += 24 * 3600 * 1000;
    const diffSecs = Math.round((eMs - sMs) / 1000);
    if (diffSecs > 0 && diffSecs <= StudyTimer.MAX_DAY_SECONDS) {
      const mins = Math.floor(diffSecs / 60);
      setHoursStr(String(Math.floor(mins / 60)));
      setMinutesStr(String(mins % 60));
    }
  };

  const syncEndFromDuration = (nextHours: string, nextMins: string, baseStart = startTime) => {
    if (!session) return;
    const sMs = parseTimeInputOnDay(session.startedAt, baseStart);
    if (sMs === null) return;
    const h = Number(nextHours);
    const m = Number(nextMins);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || m < 0) return;
    const totalSecs = Math.round(h * 3600 + m * 60);
    if (totalSecs > 0 && totalSecs <= StudyTimer.MAX_DAY_SECONDS) {
      setEndTime(toTimeInputValue(sMs + totalSecs * 1000));
    }
  };

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!session) return;

    const sMs = parseTimeInputOnDay(session.startedAt, startTime);
    if (sMs === null) {
      setError('Enter a valid start time.');
      return;
    }

    let patch: TimerSessionPatch;
    if (editMode === 'times') {
      let eMs = parseTimeInputOnDay(session.startedAt, endTime);
      if (eMs === null) {
        setError('Enter a valid end time.');
        return;
      }
      if (eMs === sMs) {
        setError('End time must be after start time.');
        return;
      }
      if (eMs < sMs) eMs += 24 * 3600 * 1000;
      const diffSecs = Math.round((eMs - sMs) / 1000);
      if (diffSecs <= 0 || diffSecs > StudyTimer.MAX_DAY_SECONDS) {
        setError('Session duration must be between 1 minute and 24 hours.');
        return;
      }
      patch = { subject, startedAt: sMs, endedAt: eMs };
    } else {
      const h = hoursStr.trim() === '' ? 0 : Number(hoursStr);
      const m = minutesStr.trim() === '' ? 0 : Number(minutesStr);
      if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || m < 0) {
        setError('Enter a valid duration.');
        return;
      }
      const origMins = Math.floor(session.seconds / 60);
      const enteredMins = Math.round(h * 60 + m);
      const totalSeconds =
        enteredMins === origMins && session.seconds % 60 !== 0
          ? session.seconds
          : Math.round(h * 3600 + m * 60);
      if (totalSeconds <= 0 || totalSeconds > StudyTimer.MAX_DAY_SECONDS) {
        setError('Duration must be greater than 0 and within 24 hours.');
        return;
      }
      patch = { subject, startedAt: sMs, seconds: totalSeconds };
    }

    const res = onSave(session.id, patch);
    if (!res.ok) setError(res.error);
  };

  return (
    <Modal open={!!session} onClose={onClose} initialFocusRef={subjectRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">Edit study session</h2>

        <div className="field">
          <label htmlFor="f-sess-subject">
            Subject <span className="optional">Optional</span>
          </label>
          <input
            ref={subjectRef}
            id="f-sess-subject"
            name="subject"
            type="text"
            maxLength={StudyTimer.SUBJECT_MAX}
            list="edit-session-subjects"
            autoComplete="off"
            placeholder="What did you study?"
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setError('');
            }}
          />
          <datalist id="edit-session-subjects">
            {goals
              .filter((g) => !g.archived)
              .map((g) => (
                <option key={g.id} value={g.name} />
              ))}
          </datalist>
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="f-sess-start">Start time</label>
            <input
              id="f-sess-start"
              name="startTime"
              type="time"
              value={startTime}
              onChange={(e) => {
                const val = e.target.value;
                setStartTime(val);
                setEditMode('times');
                setError('');
                syncDurationFromTimes(val, endTime);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="f-sess-end">End time</label>
            <input
              id="f-sess-end"
              name="endTime"
              type="time"
              value={endTime}
              onChange={(e) => {
                const val = e.target.value;
                setEndTime(val);
                setEditMode('times');
                setError('');
                syncDurationFromTimes(startTime, val);
              }}
            />
          </div>
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="f-sess-hours">Hours</label>
            <input
              id="f-sess-hours"
              name="hours"
              type="number"
              inputMode="numeric"
              min={0}
              max={24}
              step={1}
              value={hoursStr}
              onChange={(e) => {
                const val = e.target.value;
                setHoursStr(val);
                setEditMode('duration');
                setError('');
                syncEndFromDuration(val, minutesStr);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="f-sess-minutes">Minutes</label>
            <input
              id="f-sess-minutes"
              name="minutes"
              type="number"
              inputMode="numeric"
              min={0}
              max={59}
              step={1}
              value={minutesStr}
              onChange={(e) => {
                const val = e.target.value;
                setMinutesStr(val);
                setEditMode('duration');
                setError('');
                syncEndFromDuration(hoursStr, val);
              }}
            />
          </div>
        </div>

        <p className="field-error">{error}</p>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save changes
          </button>
        </div>
      </form>
    </Modal>
  );
}
