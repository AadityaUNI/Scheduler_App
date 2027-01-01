import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import * as Logic from '../../shared/logic';
import type {
  Catalog,
  Entry,
  Goal,
  LevelId,
  Problem,
  StudyData,
  Subgoal,
  TrackId,
} from '../../shared/types';
import {
  plural,
  type EntryModalRequest,
  type GoalsLogSubTab,
} from '../hooks/useStudyTracker';
import { ConfirmDialog, Modal } from './Modal';
import { SolveModal } from './PracticeView';

const ENTRY_LIMIT = 10;

export interface GoalsLogViewProps {
  subTab: GoalsLogSubTab;
  onSubTabChange: (tab: GoalsLogSubTab) => void;
  data: StudyData;
  catalog: Catalog | null;
  today: string;
  onAddGoal: (name: string) => boolean;
  onRenameGoal: (goalId: string, name: string) => void;
  onToggleArchiveGoal: (goalId: string) => void;
  onDeleteGoal: (goalId: string) => void;
  onAddSubgoal: (goalId: string, name: string) => void;
  onRenameSubgoal: (goalId: string, subId: string, name: string) => void;
  onDeleteSubgoal: (goalId: string, subId: string, subName: string) => void;
  onSetTrackLink: (goalId: string, trackId: TrackId, on: boolean) => void;
  onOpenEntryModal: (req: EntryModalRequest) => void;
  onDeleteEntry: (entryId: string) => void;
  onSaveProblem: (
    trackId: TrackId,
    values: { name: string; levelId: LevelId; minutes: number; date: string; url: string },
    editingProblem?: Problem | null
  ) => void;
  onDeleteProblem: (problemId: string) => void;
  onOpenTrack: (trackId: TrackId) => void;
}

export function GoalsLogView({
  subTab,
  onSubTabChange,
  data,
  catalog,
  today,
  onAddGoal,
  onRenameGoal,
  onToggleArchiveGoal,
  onDeleteGoal,
  onAddSubgoal,
  onRenameSubgoal,
  onDeleteSubgoal,
  onSetTrackLink,
  onOpenEntryModal,
  onDeleteEntry,
  onSaveProblem,
  onDeleteProblem,
  onOpenTrack,
}: GoalsLogViewProps) {
  // Goals state
  const [newGoalName, setNewGoalName] = useState('');
  const [newGoalError, setNewGoalError] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [expandedGoals, setExpandedGoals] = useState<Set<string>>(() => new Set());

  const [renameTarget, setRenameTarget] = useState<Goal | null>(null);
  const [deleteGoalTarget, setDeleteGoalTarget] = useState<Goal | null>(null);
  const [subgoalTarget, setSubgoalTarget] = useState<{ goal: Goal; sub: Subgoal | null } | null>(
    null
  );
  const [deleteSubTarget, setDeleteSubTarget] = useState<{ goal: Goal; sub: Subgoal } | null>(null);
  const [deleteEntryTarget, setDeleteEntryTarget] = useState<Entry | null>(null);

  // Logged calendar state
  const todayDate = useMemo(() => Logic.parseISODate(today), [today]);
  const [calYear, setCalYear] = useState(() => todayDate.getFullYear());
  const [calMonth, setCalMonth] = useState(() => todayDate.getMonth());
  const [calGoal, setCalGoal] = useState('');
  const [calPart, setCalPart] = useState('');
  const [calSelected, setCalSelected] = useState(today);
  const [editingSolve, setEditingSolve] = useState<Problem | null>(null);
  const [deleteSolveTarget, setDeleteSolveTarget] = useState<Problem | null>(null);

  const newGoalInputRef = useRef<HTMLInputElement>(null);
  const calGridRef = useRef<HTMLDivElement>(null);

  // ---------- Goals Derived Data ----------

  const archivedCount = useMemo(
    () => data.goals.filter((g) => g.archived).length,
    [data.goals]
  );

  const visibleGoals = useMemo(
    () =>
      data.goals
        .filter((g) => showArchived || !g.archived)
        .sort((a, b) => Number(a.archived) - Number(b.archived)),
    [data.goals, showArchived]
  );

  const handleNewGoalSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const res = Logic.validateGoalName(newGoalName);
    if (!res.ok) {
      setNewGoalError(res.error);
      newGoalInputRef.current?.focus();
      return;
    }
    if (onAddGoal(res.value)) {
      setNewGoalName('');
      setNewGoalError('');
    }
  };

  const toggleExpandGoal = (gid: string) => {
    setExpandedGoals((prev) => {
      const next = new Set(prev);
      if (next.has(gid)) next.delete(gid);
      else next.add(gid);
      return next;
    });
  };

  // ---------- Logged Calendar Derived Data ----------

  const activeCalGoal = calGoal && data.goals.some((g) => g.id === calGoal) ? calGoal : '';
  const selectedGoalObj = data.goals.find((g) => g.id === activeCalGoal) || null;

  const calParts = useMemo(() => {
    if (!selectedGoalObj) return [];
    const parts = selectedGoalObj.subgoals.map((s) => ({
      value: `sub:${s.id}`,
      label: s.name,
    }));
    for (const trackId of selectedGoalObj.linkedTracks) {
      const track = Logic.getTrack(trackId);
      if (track) parts.push({ value: `track:${trackId}`, label: `${track.name} solves` });
    }
    if (parts.length) parts.push({ value: 'direct', label: 'Logged to the goal directly' });
    return parts;
  }, [selectedGoalObj]);

  const activeCalPart = calParts.some((p) => p.value === calPart) ? calPart : '';

  const timeItems = useMemo(
    () => Logic.timeItems(data, activeCalGoal || null, activeCalPart || null),
    [data, activeCalGoal, activeCalPart]
  );
  const dailyTotals = useMemo(() => Logic.dailyTotals(timeItems), [timeItems]);
  const summary = useMemo(
    () => Logic.monthSummary(timeItems, calYear, calMonth),
    [timeItems, calYear, calMonth]
  );
  const streak = useMemo(() => Logic.calcStreak(timeItems, today), [timeItems, today]);
  const monthName = Logic.formatMonthYear(calYear, calMonth).split(' ')[0];
  const monthGrid = useMemo(() => Logic.monthGrid(calYear, calMonth).flat(), [calYear, calMonth]);
  const tabDate = monthGrid.some((c) => c.date === calSelected)
    ? calSelected
    : `${calYear}-${Logic.pad2(calMonth + 1)}-01`;

  const dayItems = useMemo(
    () => Logic.sortEntries(timeItems.filter((it) => it.date === calSelected)),
    [timeItems, calSelected]
  );
  const dayTotalHours = useMemo(() => Logic.sumHours(dayItems), [dayItems]);

  const selectCalDay = (date: string, { focus = false } = {}) => {
    const d = Logic.parseISODate(date);
    setCalSelected(date);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
    if (focus) {
      requestAnimationFrame(() => {
        calGridRef.current
          ?.querySelector<HTMLButtonElement>(`button[data-date="${date}"]`)
          ?.focus();
      });
    }
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(calYear, calMonth + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  };

  return (
    <section
      id="view-goals-log"
      className="view"
      role="tabpanel"
      aria-labelledby="tab-goals-log"
    >
      <div className="sub-tabs-bar">
        <div className="sub-seg" role="tablist" aria-label="Goals and Logged sections">
          <button
            type="button"
            role="tab"
            id="subtab-goals"
            aria-selected={subTab === 'goals'}
            onClick={() => onSubTabChange('goals')}
          >
            Goals
          </button>
          <button
            type="button"
            role="tab"
            id="subtab-logged"
            aria-selected={subTab === 'logged'}
            onClick={() => onSubTabChange('logged')}
          >
            Logged
          </button>
        </div>
      </div>

      {subTab === 'goals' ? (
        <div className="container">
          <form
            id="new-goal-form"
            className="new-goal"
            autoComplete="off"
            noValidate
            onSubmit={handleNewGoalSubmit}
          >
            <label htmlFor="new-goal-input" className="sr-only">
              New goal
            </label>
            <input
              ref={newGoalInputRef}
              id="new-goal-input"
              type="text"
              maxLength={120}
              placeholder="New goal, e.g. Get an HFT internship"
              value={newGoalName}
              className={newGoalError ? 'invalid' : undefined}
              onChange={(e) => {
                setNewGoalName(e.target.value);
                if (newGoalError) setNewGoalError('');
              }}
            />
            <button type="submit" className="btn btn-primary">
              Add goal
            </button>
          </form>
          <p id="new-goal-error" className="field-error" role="alert">
            {newGoalError}
          </p>

          <div className="goals-toolbar" id="goals-toolbar">
            {archivedCount > 0 ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowArchived((v) => !v)}
              >
                {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
              </button>
            ) : null}
          </div>

          <div id="goal-list" className="goal-list">
            {!data.goals.length ? (
              <div className="empty-state">
                <h2>No goals yet</h2>
                <p>Add a goal above, then log the hours you put towards it.</p>
              </div>
            ) : !visibleGoals.length ? (
              <div className="empty-state">
                <h2>All your goals are archived</h2>
                <p>Add a new goal above, or show archived goals.</p>
              </div>
            ) : (
              visibleGoals.map((g) => (
                <GoalCard
                  key={g.id}
                  goal={g}
                  data={data}
                  expanded={expandedGoals.has(g.id)}
                  onToggleMore={() => toggleExpandGoal(g.id)}
                  onLog={() => onOpenEntryModal({ goalId: g.id })}
                  onRename={() => setRenameTarget(g)}
                  onToggleArchive={() => onToggleArchiveGoal(g.id)}
                  onDelete={() => setDeleteGoalTarget(g)}
                  onLogSub={(subId) => onOpenEntryModal({ goalId: g.id, subgoalId: subId })}
                  onAddSub={() => setSubgoalTarget({ goal: g, sub: null })}
                  onRenameSub={(sub) => setSubgoalTarget({ goal: g, sub })}
                  onDeleteSub={(sub) => setDeleteSubTarget({ goal: g, sub })}
                  onSetTrackLink={(trackId, on) => onSetTrackLink(g.id, trackId, on)}
                  onOpenTrack={onOpenTrack}
                  onEditEntry={(entry) => onOpenEntryModal({ entry })}
                  onDeleteEntry={(entry) => setDeleteEntryTarget(entry)}
                />
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="container container-wide">
          <div className="cal-toolbar">
            <h2 className="cal-month">{Logic.formatMonthYear(calYear, calMonth)}</h2>
            <button
              type="button"
              className="icon-btn"
              title="Previous month"
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Next month"
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => selectCalDay(today)}
            >
              Today
            </button>
            <div className="spacer" />
            <label htmlFor="cal-goal" className="sr-only">
              Show goal
            </label>
            <select
              id="cal-goal"
              value={activeCalGoal}
              onChange={(e) => {
                setCalGoal(e.target.value);
                setCalPart('');
              }}
            >
              <option value="">All goals</option>
              {data.goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {g.archived ? ' (archived)' : ''}
                </option>
              ))}
            </select>
            {calParts.length > 0 ? (
              <>
                <label htmlFor="cal-part" className="sr-only">
                  Show sub-goal
                </label>
                <select
                  id="cal-part"
                  value={activeCalPart}
                  onChange={(e) => setCalPart(e.target.value)}
                >
                  <option value="">Whole goal</option>
                  {calParts.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
          </div>

          <div className="stats">
            <div className="stat">
              <div className="stat-value">
                {Logic.formatHours(summary.hours)}
                <small>h</small>
              </div>
              <div className="stat-label">Logged in {monthName}</div>
            </div>
            <div className="stat">
              <div className="stat-value">
                {summary.daysWorked}
                <small>{summary.daysWorked === 1 ? 'day' : 'days'}</small>
              </div>
              <div className="stat-label">Worked this month</div>
            </div>
            <div className="stat">
              <div className="stat-value">
                {streak}
                <small>{streak === 1 ? 'day' : 'days'}</small>
              </div>
              <div className="stat-label">Current streak</div>
            </div>
          </div>

          <div className="cal-layout">
            <div>
              <div
                ref={calGridRef}
                className="cal-grid"
                role="group"
                aria-label={Logic.formatMonthYear(calYear, calMonth)}
              >
                {Logic.WEEKDAYS_MON.map((d) => (
                  <div key={d} className="cal-dow" aria-hidden="true">
                    {d}
                  </div>
                ))}
                {monthGrid.map((c) => {
                  const h = dailyTotals[c.date] || 0;
                  const cls = ['cal-day', `l${Logic.heatLevel(h)}`];
                  if (!c.inMonth) cls.push('out');
                  if (c.date === today) cls.push('today');
                  if (c.date === calSelected) cls.push('selected');
                  const label = `${Logic.formatDateLong(c.date)}, ${h ? `${Logic.formatHours(h)} hours` : 'nothing logged'}`;
                  return (
                    <button
                      key={c.date}
                      type="button"
                      className={cls.join(' ')}
                      data-date={c.date}
                      aria-label={label}
                      aria-pressed={c.date === calSelected}
                      tabIndex={c.date === tabDate ? 0 : -1}
                      onClick={() => selectCalDay(c.date)}
                      onKeyDown={(ev) => {
                        const stepMap: Record<string, number> = {
                          ArrowLeft: -1,
                          ArrowRight: 1,
                          ArrowUp: -7,
                          ArrowDown: 7,
                        };
                        const step = stepMap[ev.key];
                        if (!step) return;
                        ev.preventDefault();
                        selectCalDay(Logic.addDays(c.date, step), { focus: true });
                      }}
                    >
                      <span className="cal-num">{c.day}</span>
                      {h ? <span className="cal-hours">{Logic.formatHours(h)}</span> : null}
                    </button>
                  );
                })}
              </div>
              <div className="legend" aria-hidden="true">
                <span>Less</span>
                <i className="l0" />
                <i className="l1" />
                <i className="l2" />
                <i className="l3" />
                <i className="l4" />
                <span>More</span>
              </div>
            </div>

            <aside
              className="day-panel"
              aria-label={`Entries for ${Logic.formatDateLong(calSelected)}`}
            >
              <div className="day-panel-head">
                <h3>{Logic.formatDateLong(calSelected)}</h3>
                <p>
                  {dayItems.length
                    ? `${Logic.formatHours(dayTotalHours)} h over ${plural(dayItems.length, 'session')}`
                    : 'Nothing logged'}
                </p>
              </div>
              {dayItems.length ? (
                <ul className="entries">
                  {dayItems.map((it) => {
                    if (it.kind === 'solve') {
                      const p = it.problem;
                      const track = Logic.getTrack(p.trackId);
                      const level = Logic.getLevel(p.trackId, p.levelId);
                      return (
                        <li key={p.id} className="entry">
                          <div className="entry-hours num">{Logic.formatMinutes(p.minutes)}</div>
                          <div className="entry-desc">
                            <span className="entry-goal">
                              {track?.name}, {level?.name}
                            </span>
                            {p.url ? (
                              <button
                                type="button"
                                className="link-btn"
                                title="Open in browser"
                                onClick={() => void window.api?.openLink?.(p.url)}
                              >
                                {p.name}
                                <ExternalLink size={12} aria-hidden="true" />
                              </button>
                            ) : (
                              p.name
                            )}
                          </div>
                          <div className="entry-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              title="Edit solve"
                              aria-label="Edit solve"
                              onClick={() => setEditingSolve(p)}
                            >
                              <Pencil size={16} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              title="Delete solve"
                              aria-label="Delete solve"
                              onClick={() => setDeleteSolveTarget(p)}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      );
                    }
                    const entryObj = data.entries.find((e) => e.id === it.id);
                    if (!entryObj) return null;
                    return (
                      <EntryRow
                        key={entryObj.id}
                        entry={entryObj}
                        goals={data.goals}
                        showDate={false}
                        showGoal
                        onEdit={() => onOpenEntryModal({ entry: entryObj })}
                        onDelete={() => setDeleteEntryTarget(entryObj)}
                      />
                    );
                  })}
                </ul>
              ) : (
                <p className="empty-note">No hours logged on this day.</p>
              )}
              <div className="day-panel-foot">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const subgoalId = activeCalPart.startsWith('sub:')
                      ? activeCalPart.slice(4)
                      : null;
                    onOpenEntryModal({
                      goalId: activeCalGoal || null,
                      date: calSelected,
                      subgoalId,
                    });
                  }}
                >
                  Log hours on this day
                </button>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* Modals */}
      <RenameGoalModal
        goal={renameTarget}
        onClose={() => setRenameTarget(null)}
        onSave={(name) => {
          if (renameTarget) onRenameGoal(renameTarget.id, name);
          setRenameTarget(null);
        }}
      />

      <SubgoalModal
        target={subgoalTarget}
        onClose={() => setSubgoalTarget(null)}
        onSave={(name) => {
          if (!subgoalTarget) return;
          if (subgoalTarget.sub) {
            onRenameSubgoal(subgoalTarget.goal.id, subgoalTarget.sub.id, name);
          } else {
            onAddSubgoal(subgoalTarget.goal.id, name);
          }
          setSubgoalTarget(null);
        }}
      />

      <ConfirmDialog
        open={!!deleteGoalTarget}
        title={deleteGoalTarget ? `Delete "${deleteGoalTarget.name}"?` : ''}
        message={(() => {
          if (!deleteGoalTarget) return '';
          const own = data.entries.filter((e) => e.goalId === deleteGoalTarget.id);
          return own.length ? (
            <>
              This also deletes its{' '}
              <strong>
                {own.length} logged {own.length === 1 ? 'entry' : 'entries'}
              </strong>{' '}
              ({Logic.formatHours(Logic.sumHours(own))} h). This can&apos;t be undone.
            </>
          ) : (
            "It has no logged entries. This can't be undone."
          );
        })()}
        confirmLabel="Delete goal"
        danger
        onCancel={() => setDeleteGoalTarget(null)}
        onConfirm={() => {
          if (deleteGoalTarget) onDeleteGoal(deleteGoalTarget.id);
          setDeleteGoalTarget(null);
        }}
      />

      <ConfirmDialog
        open={!!deleteSubTarget}
        title={deleteSubTarget ? `Delete "${deleteSubTarget.sub.name}"?` : ''}
        message={(() => {
          if (!deleteSubTarget) return '';
          const own = data.entries.filter(
            (e) => e.goalId === deleteSubTarget.goal.id && e.subgoalId === deleteSubTarget.sub.id
          );
          return own.length ? (
            <>
              Its {own.length} {own.length === 1 ? 'entry' : 'entries'} (
              {Logic.formatHours(Logic.sumHours(own))} h) stay on{' '}
              <strong>{deleteSubTarget.goal.name}</strong>, logged to the goal directly. Entries
              without a description get &quot;{deleteSubTarget.sub.name}&quot; as their description.
            </>
          ) : (
            'It has no logged hours.'
          );
        })()}
        confirmLabel="Delete sub-goal"
        danger
        onCancel={() => setDeleteSubTarget(null)}
        onConfirm={() => {
          if (deleteSubTarget) {
            onDeleteSubgoal(
              deleteSubTarget.goal.id,
              deleteSubTarget.sub.id,
              deleteSubTarget.sub.name
            );
          }
          setDeleteSubTarget(null);
        }}
      />

      <ConfirmDialog
        open={!!deleteEntryTarget}
        title="Delete this entry?"
        message={
          deleteEntryTarget
            ? `${Logic.formatDateLong(deleteEntryTarget.date)}, ${Logic.formatHours(deleteEntryTarget.hours)} h: “${deleteEntryTarget.description}”`
            : ''
        }
        confirmLabel="Delete entry"
        danger
        onCancel={() => setDeleteEntryTarget(null)}
        onConfirm={() => {
          if (deleteEntryTarget) onDeleteEntry(deleteEntryTarget.id);
          setDeleteEntryTarget(null);
        }}
      />

      {editingSolve ? (
        <SolveModal
          open
          trackId={editingSolve.trackId}
          problem={editingSolve}
          problems={data.problems}
          limits={data.limits}
          catalogList={catalog ? catalog[editingSolve.trackId] || [] : []}
          today={today}
          onClose={() => setEditingSolve(null)}
          onSubmit={(values) => {
            onSaveProblem(editingSolve.trackId, values, editingSolve);
            setEditingSolve(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={!!deleteSolveTarget}
        title="Delete this solve?"
        message={
          deleteSolveTarget
            ? `${deleteSolveTarget.name}, ${Logic.formatMinutes(deleteSolveTarget.minutes)} on ${Logic.formatDateLong(deleteSolveTarget.date)}.`
            : ''
        }
        confirmLabel="Delete solve"
        danger
        onCancel={() => setDeleteSolveTarget(null)}
        onConfirm={() => {
          if (deleteSolveTarget) onDeleteProblem(deleteSolveTarget.id);
          setDeleteSolveTarget(null);
        }}
      />
    </section>
  );
}

function HoursValue({ hours }: { hours: number }) {
  return (
    <>
      {Logic.formatHours(hours)}
      <small>h</small>
    </>
  );
}

function EntryRow({
  entry: e,
  goals,
  showDate = true,
  showGoal = false,
  onEdit,
  onDelete,
}: {
  entry: Entry;
  goals: Goal[];
  showDate?: boolean;
  showGoal?: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const goal = goals.find((g) => g.id === e.goalId) || null;
  const sub = e.subgoalId && goal ? goal.subgoals.find((s) => s.id === e.subgoalId) || null : null;

  return (
    <li className="entry">
      {showDate ? <div className="entry-date num">{Logic.formatDateLong(e.date)}</div> : null}
      <div className="entry-hours num">
        <HoursValue hours={e.hours} />
      </div>
      <div className="entry-desc">
        {showGoal && goal ? <span className="entry-goal">{goal.name}</span> : null}
        {sub ? <span className="entry-sub">{sub.name}</span> : null}
        {e.description}
      </div>
      <div className="entry-actions">
        <button
          type="button"
          className="icon-btn"
          title="Edit entry"
          aria-label="Edit entry"
          onClick={onEdit}
        >
          <Pencil size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-btn danger"
          title="Delete entry"
          aria-label="Delete entry"
          onClick={onDelete}
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

function GoalCard({
  goal: g,
  data,
  expanded,
  onToggleMore,
  onLog,
  onRename,
  onToggleArchive,
  onDelete,
  onLogSub,
  onAddSub,
  onRenameSub,
  onDeleteSub,
  onSetTrackLink,
  onOpenTrack,
  onEditEntry,
  onDeleteEntry,
}: {
  goal: Goal;
  data: StudyData;
  expanded: boolean;
  onToggleMore: () => void;
  onLog: () => void;
  onRename: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
  onLogSub: (subId: string) => void;
  onAddSub: () => void;
  onRenameSub: (sub: Subgoal) => void;
  onDeleteSub: (sub: Subgoal) => void;
  onSetTrackLink: (trackId: TrackId, on: boolean) => void;
  onOpenTrack: (trackId: TrackId) => void;
  onEditEntry: (entry: Entry) => void;
  onDeleteEntry: (entry: Entry) => void;
}) {
  const summary = useMemo(() => Logic.goalSummary(data, g), [data, g]);
  const { subs, general } = useMemo(
    () => Logic.subgoalTotals(data.entries, g),
    [data.entries, g]
  );
  const entries = useMemo(() => Logic.entriesForGoal(data.entries, g.id), [data.entries, g.id]);
  const shown = expanded ? entries : entries.slice(0, ENTRY_LIMIT);

  const meta =
    summary.sessions && summary.lastDate
      ? `${plural(summary.sessions, 'session')}, last on ${Logic.formatDateLong(summary.lastDate)}`
      : 'Nothing logged yet';

  const hasParts = subs.length > 0 || summary.linked.length > 0;

  return (
    <article className={`goal${g.archived ? ' archived' : ''}`} aria-label={g.name}>
      <div className="goal-head">
        <div className="goal-title">
          <h2 className="goal-name">
            {g.name}
            {g.archived ? <span className="badge">Archived</span> : null}
          </h2>
          <div className="goal-meta">{meta}</div>
        </div>
        <div className="goal-total" aria-label={`${Logic.formatHours(summary.hours)} hours total`}>
          {Logic.formatHours(summary.hours)}
          <span className="unit">h</span>
        </div>
        <div className="goal-actions">
          <button type="button" className="btn btn-primary" onClick={onLog}>
            Log hours for today
          </button>
          <div className="goal-tools">
            <button
              type="button"
              className="icon-btn"
              title="Rename goal"
              aria-label="Rename goal"
              onClick={onRename}
            >
              <Pencil size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              title={g.archived ? 'Unarchive goal' : 'Archive goal'}
              aria-label={g.archived ? 'Unarchive goal' : 'Archive goal'}
              onClick={onToggleArchive}
            >
              {g.archived ? (
                <ArchiveRestore size={16} aria-hidden="true" />
              ) : (
                <Archive size={16} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="icon-btn danger"
              title="Delete goal"
              aria-label="Delete goal"
              onClick={onDelete}
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div className="parts">
        {hasParts ? (
          <ul className="part-list">
            {subs.map(({ subgoal: s, hours, sessions }) => (
              <li key={s.id} className="part">
                <span className="part-name">{s.name}</span>
                <span className="part-meta">
                  {sessions ? plural(sessions, 'session') : 'Nothing yet'}
                </span>
                <span className="part-hours num">
                  <HoursValue hours={hours} />
                </span>
                <span className="part-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Log hours to ${s.name}`}
                    onClick={() => onLogSub(s.id)}
                  >
                    Log
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Rename sub-goal"
                    aria-label={`Rename sub-goal ${s.name}`}
                    onClick={() => onRenameSub(s)}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    title="Delete sub-goal"
                    aria-label={`Delete sub-goal ${s.name}`}
                    onClick={() => onDeleteSub(s)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </span>
              </li>
            ))}

            {subs.length > 0 && general.sessions > 0 ? (
              <li className="part part-quiet">
                <span className="part-name">Logged to the goal directly</span>
                <span className="part-meta">{plural(general.sessions, 'session')}</span>
                <span className="part-hours num">
                  <HoursValue hours={general.hours} />
                </span>
                <span className="part-actions" />
              </li>
            ) : null}

            {summary.linked.map((l) => {
              const track = Logic.getTrack(l.trackId)!;
              return (
                <li key={l.trackId} className="part part-linked">
                  <span className="part-name">{track.name} solves</span>
                  <span className="part-meta">
                    {l.count ? plural(l.count, 'solve') : 'No solves yet'}
                  </span>
                  <span className="part-hours num">
                    <HoursValue hours={l.hours} />
                  </span>
                  <span className="part-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => onOpenTrack(l.trackId)}
                    >
                      Open {track.name}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}

        <div className="parts-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onAddSub}>
            <Plus size={14} aria-hidden="true" />
            Add sub-goal
          </button>
          <div className="switches">
            {Logic.TRACKS.map((t) => (
              <label key={t.id} className="switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={g.linkedTracks.includes(t.id)}
                  onChange={(e) => onSetTrackLink(t.id, e.target.checked)}
                />
                <span className="switch-ui" aria-hidden="true" />
                <span>Count {t.name} solves</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      {!entries.length ? (
        summary.linked.some((l) => l.count > 0) ? null : (
          <p className="empty-note">
            No hours logged yet. Click &apos;Log hours for today&apos; to start.
          </p>
        )
      ) : (
        <>
          <ul className="entries">
            {shown.map((e) => (
              <EntryRow
                key={e.id}
                entry={e}
                goals={data.goals}
                onEdit={() => onEditEntry(e)}
                onDelete={() => onDeleteEntry(e)}
              />
            ))}
          </ul>
          {entries.length > ENTRY_LIMIT ? (
            <div className="entries-more">
              <button type="button" className="btn btn-ghost btn-sm" onClick={onToggleMore}>
                {expanded ? 'Show latest 10' : `Show all ${entries.length} entries`}
              </button>
            </div>
          ) : null}
        </>
      )}
    </article>
  );
}

function RenameGoalModal({
  goal,
  onClose,
  onSave,
}: {
  goal: Goal | null;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!goal) return;
    setName(goal.name);
    setError('');
    requestAnimationFrame(() => inputRef.current?.select());
  }, [goal]);

  return (
    <Modal open={!!goal} onClose={onClose} initialFocusRef={inputRef}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          const res = Logic.validateGoalName(name);
          if (!res.ok) {
            setError(res.error);
            inputRef.current?.focus();
            return;
          }
          onSave(res.value);
        }}
      >
        <h2 id="modal-title">Rename goal</h2>
        <div className="field">
          <label htmlFor="f-name">Name</label>
          <input
            ref={inputRef}
            id="f-name"
            name="name"
            type="text"
            maxLength={120}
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
          <button type="submit" className="btn btn-primary">
            Rename
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SubgoalModal({
  target,
  onClose,
  onSave,
}: {
  target: { goal: Goal; sub: Subgoal | null } | null;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!target) return;
    setName(target.sub ? target.sub.name : '');
    setError('');
    if (target.sub) requestAnimationFrame(() => inputRef.current?.select());
  }, [target]);

  const editing = !!target?.sub;

  return (
    <Modal open={!!target} onClose={onClose} initialFocusRef={inputRef}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!target) return;
          const res = Logic.validateSubgoalName(name, target.goal, target.sub?.id);
          if (!res.ok) {
            setError(res.error);
            inputRef.current?.focus();
            return;
          }
          onSave(res.value);
        }}
      >
        <h2 id="modal-title">{editing ? 'Rename sub-goal' : 'Add a sub-goal'}</h2>
        {target ? <p className="modal-sub">{target.goal.name}</p> : null}
        <div className="field">
          <label htmlFor="f-sname">Name</label>
          <input
            ref={inputRef}
            id="f-sname"
            name="name"
            type="text"
            maxLength={120}
            autoComplete="off"
            value={name}
            placeholder="e.g. Mental maths"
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
          <button type="submit" className="btn btn-primary">
            {editing ? 'Rename' : 'Add sub-goal'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
