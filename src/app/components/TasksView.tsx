import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import * as Logic from '../../shared/logic';
import type { Goal, StudyData, Task } from '../../shared/types';
import { newId, plural } from '../hooks/useStudyTracker';
import { ConfirmDialog, Modal } from './Modal';

const GOAL_COLORS = 8;

function goalColorClass(goals: ReadonlyArray<Goal>, goalId: string): string {
  const i = goals.findIndex((g) => g.id === goalId);
  return `gc${Math.max(i, 0) % GOAL_COLORS}`;
}

function weekTitle(week: string, today: string): string {
  const cur = Logic.weekStart(today);
  if (week === cur) return 'This week';
  if (week === Logic.addDays(cur, -7)) return 'Last week';
  if (week === Logic.addDays(cur, 7)) return 'Next week';
  return `Week of ${Logic.formatWeekRange(week)}`;
}

export interface TasksViewProps {
  data: StudyData;
  today: string;
  onCommitData: (updater: (prev: StudyData) => StudyData) => void;
  onToast: (message: string, kind?: 'error') => void;
}

export function TasksView({ data, today, onCommitData, onToast }: TasksViewProps) {
  const curWeek = useMemo(() => Logic.weekStart(today), [today]);
  const [week, setWeek] = useState(curWeek);
  const [selectedGoal, setSelectedGoal] = useState('');
  const [taskText, setTaskText] = useState('');
  const [taskError, setTaskError] = useState('');
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);

  const prevCurWeekRef = useRef(curWeek);
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow midnight week rollover if the user was viewing "This week".
  useEffect(() => {
    if (week === prevCurWeekRef.current && curWeek !== prevCurWeekRef.current) {
      setWeek(curWeek);
    }
    prevCurWeekRef.current = curWeek;
  }, [curWeek, week]);

  const activeGoal =
    selectedGoal && data.goals.some((g) => g.id === selectedGoal) ? selectedGoal : '';

  const tasks = useMemo(() => Logic.tasksForWeek(data.tasks, week), [data.tasks, week]);
  const prog = useMemo(() => Logic.taskProgress(tasks), [tasks]);

  const groups = useMemo(() => {
    const out: Array<{ goal: Goal | null; list: Task[] }> = [];
    for (const g of data.goals) {
      const list = tasks.filter((t) => t.goalId === g.id);
      if (list.length) out.push({ goal: g, list });
    }
    const loose = tasks.filter((t) => !t.goalId);
    if (loose.length) out.push({ goal: null, list: loose });
    return out;
  }, [data.goals, tasks]);

  const unfinishedCount = tasks.filter((t) => !t.done).length;

  const handleAddTask = (ev: React.FormEvent) => {
    ev.preventDefault();
    const res = Logic.validateTaskText(taskText);
    if (!res.ok) {
      setTaskError(res.error);
      inputRef.current?.focus();
      return;
    }
    const nextTask: Task = {
      id: newId('t'),
      text: res.value,
      goalId: activeGoal || null,
      week,
      done: false,
      doneAt: '',
      createdAt: new Date().toISOString(),
    };
    onCommitData((prev) => ({
      ...prev,
      tasks: [...(prev.tasks || []), nextTask],
    }));
    setTaskText('');
    setTaskError('');
    inputRef.current?.focus();
  };

  const toggleTask = (taskId: string) => {
    onCommitData((prev) => ({
      ...prev,
      tasks: (prev.tasks || []).map((t) =>
        t.id === taskId
          ? { ...t, done: !t.done, doneAt: !t.done ? new Date().toISOString() : '' }
          : t
      ),
    }));
  };

  const carryTasks = () => {
    const moving = (data.tasks || []).filter((t) => t.week === week && !t.done);
    if (!moving.length) return;
    onCommitData((prev) => ({
      ...prev,
      tasks: (prev.tasks || []).map((t) =>
        t.week === week && !t.done ? { ...t, week: curWeek } : t
      ),
    }));
    setWeek(curWeek);
    onToast(`Moved ${plural(moving.length, 'task')} to this week`);
  };

  return (
    <section id="view-tasks" className="view" role="tabpanel" aria-labelledby="tab-tasks">
      <div className="container">
        <div className="plan-toolbar">
          <div>
            <h2>{weekTitle(week, today)}</h2>
            <p>
              {Logic.formatWeekRange(week)}
              {prog.total ? ` · ${prog.done} of ${prog.total} done` : ''}
            </p>
          </div>
          <div className="plan-toolbar-actions week-nav">
            <button
              type="button"
              className="icon-btn"
              title="Previous week"
              aria-label="Previous week"
              onClick={() => setWeek((w) => Logic.addDays(w, -7))}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={week === curWeek}
              onClick={() => setWeek(curWeek)}
            >
              This week
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Next week"
              aria-label="Next week"
              onClick={() => setWeek((w) => Logic.addDays(w, 7))}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <form
          id="new-task-form"
          className="new-task"
          autoComplete="off"
          noValidate
          onSubmit={handleAddTask}
        >
          <label htmlFor="new-task-input" className="sr-only">
            New task
          </label>
          <input
            ref={inputRef}
            id="new-task-input"
            type="text"
            maxLength={Logic.TASK_MAX}
            placeholder="Add a task for this week, e.g. Finish chapter 4 problems"
            value={taskText}
            className={taskError ? 'invalid' : undefined}
            onChange={(e) => {
              setTaskText(e.target.value);
              if (taskError) setTaskError('');
            }}
          />
          <label htmlFor="new-task-goal" className="sr-only">
            Goal
          </label>
          <select
            id="new-task-goal"
            value={activeGoal}
            onChange={(e) => setSelectedGoal(e.target.value)}
          >
            <option value="">No goal</option>
            {data.goals
              .filter((g) => !g.archived || g.id === activeGoal)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
          </select>
          <button type="submit" className="btn btn-primary">
            Add
          </button>
        </form>
        <p id="new-task-error" className="field-error" role="alert">
          {taskError}
        </p>

        {prog.total > 0 ? (
          <div
            className="meter task-meter"
            role="progressbar"
            aria-label="Tasks done"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={prog.pct}
          >
            <i style={{ width: `${prog.pct}%` }} />
          </div>
        ) : null}

        {week < curWeek && unfinishedCount > 0 ? (
          <div className="task-carry">
            <button type="button" className="btn btn-sm" onClick={carryTasks}>
              <ArrowRight size={14} aria-hidden="true" />
              Move {plural(unfinishedCount, 'unfinished task')} to this week
            </button>
          </div>
        ) : null}

        {groups.length > 0 ? (
          <div className="task-groups">
            {groups.map(({ goal, list }) => {
              const gp = Logic.taskProgress(list);
              return (
                <section
                  key={goal ? goal.id : 'none'}
                  className={`task-group ${goal ? goalColorClass(data.goals, goal.id) : 'gc-none'}`}
                >
                  <h3 className="task-group-head">
                    <i />
                    <span>{goal ? goal.name : 'No goal'}</span>
                    <small>
                      {gp.done}/{gp.total}
                    </small>
                  </h3>
                  <ul className="task-list">
                    {list.map((t) => {
                      const label = `${t.text}. ${t.done ? 'Done. Click to mark not done' : 'Click to mark done'}`;
                      return (
                        <li key={t.id} className={`task${t.done ? ' done' : ''}`}>
                          <button
                            type="button"
                            className="task-tick"
                            aria-pressed={t.done}
                            aria-label={label}
                            onClick={() => toggleTask(t.id)}
                          >
                            <Check size={13} aria-hidden="true" />
                          </button>
                          <span className="task-text">{t.text}</span>
                          <span className="task-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              title="Edit"
                              aria-label={`Edit ${t.text}`}
                              onClick={() => setEditingTask(t)}
                            >
                              <Pencil size={16} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              title="Delete"
                              aria-label={`Delete ${t.text}`}
                              onClick={() => setDeleteTarget(t)}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                            </button>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <h2>No tasks {week === curWeek ? 'this week' : 'for this week'}</h2>
            <p>Write down what you want to get done. Tick them off here or in the Today widget.</p>
          </div>
        )}
      </div>

      <EditTaskModal
        task={editingTask}
        goals={data.goals}
        onClose={() => setEditingTask(null)}
        onSave={(text, goalId, nextWeek) => {
          if (!editingTask) return;
          onCommitData((prev) => ({
            ...prev,
            tasks: (prev.tasks || []).map((t) =>
              t.id === editingTask.id ? { ...t, text, goalId, week: nextWeek } : t
            ),
          }));
          setEditingTask(null);
        }}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete this task?"
        message={
          deleteTarget
            ? `"${deleteTarget.text}" will be removed for good. To keep it as finished, tick it instead.`
            : ''
        }
        confirmLabel="Delete task"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onCommitData((prev) => ({
              ...prev,
              tasks: (prev.tasks || []).filter((t) => t.id !== deleteTarget.id),
            }));
            onToast('Task deleted');
          }
          setDeleteTarget(null);
        }}
      />
    </section>
  );
}

function EditTaskModal({
  task,
  goals,
  onClose,
  onSave,
}: {
  task: Task | null;
  goals: Goal[];
  onClose: () => void;
  onSave: (text: string, goalId: string | null, week: string) => void;
}) {
  const [text, setText] = useState('');
  const [goalId, setGoalId] = useState('');
  const [weekDate, setWeekDate] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const textRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!task) return;
    setText(task.text);
    setGoalId(task.goalId || '');
    setWeekDate(task.week);
    setErrors({});
    requestAnimationFrame(() => textRef.current?.select());
  }, [task]);

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const res = Logic.validateTaskText(text);
    const weekOk = Logic.isValidISODate(weekDate);
    if (!res.ok || !weekOk) {
      setErrors({
        text: res.ok ? '' : res.error,
        week: weekOk ? '' : 'Pick a date.',
      });
      return;
    }
    onSave(res.value, goalId || null, Logic.weekStart(weekDate));
  };

  return (
    <Modal open={!!task} onClose={onClose} initialFocusRef={textRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">Edit task</h2>
        <div className="field">
          <label htmlFor="f-text">Task</label>
          <input
            ref={textRef}
            id="f-text"
            name="text"
            type="text"
            maxLength={Logic.TASK_MAX}
            autoComplete="off"
            value={text}
            className={errors.text ? 'invalid' : undefined}
            aria-invalid={errors.text ? 'true' : 'false'}
            onChange={(e) => {
              setText(e.target.value);
              setErrors((prev) => ({ ...prev, text: '' }));
            }}
          />
          <p className="field-error">{errors.text || ''}</p>
        </div>
        <div className="field">
          <label htmlFor="f-goal">Goal</label>
          <select id="f-goal" name="goal" value={goalId} onChange={(e) => setGoalId(e.target.value)}>
            <option value="">No goal</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-week">Week starting</label>
          <input
            id="f-week"
            name="week"
            type="date"
            value={weekDate}
            className={errors.week ? 'invalid' : undefined}
            aria-invalid={errors.week ? 'true' : 'false'}
            onChange={(e) => {
              setWeekDate(e.target.value);
              setErrors((prev) => ({ ...prev, week: '' }));
            }}
          />
          <p className="field-error">{errors.week || ''}</p>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
