import React, { useEffect, useRef, useState } from 'react';
import * as Logic from '../../shared/logic';
import type { Entry, Goal } from '../../shared/types';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  className?: string;
}

// Accessible <dialog> wrapper safe for both Chromium and jsdom environments.
export function Modal({ open, onClose, children, initialFocusRef, className }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          try {
            dialog.showModal();
          } catch {
            dialog.setAttribute('open', '');
          }
        } else {
          dialog.setAttribute('open', '');
        }
      }
      const focusTarget =
        initialFocusRef?.current ||
        dialog.querySelector<HTMLElement>('input, textarea, select, button.btn-primary, button.btn-danger');
      focusTarget?.focus();
    } else if (dialog.open || dialog.hasAttribute('open')) {
      if (typeof dialog.close === 'function') {
        try {
          dialog.close();
        } catch {
          dialog.removeAttribute('open');
        }
      } else {
        dialog.removeAttribute('open');
      }
      const prev = returnFocusRef.current;
      returnFocusRef.current = null;
      if (prev && document.contains(prev)) prev.focus();
    }
  }, [open, initialFocusRef]);

  const handleCancel = (ev: React.SyntheticEvent<HTMLDialogElement>) => {
    ev.preventDefault();
    onClose();
  };

  const handleMouseDown = (ev: React.MouseEvent<HTMLDialogElement>) => {
    if (ev.target === dialogRef.current) onClose();
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLDialogElement>) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      onClose();
      return;
    }
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      const form = dialogRef.current?.querySelector('form');
      if (form) {
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={className ? `modal ${className}` : 'modal'}
      aria-labelledby="modal-title"
      onCancel={handleCancel}
      onMouseDown={handleMouseDown}
      onKeyDown={handleKeyDown}
    >
      {open ? children : null}
    </dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const submitRef = useRef<HTMLButtonElement>(null);

  return (
    <Modal open={open} onClose={onCancel} initialFocusRef={submitRef}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          onConfirm();
        }}
      >
        <h2 id="modal-title">{title}</h2>
        <p className="modal-text">{message}</p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            ref={submitRef}
            type="submit"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export interface InfoDialogProps {
  open: boolean;
  title: string;
  message: React.ReactNode;
  onClose: () => void;
}

export function InfoDialog({ open, title, message, onClose }: InfoDialogProps) {
  const okRef = useRef<HTMLButtonElement>(null);

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={okRef}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          onClose();
        }}
      >
        <h2 id="modal-title">{title}</h2>
        <p className="modal-text">{message}</p>
        <div className="modal-actions">
          <button ref={okRef} type="submit" className="btn btn-primary">
            OK
          </button>
        </div>
      </form>
    </Modal>
  );
}

export interface EntryModalSubmit {
  goalId: string;
  subgoalId: string | null;
  date: string;
  hours: number;
  description: string;
}

export interface EntryModalProps {
  open: boolean;
  goals: Goal[];
  today: string;
  goalId?: string | null;
  subgoalId?: string | null;
  date?: string;
  entry?: Entry | null;
  initialHours?: number | string;
  initialDescription?: string;
  onClose: () => void;
  onSubmit: (values: EntryModalSubmit) => void;
}

// Shared modal for logging or editing study hour entries.
export function EntryModal({
  open,
  goals,
  today,
  goalId = null,
  subgoalId = null,
  date,
  entry = null,
  initialHours = '',
  initialDescription = '',
  onClose,
  onSubmit,
}: EntryModalProps) {
  const editing = !!entry;
  const fixedGoal = editing ? null : goalId ? goals.find((g) => g.id === goalId) || null : null;
  const selectedGoalInit = editing ? entry.goalId : goalId || goals.find((g) => !g.archived)?.id || goals[0]?.id || '';
  const hasPrefillHours = !editing && initialHours !== '' && initialHours != null;

  const [pickedGoalId, setPickedGoalId] = useState(selectedGoalInit);
  const [pickedSubId, setPickedSubId] = useState<string>(editing ? entry.subgoalId || '' : subgoalId || '');
  const [entryDate, setEntryDate] = useState(editing ? entry.date : date || today);
  const [hoursVal, setHoursVal] = useState(
    editing ? String(entry.hours) : hasPrefillHours ? String(initialHours) : ''
  );
  const [descVal, setDescVal] = useState(editing ? entry.description : initialDescription || '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const goalRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const hoursRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    const initGoal = editing
      ? entry.goalId
      : goalId || goals.find((g) => !g.archived)?.id || goals[0]?.id || '';
    setPickedGoalId(initGoal);
    setPickedSubId(editing ? entry.subgoalId || '' : subgoalId || '');
    setEntryDate(editing ? entry.date : date || today);
    setHoursVal(editing ? String(entry.hours) : hasPrefillHours ? String(initialHours) : '');
    setDescVal(editing ? entry.description : initialDescription || '');
    setErrors({});
  }, [open, editing, entry, goalId, subgoalId, date, today, hasPrefillHours, initialHours, initialDescription, goals]);

  const activeGoal = fixedGoal || goals.find((g) => g.id === pickedGoalId) || null;
  const subgoals = activeGoal?.subgoals || [];
  const hasSubgoals = subgoals.length > 0;
  const activeSubId = hasSubgoals && pickedSubId ? pickedSubId : null;
  const presetSubObj = fixedGoal && pickedSubId ? fixedGoal.subgoals.find((s) => s.id === pickedSubId) || null : null;
  const pickableGoals = goals.filter((g) => !g.archived || g.id === (editing ? entry?.goalId : pickedGoalId));

  const initialFocusRef = editing ? descRef : hasPrefillHours && !fixedGoal ? goalRef : hoursRef;

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const res = Logic.validateEntry({
      date: entryDate,
      hours: hoursVal,
      description: descVal,
      subgoalId: activeSubId,
    });
    setErrors(res.errors);
    if (!res.ok) {
      if (res.errors.date) dateRef.current?.focus();
      else if (res.errors.hours) hoursRef.current?.focus();
      else if (res.errors.description) descRef.current?.focus();
      return;
    }
    if (!activeGoal) return;
    onSubmit({
      goalId: activeGoal.id,
      subgoalId: res.value.subgoalId,
      date: res.value.date,
      hours: res.value.hours,
      description: res.value.description,
    });
  };

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={initialFocusRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">{editing ? 'Edit entry' : 'Log hours'}</h2>
        {fixedGoal ? (
          <p className="modal-sub">
            {fixedGoal.name}
            {presetSubObj ? `, ${presetSubObj.name}` : ''}
          </p>
        ) : null}

        {!fixedGoal ? (
          <div className="field">
            <label htmlFor="f-goal">Goal</label>
            <select
              ref={goalRef}
              id="f-goal"
              name="goal"
              value={pickedGoalId}
              onChange={(e) => {
                setPickedGoalId(e.target.value);
                setPickedSubId('');
              }}
            >
              {pickableGoals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="field" id="f-sub-field" hidden={!hasSubgoals}>
          <label htmlFor="f-sub">Sub-goal</label>
          <select
            id="f-sub"
            name="subgoal"
            value={pickedSubId}
            onChange={(e) => {
              const nextSub = e.target.value;
              setPickedSubId(nextSub);
              if (nextSub) setErrors((prev) => ({ ...prev, description: '' }));
            }}
          >
            <option value="">None, log to the goal itself</option>
            {subgoals.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="f-date">Date</label>
            <input
              ref={dateRef}
              id="f-date"
              name="date"
              type="date"
              value={entryDate}
              className={errors.date ? 'invalid' : undefined}
              aria-invalid={errors.date ? 'true' : 'false'}
              onChange={(e) => {
                setEntryDate(e.target.value);
                setErrors((prev) => ({ ...prev, date: '' }));
              }}
              required
            />
            <p className="field-error" data-error-for="date">
              {errors.date || ''}
            </p>
          </div>

          <div className="field">
            <label htmlFor="f-hours">Hours</label>
            <input
              ref={hoursRef}
              id="f-hours"
              name="hours"
              type="number"
              inputMode="decimal"
              step={hasPrefillHours ? '0.01' : '0.25'}
              min={hasPrefillHours ? '0.01' : '0.25'}
              max="24"
              value={hoursVal}
              placeholder="e.g. 1.5"
              className={errors.hours ? 'invalid' : undefined}
              aria-invalid={errors.hours ? 'true' : 'false'}
              onChange={(e) => {
                setHoursVal(e.target.value);
                setErrors((prev) => ({ ...prev, hours: '' }));
              }}
              required
            />
            <p className="field-error" data-error-for="hours">
              {errors.hours || ''}
            </p>
          </div>
        </div>

        <div className="field">
          <label htmlFor="f-desc">
            What did you do?{' '}
            <span className="optional" id="f-desc-optional" hidden={!activeSubId}>
              Optional
            </span>
          </label>
          <textarea
            ref={descRef}
            id="f-desc"
            name="description"
            rows={4}
            value={descVal}
            placeholder={activeSubId ? 'Add a note if you like' : 'What did you actually do?'}
            className={errors.description ? 'invalid' : undefined}
            aria-invalid={errors.description ? 'true' : 'false'}
            onChange={(e) => {
              setDescVal(e.target.value);
              setErrors((prev) => ({ ...prev, description: '' }));
            }}
          />
          <p className="field-error" data-error-for="description">
            {errors.description || ''}
          </p>
        </div>

        <div className="modal-actions">
          <span className="hint">
            <kbd>Ctrl</kbd> + <kbd>Enter</kbd> to save
          </span>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            {editing ? 'Save changes' : 'Save entry'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
