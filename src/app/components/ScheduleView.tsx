import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Coffee, Plus, Trash2 } from 'lucide-react';
import * as Logic from '../../shared/logic';
import type { Goal, PlannedItem, Schedule, ScheduleBreak, ScheduleWindow, StudyData } from '../../shared/types';
import { newId, plural, type ScheduleSubTab } from '../hooks/useStudyTracker';
import { ConfirmDialog, Modal } from './Modal';

const WEEKDAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
const GOAL_COLORS = 8;

function goalColorClass(goals: ReadonlyArray<Goal>, goalId: string): string {
  const i = goals.findIndex((g) => g.id === goalId);
  return `gc${Math.max(i, 0) % GOAL_COLORS}`;
}

export interface ScheduleViewProps {
  subTab: ScheduleSubTab;
  onSubTabChange: (tab: ScheduleSubTab) => void;
  data: StudyData;
  today: string;
  onCommitData: (updater: (prev: StudyData) => StudyData) => void;
  onToast: (message: string, kind?: 'error') => void;
}

export function ScheduleView({
  subTab,
  onSubTabChange,
  data,
  today,
  onCommitData,
  onToast,
}: ScheduleViewProps) {
  const [planDays, setPlanDays] = useState<Record<string, number[]>>({});
  const [windowDrafts, setWindowDrafts] = useState<Record<string, { start: string; end: string }>>({});
  const [timetableGoalFilter, setTimetableGoalFilter] = useState('');

  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [confirmDeletePlan, setConfirmDeletePlan] = useState<Schedule | null>(null);
  const [eventModal, setEventModal] = useState<{
    scheduleId?: string | null;
    windowId?: string | null;
    date: string;
  } | null>(null);

  const goalById = (id: string) => data.goals.find((g) => g.id === id);

  const visiblePlans = useMemo(
    () =>
      (data.schedules || []).filter((s) => {
        const g = data.goals.find((x) => x.id === s.goalId);
        return g && !g.archived;
      }),
    [data.schedules, data.goals]
  );

  // ---------- Create a Plan Mutations ----------

  const setPlanHours = (sid: string, raw: string) => {
    const s = data.schedules.find((x) => x.id === sid);
    if (!s) return;
    const res = Logic.validateWeeklyHours(raw, { optional: true });
    if (!res.ok) {
      onToast(res.error, 'error');
      return;
    }
    if (res.value === s.weeklyHours) return;
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((x) => (x.id === sid ? { ...x, weeklyHours: res.value } : x)),
    }));
  };

  const togglePlanDay = (sid: string, day: number) => {
    setPlanDays((prev) => {
      const cur = new Set(prev[sid] || []);
      if (cur.has(day)) cur.delete(day);
      else cur.add(day);
      return { ...prev, [sid]: [...cur].sort((a, b) => a - b) };
    });
  };

  const setDraftTime = (sid: string, kind: 'start' | 'end', value: string) => {
    setWindowDrafts((prev) => {
      const cur = prev[sid] || { start: '19:00', end: '21:00' };
      const next = Logic.adjustWindow(cur, kind, value) || cur;
      return { ...prev, [sid]: next };
    });
  };

  const addWindowsToSelected = (sid: string) => {
    const s = data.schedules.find((x) => x.id === sid);
    if (!s) return;
    const days = planDays[sid] || [];
    if (!days.length) {
      onToast('Select one or more days first.');
      return;
    }
    const draft = windowDrafts[sid] || { start: '19:00', end: '21:00' };
    const wr = Logic.validateWindow({ weekday: days[0], start: draft.start, end: draft.end });
    if (!wr.ok) {
      onToast(wr.errors.end || wr.errors.start || 'Pick a valid time window.');
      return;
    }
    const addedWindows: ScheduleWindow[] = [];
    let skipped = 0;
    const working = [...s.windows];
    for (const day of days) {
      const next: ScheduleWindow = {
        id: newId('w'),
        weekday: day,
        start: wr.value.start,
        end: wr.value.end,
        breaks: [],
        options: [],
      };
      if (Logic.windowConflicts(working, next)) {
        skipped++;
      } else {
        working.push(next);
        addedWindows.push(next);
      }
    }
    if (!addedWindows.length) {
      onToast('That window overlaps an existing one on the selected days.');
      return;
    }
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((x) => (x.id === sid ? { ...x, windows: working } : x)),
    }));
    onToast(
      skipped
        ? `Added on ${addedWindows.length} ${addedWindows.length === 1 ? 'day' : 'days'}; skipped ${skipped} overlap${skipped === 1 ? '' : 's'}`
        : `Added on ${addedWindows.length} ${addedWindows.length === 1 ? 'day' : 'days'}`
    );
  };

  const updateWindow = (sid: string, wid: string, kind: 'start' | 'end', value: string) => {
    const s = data.schedules.find((x) => x.id === sid);
    const w = s?.windows.find((x) => x.id === wid);
    if (!s || !w) return;
    const next = Logic.adjustWindow(w, kind, value);
    if (!next) return;
    if (Logic.windowConflicts(s.windows, { ...w, ...next }, w.id)) {
      onToast(`That overlaps another window on ${Logic.WEEKDAYS_MON[w.weekday]}.`, 'error');
      return;
    }
    const before = (w.breaks || []).length;
    const nextBreaks = Logic.moveBreaks(w, next, w.breaks);
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid
          ? {
              ...sched,
              windows: sched.windows.map((win) =>
                win.id === wid ? { ...win, start: next.start, end: next.end, breaks: nextBreaks } : win
              ),
            }
          : sched
      ),
    }));
    const dropped = before - nextBreaks.length;
    if (dropped > 0) onToast(`Removed ${plural(dropped, 'break')} that no longer fit`);
  };

  const shiftScheduleWindow = (sid: string, wid: string, delta: number) => {
    const s = data.schedules.find((x) => x.id === sid);
    const w = s?.windows.find((x) => x.id === wid);
    if (!s || !w) return;
    const moved = Logic.shiftWindow(w, delta);
    if (!moved) {
      onToast('That would move it past the start or end of the day.', 'error');
      return;
    }
    if (Logic.windowConflicts(s.windows, { ...w, ...moved }, w.id)) {
      onToast(`That overlaps another window on ${Logic.WEEKDAYS_MON[w.weekday]}.`, 'error');
      return;
    }
    const from = Logic.formatTimeRange(w.start, w.end);
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid
          ? {
              ...sched,
              windows: sched.windows.map((win) => (win.id === wid ? { ...win, ...moved } : win)),
            }
          : sched
      ),
    }));
    onToast(`Moved ${from} to ${Logic.formatTimeRange(moved.start, moved.end)}`);
  };

  const deleteWindow = (sid: string, wid: string) => {
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid ? { ...sched, windows: sched.windows.filter((w) => w.id !== wid) } : sched
      ),
    }));
  };

  const addBreak = (sid: string, wid: string) => {
    const s = data.schedules.find((x) => x.id === sid);
    const w = s?.windows.find((x) => x.id === wid);
    if (!w) return;
    const br = Logic.suggestBreak(w, 10) || Logic.suggestBreak(w, 5);
    if (!br) {
      onToast("There's no room for another break in this window.");
      return;
    }
    const validated = Logic.validateBreaks(w, [...(w.breaks || []), br]);
    if (!validated.ok) return;
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid
          ? {
              ...sched,
              windows: sched.windows.map((win) =>
                win.id === wid ? { ...win, breaks: validated.value } : win
              ),
            }
          : sched
      ),
    }));
  };

  const updateBreak = (sid: string, wid: string, idx: number, field: 'start' | 'minutes', value: string) => {
    const s = data.schedules.find((x) => x.id === sid);
    const w = s?.windows.find((x) => x.id === wid);
    if (!w) return;
    const nextBreaks = (w.breaks || []).map((b, j) =>
      j === idx ? { ...b, [field]: field === 'minutes' ? Number(value) : value } : b
    );
    const res = Logic.validateBreaks(w, nextBreaks);
    if (!res.ok) {
      onToast(res.error, 'error');
      return;
    }
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid
          ? {
              ...sched,
              windows: sched.windows.map((win) => (win.id === wid ? { ...win, breaks: res.value } : win)),
            }
          : sched
      ),
    }));
  };

  const deleteBreak = (sid: string, wid: string, idx: number) => {
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid
          ? {
              ...sched,
              windows: sched.windows.map((win) =>
                win.id === wid
                  ? { ...win, breaks: (win.breaks || []).filter((_, i) => i !== idx) }
                  : win
              ),
            }
          : sched
      ),
    }));
  };

  const addWindowOption = (sid: string, wid: string, goalId: string) => {
    const s = data.schedules.find((x) => x.id === sid);
    const w = s?.windows.find((x) => x.id === wid);
    if (!s || !w || !goalById(goalId) || goalId === s.goalId) return;
    const nextOpts = [...new Set([...Logic.windowOptions(w), goalId])];
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid
          ? {
              ...sched,
              windows: sched.windows.map((win) => (win.id === wid ? { ...win, options: nextOpts } : win)),
            }
          : sched
      ),
    }));
  };

  const deleteWindowOption = (sid: string, wid: string, goalId: string) => {
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.map((sched) =>
        sched.id === sid
          ? {
              ...sched,
              windows: sched.windows.map((win) =>
                win.id === wid
                  ? { ...win, options: Logic.windowOptions(win).filter((id) => id !== goalId) }
                  : win
              ),
            }
          : sched
      ),
    }));
  };

  const confirmRemovePlan = () => {
    if (!confirmDeletePlan) return;
    const sid = confirmDeletePlan.id;
    onCommitData((prev) => ({
      ...prev,
      schedules: prev.schedules.filter((x) => x.id !== sid),
    }));
    setPlanDays((prev) => {
      const next = { ...prev };
      delete next[sid];
      return next;
    });
    setWindowDrafts((prev) => {
      const next = { ...prev };
      delete next[sid];
      return next;
    });
    setConfirmDeletePlan(null);
    onToast('Plan removed');
  };

  // ---------- Time Table Data ----------

  const activeGoalFilter =
    timetableGoalFilter && data.goals.some((g) => g.id === timetableGoalFilter)
      ? timetableGoalFilter
      : null;

  const weekDates = useMemo(() => {
    const monday = Logic.addDays(today, -Logic.isoWeekday(today));
    return WEEKDAYS_LONG.map((_, i) => Logic.addDays(monday, i));
  }, [today]);

  const timetableSummary = useMemo(
    () => Logic.plannedWeekSummary(data, activeGoalFilter),
    [data, activeGoalFilter]
  );

  const todayWd = Logic.isoWeekday(today);
  const plannedGoalIds = useMemo(
    () => new Set((data.schedules || []).filter((s) => s.windows.length).map((s) => s.goalId)),
    [data.schedules]
  );

  return (
    <section id="view-schedule" className="view" role="tabpanel" aria-labelledby="tab-schedule">
      <div className="sub-tabs-bar">
        <div className="sub-seg" role="tablist" aria-label="Schedule sections">
          <button
            type="button"
            role="tab"
            id="subtab-schedule-plan"
            aria-selected={subTab === 'plan'}
            onClick={() => onSubTabChange('plan')}
          >
            Create a Plan
          </button>
          <button
            type="button"
            role="tab"
            id="subtab-schedule-timetable"
            aria-selected={subTab === 'timetable'}
            onClick={() => onSubTabChange('timetable')}
          >
            Time Table
          </button>
        </div>
      </div>

      {subTab === 'plan' ? (
        <div className="container">
          <div className="plan-toolbar">
            <div>
              <h2>Weekly plan</h2>
              <p>Set target hours and the days and times you want to work.</p>
            </div>
            <div className="plan-toolbar-actions">
              {visiblePlans.length > 0 ? (
                <button type="button" className="btn" onClick={() => setSwapModalOpen(true)}>
                  Swap days
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={() => setPlanModalOpen(true)}>
                <Plus size={14} aria-hidden="true" />
                Plan a goal
              </button>
            </div>
          </div>

          {visiblePlans.length ? (
            <div className="plan-list">
              {visiblePlans.map((s) => {
                const goal = goalById(s.goalId);
                if (!goal) return null;
                return (
                  <PlanCard
                    key={s.id}
                    schedule={s}
                    goal={goal}
                    goals={data.goals}
                    selectedDays={planDays[s.id] || []}
                    draft={windowDrafts[s.id] || { start: '19:00', end: '21:00' }}
                    onSetHours={(raw) => setPlanHours(s.id, raw)}
                    onToggleDay={(day) => togglePlanDay(s.id, day)}
                    onDraftChange={(kind, val) => setDraftTime(s.id, kind, val)}
                    onAddWindows={() => addWindowsToSelected(s.id)}
                    onUpdateWindow={(wid, kind, val) => updateWindow(s.id, wid, kind, val)}
                    onShiftWindow={(wid, delta) => shiftScheduleWindow(s.id, wid, delta)}
                    onDeleteWindow={(wid) => deleteWindow(s.id, wid)}
                    onAddBreak={(wid) => addBreak(s.id, wid)}
                    onUpdateBreak={(wid, idx, field, val) => updateBreak(s.id, wid, idx, field, val)}
                    onDeleteBreak={(wid, idx) => deleteBreak(s.id, wid, idx)}
                    onAddOption={(wid, gid) => addWindowOption(s.id, wid, gid)}
                    onDeleteOption={(wid, gid) => deleteWindowOption(s.id, wid, gid)}
                    onRemovePlan={() => setConfirmDeletePlan(s)}
                  />
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <h2>No weekly plan yet</h2>
              <p>Pick a goal, set a weekly hour target, then stamp time windows onto days.</p>
            </div>
          )}
        </div>
      ) : (
        <div className="container container-wide container-xwide">
          <div className="cal-toolbar">
            <h2 className="cal-month">Every week</h2>
            <div className="spacer" />
            <label htmlFor="pl-goal" className="sr-only">
              Show goal
            </label>
            <select
              id="pl-goal"
              value={activeGoalFilter || ''}
              onChange={(e) => setTimetableGoalFilter(e.target.value)}
            >
              <option value="">All goals</option>
              {data.goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {g.archived ? ' (archived)' : ''}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={() => setSwapModalOpen(true)}>
              Swap days
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setEventModal({ date: today })}
            >
              <Plus size={14} aria-hidden="true" />
              Add time
            </button>
          </div>

          <div className="stats">
            <div className="stat">
              <div className="stat-value">
                {Logic.formatHours(Math.round(timetableSummary.hours * 10) / 10)}
                <small>h</small>
              </div>
              <div className="stat-label">Planned each week</div>
            </div>
            <div className="stat">
              <div className="stat-value">
                {timetableSummary.daysPlanned}
                <small>of 7 days</small>
              </div>
              <div className="stat-label">Days with a plan</div>
            </div>
            <div className="stat">
              <div className="stat-value">
                {Logic.formatHours(Math.round(timetableSummary.weeklyHours * 10) / 10)}
                <small>h</small>
              </div>
              <div className="stat-label">Target each week</div>
            </div>
          </div>

          <div className="pl-grid pl-week" role="group" aria-label="Time Table">
            {Logic.WEEKDAYS_MON.map((d, i) => (
              <div key={d} className={`cal-dow${i === todayWd ? ' today' : ''}`} aria-hidden="true">
                {d}
              </div>
            ))}
            {weekDates.map((date, wd) => {
              const items = Logic.plannedItems(data, date, activeGoalFilter).filter((it) => {
                const g = goalById(it.goalId);
                return g && (!g.archived || it.goalId === activeGoalFilter);
              });
              const hours = Logic.sumHours(items);
              return (
                <div
                  key={date}
                  className={`pl-day${date === today ? ' today' : ''}`}
                  data-date={date}
                  onClick={(ev) => {
                    if ((ev.target as HTMLElement).closest('button')) return;
                    setEventModal({ date });
                  }}
                >
                  <div className="pl-day-head">
                    <span className="pl-total">{hours ? Logic.formatDuration(hours) : ''}</span>
                    <button
                      type="button"
                      className="pl-add"
                      title="Add time"
                      aria-label={`Add time every ${WEEKDAYS_LONG[wd]}`}
                      onClick={() => setEventModal({ date })}
                    >
                      <Plus size={14} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="pl-events">
                    {items.map((it) => (
                      <TimetableEventButton
                        key={`${it.id}-${date}`}
                        item={it}
                        goals={data.goals}
                        onEdit={() =>
                          setEventModal({ scheduleId: it.scheduleId, windowId: it.id, date })
                        }
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pl-foot">
            <div className="pl-legend">
              {data.goals
                .filter(
                  (g) =>
                    plannedGoalIds.has(g.id) &&
                    !g.archived &&
                    (!activeGoalFilter || g.id === activeGoalFilter)
                )
                .map((g) => (
                  <span key={g.id} className="pl-key">
                    <i className={goalColorClass(data.goals, g.id)} />
                    {g.name}
                  </span>
                ))}
            </div>
            <p className="pl-hint">
              This week repeats every week. Click a day to add time, or click a time to change it.
            </p>
          </div>
        </div>
      )}

      {/* Modals */}
      <PlanGoalModal
        open={planModalOpen}
        data={data}
        today={today}
        onClose={() => setPlanModalOpen(false)}
        onCreated={(sid, nextData) => {
          onCommitData(() => nextData);
          setPlanDays((prev) => ({ ...prev, [sid]: [0, 1, 2, 3, 4] }));
          setPlanModalOpen(false);
          onToast('Plan added — pick times and add them to the selected days');
        }}
        onErrorToast={(msg) => onToast(msg)}
      />

      <PlanEventModal
        open={!!eventModal}
        data={data}
        today={today}
        defaultGoalFilter={activeGoalFilter}
        target={eventModal}
        onClose={() => setEventModal(null)}
        onSave={(nextData, msg) => {
          onCommitData(() => nextData);
          setEventModal(null);
          onToast(msg);
        }}
        onDelete={(sid, wid) => {
          onCommitData((prev) => ({
            ...prev,
            schedules: prev.schedules.map((s) =>
              s.id === sid ? { ...s, windows: s.windows.filter((w) => w.id !== wid) } : s
            ),
          }));
          setEventModal(null);
          onToast('Removed');
        }}
      />

      <SwapDaysModal
        open={swapModalOpen}
        data={data}
        onClose={() => setSwapModalOpen(false)}
        onSwap={(a, b) => {
          onCommitData((prev) => ({
            ...prev,
            schedules: Logic.swapWeekdays(prev.schedules, a, b),
          }));
          setSwapModalOpen(false);
          onToast(`Swapped ${WEEKDAYS_LONG[a]} and ${WEEKDAYS_LONG[b]}`);
        }}
      />

      <ConfirmDialog
        open={!!confirmDeletePlan}
        title="Remove this weekly plan?"
        message={
          confirmDeletePlan && goalById(confirmDeletePlan.goalId) ? (
            <>
              The goal <strong>{goalById(confirmDeletePlan.goalId)!.name}</strong> stays. Only the
              target hours and time windows are removed.
            </>
          ) : (
            "This can't be undone."
          )
        }
        confirmLabel="Remove plan"
        danger
        onCancel={() => setConfirmDeletePlan(null)}
        onConfirm={confirmRemovePlan}
      />
    </section>
  );
}

function TimeOptions({ kind }: { kind: 'start' | 'end' }) {
  return (
    <>
      {Logic.timeChoices(kind).map((t) => (
        <option key={t} value={t}>
          {t === '24:00' ? 'Midnight' : Logic.formatClock12(t)}
        </option>
      ))}
    </>
  );
}

interface PlanCardProps {
  schedule: Schedule;
  goal: Goal;
  goals: Goal[];
  selectedDays: number[];
  draft: { start: string; end: string };
  onSetHours: (raw: string) => void;
  onToggleDay: (day: number) => void;
  onDraftChange: (kind: 'start' | 'end', value: string) => void;
  onAddWindows: () => void;
  onUpdateWindow: (wid: string, kind: 'start' | 'end', value: string) => void;
  onShiftWindow: (wid: string, delta: number) => void;
  onDeleteWindow: (wid: string) => void;
  onAddBreak: (wid: string) => void;
  onUpdateBreak: (wid: string, idx: number, field: 'start' | 'minutes', value: string) => void;
  onDeleteBreak: (wid: string, idx: number) => void;
  onAddOption: (wid: string, goalId: string) => void;
  onDeleteOption: (wid: string, goalId: string) => void;
  onRemovePlan: () => void;
}

function PlanCard({
  schedule: s,
  goal,
  goals,
  selectedDays,
  draft,
  onSetHours,
  onToggleDay,
  onDraftChange,
  onAddWindows,
  onUpdateWindow,
  onShiftWindow,
  onDeleteWindow,
  onAddBreak,
  onUpdateBreak,
  onDeleteBreak,
  onAddOption,
  onDeleteOption,
  onRemovePlan,
}: PlanCardProps) {
  const placed = Logic.placedHours(s);
  const auto = Logic.isAutoTarget(s);
  const over = !auto && s.weeklyHours !== null && placed > s.weeklyHours;
  const placedText = auto
    ? `${Logic.formatDuration(placed)} / week from your schedule`
    : `${Logic.formatDuration(placed)} placed of ${Logic.formatHours(s.weeklyHours!)} h target`;

  const [hoursInput, setHoursInput] = useState(auto ? '' : String(s.weeklyHours ?? ''));
  useEffect(() => {
    setHoursInput(Logic.isAutoTarget(s) ? '' : String(s.weeklyHours ?? ''));
  }, [s]);

  const byDay = useMemo(() => {
    const map = new Map<number, ScheduleWindow[]>();
    for (const w of s.windows) {
      const list = map.get(w.weekday) || [];
      list.push(w);
      map.set(w.weekday, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.start < b.start ? -1 : 1));
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [s.windows]);

  const n = selectedDays.length;
  const hint = n
    ? `Adds this window to ${n} selected ${n === 1 ? 'day' : 'days'}`
    : 'Select one or more days, then add a window';

  return (
    <article className="plan" aria-label={`${goal.name} weekly plan`}>
      <div className="plan-head">
        <div>
          <h3 className="plan-name">{goal.name}</h3>
          <p className={`plan-placed${over ? ' over' : ''}`}>{placedText}</p>
        </div>
        <div className="plan-hours-field">
          <label htmlFor={`wh-${s.id}`}>Target</label>
          <input
            id={`wh-${s.id}`}
            type="number"
            min="0.25"
            max="168"
            step="0.25"
            inputMode="decimal"
            value={hoursInput}
            placeholder={auto ? `Auto (${Logic.formatHours(placed)})` : ''}
            title="Leave blank to use the hours from your schedule"
            onChange={(e) => setHoursInput(e.target.value)}
            onBlur={() => onSetHours(hoursInput)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
          <span className="unit">h / week</span>
        </div>
      </div>

      <div className="chips" role="group" aria-label="Days">
        {Logic.WEEKDAYS_MON.map((name, i) => (
          <button
            key={name}
            type="button"
            className="chip"
            aria-pressed={selectedDays.includes(i)}
            onClick={() => onToggleDay(i)}
          >
            {name}
          </button>
        ))}
      </div>

      {byDay.length > 0 ? (
        <div className="win-block">
          {byDay.map(([wd, list]) => (
            <div key={wd} className="win-day">
              <div className="win-day-name">{Logic.WEEKDAYS_MON[wd]}</div>
              <ul className="win-list">
                {list.map((w) => {
                  const taken = new Set([s.goalId, ...Logic.windowOptions(w)]);
                  const orChoices = goals.filter((g) => !g.archived && !taken.has(g.id));
                  const optGoals = Logic.windowOptions(w)
                    .map((gid) => goals.find((g) => g.id === gid))
                    .filter((g): g is Goal => !!g);

                  return (
                    <li key={w.id} className="win">
                      <span className="win-range">
                        <select
                          className="win-time"
                          value={w.start}
                          title="Change start time"
                          aria-label={`Start time, ${Logic.WEEKDAYS_MON[wd]}`}
                          onChange={(e) => onUpdateWindow(w.id, 'start', e.target.value)}
                        >
                          <TimeOptions kind="start" />
                        </select>
                        <span aria-hidden="true">–</span>
                        <select
                          className="win-time"
                          value={w.end}
                          title="Change end time"
                          aria-label={`End time, ${Logic.WEEKDAYS_MON[wd]}`}
                          onChange={(e) => onUpdateWindow(w.id, 'end', e.target.value)}
                        >
                          <TimeOptions kind="end" />
                        </select>
                      </span>

                      <span
                        className="win-hours"
                        title={
                          w.breaks?.length
                            ? `Study time after ${Logic.breakMinutes(w)} min of breaks`
                            : 'Study time'
                        }
                      >
                        {Logic.formatDuration(Logic.windowStudyHours(w))}
                      </span>

                      <select
                        className="win-shift"
                        value=""
                        title="Move this whole window, breaks included"
                        aria-label={`Shift ${Logic.WEEKDAYS_MON[wd]} ${Logic.formatTimeRange(w.start, w.end)} earlier or later`}
                        onChange={(e) => {
                          if (e.target.value) onShiftWindow(w.id, Number(e.target.value));
                        }}
                      >
                        <option value="">Shift…</option>
                        {Logic.SHIFT_OFFSETS.map((m) => (
                          <option key={m} value={m} disabled={!Logic.shiftWindow(w, m)}>
                            {Logic.formatOffset(m)}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        className="btn btn-ghost btn-sm win-break-btn"
                        title="Add a break inside this window"
                        onClick={() => onAddBreak(w.id)}
                      >
                        <Coffee size={14} aria-hidden="true" />
                        Break
                      </button>

                      <select
                        className="win-or"
                        value=""
                        disabled={orChoices.length === 0}
                        title={
                          orChoices.length
                            ? 'Add another goal you could do in this time instead'
                            : 'Every goal is already an option here'
                        }
                        aria-label={`Add an or option to ${Logic.WEEKDAYS_MON[wd]} ${Logic.formatTimeRange(w.start, w.end)}`}
                        onChange={(e) => {
                          if (e.target.value) onAddOption(w.id, e.target.value);
                        }}
                      >
                        <option value="">Or…</option>
                        {orChoices.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Remove window"
                        aria-label={`Remove ${w.start} to ${w.end} on ${Logic.WEEKDAYS_MON[wd]}`}
                        onClick={() => onDeleteWindow(w.id)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>

                      {optGoals.length > 0 ? (
                        <ul className="win-opts" aria-label="Or options">
                          {optGoals.map((g) => (
                            <li key={g.id} className="win-opt">
                              <span className="opt-or">or</span>
                              <span className="win-opt-name">{g.name}</span>
                              <button
                                type="button"
                                className="icon-btn danger"
                                title="Remove option"
                                aria-label={`Remove ${g.name} as an option`}
                                onClick={() => onDeleteOption(w.id, g.id)}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : null}

                      {(w.breaks || []).length > 0 ? (
                        <ul className="win-breaks" aria-label="Breaks">
                          {w.breaks.map((b, idx) => (
                            <BreakRow
                              key={`${b.start}-${idx}`}
                              win={w}
                              brk={b}
                              index={idx}
                              onChange={(field, val) => onUpdateBreak(w.id, idx, field, val)}
                              onDelete={() => onDeleteBreak(w.id, idx)}
                            />
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      ) : null}

      <div className="add-window">
        <label className="sr-only" htmlFor={`ws-${s.id}`}>
          Start
        </label>
        <select
          id={`ws-${s.id}`}
          value={draft.start}
          onChange={(e) => onDraftChange('start', e.target.value)}
        >
          <TimeOptions kind="start" />
        </select>
        <span aria-hidden="true">to</span>
        <label className="sr-only" htmlFor={`we-${s.id}`}>
          End
        </label>
        <select
          id={`we-${s.id}`}
          value={draft.end}
          onChange={(e) => onDraftChange('end', e.target.value)}
        >
          <TimeOptions kind="end" />
        </select>
        <button type="button" className="btn" onClick={onAddWindows}>
          Add to selected days
        </button>
        <p className="add-hint">{hint}</p>
      </div>

      <div className="plan-foot">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRemovePlan}>
          Remove plan
        </button>
      </div>
    </article>
  );
}

function BreakRow({
  win,
  brk,
  index,
  onChange,
  onDelete,
}: {
  win: Pick<ScheduleWindow, 'start' | 'end'>;
  brk: ScheduleBreak;
  index: number;
  onChange: (field: 'start' | 'minutes', value: string) => void;
  onDelete: () => void;
}) {
  return (
    <li className="br-row">
      <span className="br-icon" aria-hidden="true">
        <Coffee size={14} />
      </span>
      <span className="br-label">Break at</span>
      <select
        className="br-select"
        value={brk.start}
        aria-label={`Break ${index + 1} start`}
        onChange={(e) => onChange('start', e.target.value)}
      >
        {Logic.breakStartChoices(win).map((t) => (
          <option key={t} value={t}>
            {Logic.formatClock12(t)}
          </option>
        ))}
      </select>
      <span className="br-label">for</span>
      <select
        className="br-select"
        value={brk.minutes}
        aria-label={`Break ${index + 1} length`}
        onChange={(e) => onChange('minutes', e.target.value)}
      >
        {Logic.BREAK_LENGTHS.map((m) => (
          <option key={m} value={m}>
            {m} min
          </option>
        ))}
      </select>
      <button
        type="button"
        className="icon-btn danger"
        title="Remove break"
        aria-label={`Remove break ${index + 1}`}
        onClick={onDelete}
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

function TimetableEventButton({
  item,
  goals,
  onEdit,
}: {
  item: PlannedItem;
  goals: Goal[];
  onEdit: () => void;
}) {
  const blockGoals = [item.goalId, ...item.options]
    .map((id) => goals.find((g) => g.id === id))
    .filter((g): g is Goal => !!g);
  const names = blockGoals.map((g) => g.name);
  const isOr = names.length > 1;
  const range = Logic.formatTimeRange(item.start, item.end);
  const brs = item.breaks || [];
  const brText = brs.map((b) => `${b.minutes} min at ${Logic.formatClock12(b.start)}`).join(', ');
  const brTitle = brs.length ? `\nBreaks: ${brText}\n${Logic.formatDuration(item.hours)} of work` : '';

  return (
    <button
      type="button"
      className={`ev ${goalColorClass(goals, item.goalId)}${isOr ? ' ev-choice' : ''}`}
      title={`${range}  ${names.join(' or ')}${isOr ? '\nDo one of these' : ''}${brTitle}`}
      aria-label={`${range}, ${isOr ? `one of: ${names.join(', ')}` : names[0] || ''}${brs.length ? `, ${plural(brs.length, 'break')}: ${brText}` : ''}. Edit`}
      onClick={onEdit}
    >
      <span className="ev-time">{range}</span>
      <span className="ev-name">
        {names.map((n, i) => (
          <React.Fragment key={`${n}-${i}`}>
            {i > 0 ? <i className="ev-or"> or </i> : null}
            {n}
          </React.Fragment>
        ))}
      </span>
      {brs.length > 0 ? (
        <span className="ev-breaks" aria-hidden="true">
          <Coffee size={12} />
          {brs.length > 1 ? brs.length : null}
        </span>
      ) : null}
    </button>
  );
}

// ---------- Modals ----------

function PlanGoalModal({
  open,
  data,
  today,
  onClose,
  onCreated,
  onErrorToast,
}: {
  open: boolean;
  data: StudyData;
  today: string;
  onClose: () => void;
  onCreated: (scheduleId: string, nextData: StudyData) => void;
  onErrorToast: (msg: string) => void;
}) {
  const planned = new Set((data.schedules || []).map((s) => s.goalId));
  const pickable = data.goals.filter((g) => !g.archived && !planned.has(g.id));

  const [goalId, setGoalId] = useState('');
  const [newName, setNewName] = useState('');
  const [hours, setHours] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const hoursRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setGoalId(pickable[0]?.id || '');
    setNewName('');
    setHours('');
    setErrors({});
  }, [open]);

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const hoursRes = Logic.validateWeeklyHours(hours, { optional: true });
    const nextErrs: Record<string, string> = { hours: hoursRes.ok ? '' : hoursRes.error };

    let targetGoalId = goalId;
    let createdGoal: Goal | null = null;
    if (!targetGoalId) {
      const nameRes = Logic.validateGoalName(newName);
      nextErrs.name = nameRes.ok ? '' : nameRes.error;
      if (!nameRes.ok || !hoursRes.ok) {
        setErrors(nextErrs);
        if (!nameRes.ok) nameRef.current?.focus();
        else hoursRef.current?.focus();
        return;
      }
      targetGoalId = newId('g');
      createdGoal = {
        id: targetGoalId,
        name: nameRes.value,
        createdAt: today,
        archived: false,
        subgoals: [],
        linkedTracks: [],
      };
    } else if (!hoursRes.ok) {
      setErrors(nextErrs);
      hoursRef.current?.focus();
      return;
    }

    if (data.schedules.some((s) => s.goalId === targetGoalId)) {
      onErrorToast('That goal already has a weekly plan.');
      return;
    }

    const sid = newId('s');
    const nextSched: Schedule = {
      id: sid,
      goalId: targetGoalId,
      weeklyHours: hoursRes.value,
      windows: [],
    };
    const nextData: StudyData = {
      ...data,
      goals: createdGoal ? [createdGoal, ...data.goals] : data.goals,
      schedules: [...data.schedules, nextSched],
    };
    onCreated(sid, nextData);
  };

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={hoursRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">Plan a goal</h2>
        <p className="modal-sub">
          Use an existing goal or create a new one. Set a weekly hour target, or leave it blank and
          the hours will come from the times you schedule.
        </p>

        <div className="field">
          <label htmlFor="f-plan-goal">Goal</label>
          <select
            id="f-plan-goal"
            value={goalId}
            onChange={(e) => {
              setGoalId(e.target.value);
              if (e.target.value) setErrors((prev) => ({ ...prev, name: '' }));
            }}
          >
            <option value="">Create a new goal</option>
            {pickable.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field" hidden={!!goalId}>
          <label htmlFor="f-plan-name">New goal name</label>
          <input
            ref={nameRef}
            id="f-plan-name"
            type="text"
            maxLength={120}
            autoComplete="off"
            value={newName}
            placeholder="e.g. Get an HFT internship"
            className={errors.name ? 'invalid' : undefined}
            aria-invalid={errors.name ? 'true' : 'false'}
            onChange={(e) => {
              setNewName(e.target.value);
              setErrors((prev) => ({ ...prev, name: '' }));
            }}
          />
          <p className="field-error">{errors.name || ''}</p>
        </div>

        <div className="field">
          <label htmlFor="f-plan-hours">
            Hours per week <span className="optional">Optional</span>
          </label>
          <input
            ref={hoursRef}
            id="f-plan-hours"
            type="number"
            min="0.25"
            max="168"
            step="0.25"
            inputMode="decimal"
            value={hours}
            placeholder="Blank = work it out from my schedule"
            className={errors.hours ? 'invalid' : undefined}
            aria-invalid={errors.hours ? 'true' : 'false'}
            onChange={(e) => {
              setHours(e.target.value);
              setErrors((prev) => ({ ...prev, hours: '' }));
            }}
          />
          <p className="field-error">{errors.hours || ''}</p>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Add to schedule
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PlanEventModal({
  open,
  data,
  today,
  defaultGoalFilter,
  target,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean;
  data: StudyData;
  today: string;
  defaultGoalFilter: string | null;
  target: { scheduleId?: string | null; windowId?: string | null; date: string } | null;
  onClose: () => void;
  onSave: (nextData: StudyData, toastMsg: string) => void;
  onDelete: (scheduleId: string, windowId: string) => void;
}) {
  const s0 = target?.scheduleId ? data.schedules.find((s) => s.id === target.scheduleId) || null : null;
  const w0 = s0 && target?.windowId ? s0.windows.find((w) => w.id === target.windowId) || null : null;
  const editing = !!(s0 && w0);

  const pickableGoals = useMemo(
    () => data.goals.filter((g) => !g.archived || (s0 && g.id === s0.goalId)),
    [data.goals, s0]
  );

  const [goalId, setGoalId] = useState('');
  const [newName, setNewName] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  const [weekday, setWeekday] = useState(0);
  const [start, setStart] = useState('17:00');
  const [end, setEnd] = useState('18:00');
  const [breaks, setBreaks] = useState<ScheduleBreak[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const goalSelectRef = useRef<HTMLSelectElement>(null);
  const startSelectRef = useRef<HTMLSelectElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !target) return;
    const preGoal = editing
      ? s0!.goalId
      : pickableGoals.some((g) => g.id === defaultGoalFilter)
        ? defaultGoalFilter!
        : pickableGoals[0]?.id || '';
    setGoalId(preGoal);
    setNewName('');
    setOptions(editing ? [...Logic.windowOptions(w0!)] : []);
    setWeekday(editing ? w0!.weekday : Logic.isoWeekday(target.date));
    setStart(editing ? w0!.start : '17:00');
    setEnd(editing ? w0!.end : '18:00');
    setBreaks(editing ? (w0!.breaks || []).map((b) => ({ ...b })) : []);
    setErrors({});
  }, [open, target, editing, s0, w0, pickableGoals, defaultGoalFilter]);

  const optionChoices = (current: string | null) =>
    data.goals.filter(
      (g) => g.id !== goalId && (g.id === current || (!g.archived && !options.includes(g.id)))
    );

  const canAddOption = optionChoices(null).length > 0;
  const mainGoalName = goalId
    ? data.goals.find((g) => g.id === goalId)?.name || ''
    : 'the new goal';

  const curWin = { start, end, breaks };
  const totalBreakMins = Logic.breakMinutes(curWin);

  const handleTimeChange = (kind: 'start' | 'end', val: string) => {
    const adj = Logic.adjustWindow({ start, end }, kind, val);
    if (!adj) return;
    const before = breaks.length;
    const movedBreaks = Logic.moveBreaks({ start, end }, adj, breaks);
    setStart(adj.start);
    setEnd(adj.end);
    setBreaks(movedBreaks);
    setErrors((prev) => ({
      ...prev,
      end: '',
      breaks:
        movedBreaks.length < before
          ? `Removed ${plural(before - movedBreaks.length, 'break')} that no longer fit.`
          : '',
    }));
  };

  const handleShift = (delta: number) => {
    const moved = Logic.shiftWindow(curWin, delta);
    if (!moved) return;
    setStart(moved.start);
    setEnd(moved.end);
    setBreaks(moved.breaks);
    setErrors((prev) => ({ ...prev, end: '', breaks: '' }));
  };

  const handleAddBreak = () => {
    const br = Logic.suggestBreak(curWin, 10) || Logic.suggestBreak(curWin, 5);
    if (!br) {
      setErrors((prev) => ({ ...prev, breaks: "There's no room for another break in this time." }));
      return;
    }
    const res = Logic.validateBreaks(curWin, [...breaks, br]);
    if (res.ok) {
      setBreaks(res.value);
      setErrors((prev) => ({ ...prev, breaks: '' }));
    }
  };

  const handleBreakChange = (idx: number, field: 'start' | 'minutes', value: string) => {
    const next = breaks.map((b, j) =>
      j === idx ? { ...b, [field]: field === 'minutes' ? Number(value) : value } : b
    );
    const res = Logic.validateBreaks(curWin, next);
    if (res.ok) {
      setBreaks(res.value);
      setErrors((prev) => ({ ...prev, breaks: '' }));
    } else {
      setErrors((prev) => ({ ...prev, breaks: res.error }));
    }
  };

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    let createdGoal: Goal | null = null;
    if (!goalId) {
      const nameRes = Logic.validateGoalName(newName);
      if (!nameRes.ok) {
        setErrors((prev) => ({ ...prev, name: nameRes.error }));
        nameInputRef.current?.focus();
        return;
      }
      createdGoal = {
        id: newId('g'),
        name: nameRes.value,
        createdAt: today,
        archived: false,
        subgoals: [],
        linkedTracks: [],
      };
    }

    const wr = Logic.validateWindow({ weekday, start, end });
    if (!wr.ok) {
      setErrors((prev) => ({ ...prev, end: wr.errors.end || wr.errors.start || 'Pick a valid time.' }));
      return;
    }

    const br = Logic.validateBreaks(wr.value, breaks);
    if (!br.ok) {
      setErrors((prev) => ({ ...prev, breaks: br.error }));
      return;
    }

    const targetGoalId = createdGoal ? createdGoal.id : goalId;
    const existingSched = !createdGoal
      ? data.schedules.find((s) => s.goalId === targetGoalId) || null
      : null;

    const nextWindow: ScheduleWindow = {
      id: editing ? w0!.id : newId('w'),
      weekday: wr.value.weekday,
      start: wr.value.start,
      end: wr.value.end,
      breaks: br.value,
      options: [...new Set(options)].filter(
        (id) => id !== targetGoalId && data.goals.some((g) => g.id === id)
      ),
    };

    const clash = existingSched?.windows.find(
      (w) => (!editing || w.id !== w0!.id) && Logic.windowsOverlap(w, nextWindow)
    );
    if (clash) {
      setErrors((prev) => ({
        ...prev,
        end: `This goal already has ${Logic.formatTimeRange(clash.start, clash.end)} on ${WEEKDAYS_LONG[clash.weekday]}s.`,
      }));
      return;
    }

    let nextSchedules = data.schedules.map((s) =>
      editing && s.id === s0!.id
        ? { ...s, windows: s.windows.filter((w) => w.id !== w0!.id) }
        : { ...s, windows: [...s.windows] }
    );

    if (existingSched) {
      nextSchedules = nextSchedules.map((s) =>
        s.id === existingSched.id ? { ...s, windows: [...s.windows, nextWindow] } : s
      );
    } else {
      nextSchedules = [
        ...nextSchedules,
        { id: newId('s'), goalId: targetGoalId, weeklyHours: null, windows: [nextWindow] },
      ];
    }

    const nextData: StudyData = {
      ...data,
      goals: createdGoal ? [createdGoal, ...data.goals] : data.goals,
      schedules: nextSchedules,
    };
    onSave(nextData, editing ? 'Saved' : `Added every ${WEEKDAYS_LONG[nextWindow.weekday]}`);
  };

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={editing ? startSelectRef : goalSelectRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">{editing ? 'Edit time' : 'Add time'}</h2>

        <div className="field">
          <label htmlFor="f-ev-goal">What</label>
          <select
            ref={goalSelectRef}
            id="f-ev-goal"
            value={goalId}
            onChange={(e) => {
              const nextGid = e.target.value;
              setGoalId(nextGid);
              setOptions((prev) => prev.filter((id) => id !== nextGid));
              if (nextGid) setErrors((prev) => ({ ...prev, name: '' }));
            }}
          >
            {pickableGoals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
            <option value="">New goal…</option>
          </select>
        </div>

        <div className="field" hidden={!!goalId}>
          <label htmlFor="f-ev-name">New goal name</label>
          <input
            ref={nameInputRef}
            id="f-ev-name"
            type="text"
            maxLength={120}
            autoComplete="off"
            value={newName}
            placeholder="e.g. Gym, Cooking"
            className={errors.name ? 'invalid' : undefined}
            aria-invalid={errors.name ? 'true' : 'false'}
            onChange={(e) => {
              setNewName(e.target.value);
              setErrors((prev) => ({ ...prev, name: '' }));
            }}
          />
          <p className="field-error">{errors.name || ''}</p>
        </div>

        <div className="opt-block">
          <ul className="opt-list" aria-label="Or options">
            {options.map((optId, idx) => {
              const optGoal = data.goals.find((g) => g.id === optId);
              if (!optGoal) return null;
              return (
                <li key={`${optId}-${idx}`} className="opt-row">
                  <span className="opt-or">or</span>
                  <select
                    value={optId}
                    aria-label={`Or option ${idx + 1}`}
                    onChange={(e) =>
                      setOptions((prev) => prev.map((id, j) => (j === idx ? e.target.value : id)))
                    }
                  >
                    {optionChoices(optId).map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="icon-btn danger"
                    title="Remove option"
                    aria-label={`Remove ${optGoal.name}`}
                    onClick={() => setOptions((prev) => prev.filter((_, j) => j !== idx))}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="opt-foot">
            {canAddOption ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const pick = optionChoices(null)[0];
                  if (pick) setOptions((prev) => [...prev, pick.id]);
                }}
              >
                <Plus size={14} aria-hidden="true" />
                Or…
              </button>
            ) : null}
            <span className="field-hint">
              {options.length
                ? `Do one of these. The hours count towards ${mainGoalName}.`
                : canAddOption
                  ? 'Add another goal you could do in this time instead'
                  : ''}
            </span>
          </div>
        </div>

        <div className="field">
          <label htmlFor="f-ev-day">Every</label>
          <select
            id="f-ev-day"
            value={weekday}
            onChange={(e) => setWeekday(Number(e.target.value))}
          >
            {WEEKDAYS_LONG.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="f-ev-start">From</label>
            <select
              ref={startSelectRef}
              id="f-ev-start"
              value={start}
              onChange={(e) => handleTimeChange('start', e.target.value)}
            >
              <TimeOptions kind="start" />
            </select>
          </div>
          <div className="field">
            <label htmlFor="f-ev-end">To</label>
            <select
              id="f-ev-end"
              value={end}
              onChange={(e) => handleTimeChange('end', e.target.value)}
            >
              <TimeOptions kind="end" />
            </select>
          </div>
        </div>

        <div className="shift-row">
          <label htmlFor="f-ev-shift">Move the whole block</label>
          <select
            id="f-ev-shift"
            value=""
            title="Shifts the start, end and breaks together"
            onChange={(e) => {
              if (e.target.value) handleShift(Number(e.target.value));
            }}
          >
            <option value="">Shift…</option>
            {Logic.SHIFT_OFFSETS.map((m) => (
              <option key={m} value={m} disabled={!Logic.shiftWindow(curWin, m)}>
                {Logic.formatOffset(m)}
              </option>
            ))}
          </select>
        </div>
        <p className="field-error">{errors.end || ''}</p>

        <div className="field">
          <div className="field-label">Breaks</div>
          <ul className="br-list">
            {breaks.map((b, i) => (
              <BreakRow
                key={`${b.start}-${i}`}
                win={curWin}
                brk={b}
                index={i}
                onChange={(field, val) => handleBreakChange(i, field, val)}
                onDelete={() => setBreaks((prev) => prev.filter((_, j) => j !== i))}
              />
            ))}
          </ul>
          <div className="br-foot">
            <button type="button" className="btn btn-sm" onClick={handleAddBreak}>
              <Coffee size={14} aria-hidden="true" />
              Add break
            </button>
            <span className="field-hint">
              {totalBreakMins
                ? `${Logic.formatDuration(Logic.windowStudyHours(curWin))} of work, ${totalBreakMins} min of breaks`
                : 'Short breaks between work, e.g. 5 or 10 min'}
            </span>
          </div>
          <p className="field-error">{errors.breaks || ''}</p>
        </div>

        <div className="modal-actions">
          {editing ? (
            <button
              type="button"
              className="btn btn-ghost ev-delete"
              onClick={() => onDelete(s0!.id, w0!.id)}
            >
              Delete
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            {editing ? 'Save' : 'Add'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SwapDaysModal({
  open,
  data,
  onClose,
  onSwap,
}: {
  open: boolean;
  data: StudyData;
  onClose: () => void;
  onSwap: (a: number, b: number) => void;
}) {
  const [dayA, setDayA] = useState(0);
  const [dayB, setDayB] = useState(1);
  const [error, setError] = useState('');
  const dayARef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (!open) return;
    setDayA(0);
    setDayB(1);
    setError('');
  }, [open]);

  const weekdaySummary = (wd: number): string => {
    const items: Array<{ start: string; end: string; name: string }> = [];
    for (const s of data.schedules || []) {
      const g = data.goals.find((x) => x.id === s.goalId);
      if (!g || g.archived) continue;
      for (const w of s.windows) {
        if (w.weekday !== wd) continue;
        const names = [s.goalId, ...Logic.windowOptions(w)]
          .map((id) => data.goals.find((x) => x.id === id)?.name)
          .filter(Boolean);
        items.push({ start: w.start, end: w.end, name: names.join(' or ') });
      }
    }
    items.sort((a, b) => (a.start < b.start ? -1 : 1));
    return items.length
      ? items.map((w) => `${Logic.formatTimeRange(w.start, w.end)} ${w.name}`).join(', ')
      : 'Nothing planned';
  };

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={dayARef}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          if (dayA === dayB) {
            setError('Pick two different days.');
            return;
          }
          onSwap(dayA, dayB);
        }}
      >
        <h2 id="modal-title">Swap two days</h2>
        <p className="modal-sub">
          Everything planned on one day moves to the other, for every goal and every week.
        </p>
        <div className="field-row">
          <div className="field">
            <label htmlFor="f-swap-a">Swap</label>
            <select
              ref={dayARef}
              id="f-swap-a"
              value={dayA}
              onChange={(e) => {
                setDayA(Number(e.target.value));
                setError('');
              }}
            >
              {WEEKDAYS_LONG.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
            <p className="field-hint">{weekdaySummary(dayA)}</p>
          </div>
          <div className="field">
            <label htmlFor="f-swap-b">With</label>
            <select
              id="f-swap-b"
              value={dayB}
              onChange={(e) => {
                setDayB(Number(e.target.value));
                setError('');
              }}
            >
              {WEEKDAYS_LONG.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
            <p className="field-hint">{weekdaySummary(dayB)}</p>
          </div>
        </div>
        <p className="field-error">{error}</p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Swap days
          </button>
        </div>
      </form>
    </Modal>
  );
}
