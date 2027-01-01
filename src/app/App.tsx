import React, { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import * as StudyTimer from '../shared/study-timer';
import type { StudyData } from '../shared/types';
import { GoalsLogView } from './components/GoalsLogView';
import { GroupsView } from './components/GroupsView';
import { ConfirmDialog, EntryModal, InfoDialog } from './components/Modal';
import { PracticeView } from './components/PracticeView';
import { ScheduleView } from './components/ScheduleView';
import { TasksView } from './components/TasksView';
import { plural, useStudyTracker, type GlobalView } from './hooks/useStudyTracker';

const GLOBAL_TABS: ReadonlyArray<{ id: GlobalView; label: string; panelId: string }> = [
  { id: 'schedule', label: 'Schedule', panelId: 'view-schedule' },
  { id: 'goals-log', label: 'Goals & Log', panelId: 'view-goals-log' },
  { id: 'practice', label: 'Practice', panelId: 'view-practice' },
  { id: 'tasks', label: 'Tasks', panelId: 'view-tasks' },
  { id: 'groups', label: 'Groups', panelId: 'view-groups' },
];

function describeData(d: StudyData): string {
  const entries = `${d.entries.length} ${d.entries.length === 1 ? 'entry' : 'entries'}`;
  const plans = plural((d.schedules || []).length, 'plan');
  return `${plural(d.goals.length, 'goal')}, ${entries}, ${plural(d.problems.length, 'solve')} and ${plans}`;
}

export function App() {
  const tracker = useStudyTracker();
  const {
    data,
    catalog,
    dataPath,
    loadNotice,
    clearLoadNotice,
    today,
    view,
    scheduleSubTab,
    setScheduleSubTab,
    goalsLogSubTab,
    setGoalsLogSubTab,
    practiceSubTab,
    setPracticeSubTab,
    navigateTo,
    theme,
    toggleTheme,
    toasts,
    removeToast,
    showToast,
    refreshingCatalog,
    study,
    inFlightTimerSavesRef,
    entryModal,
    closeEntryModal,
    openEntryModal,
    submitEntryModal,
    commitData,
  } = tracker;

  const [pendingImport, setPendingImport] = useState<StudyData | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const timer = study.timer;
  const pillVisible = timer && timer.status !== 'idle';
  const pillTotal = pillVisible ? StudyTimer.todayTotalSeconds(timer, Date.now()) : 0;

  const handleImportClick = async () => {
    const res = await tracker.importDataFile();
    if (!res || 'canceled' in res) return;
    if (!res.ok) {
      setImportError(res.error);
      return;
    }
    setPendingImport(res.data);
  };

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-name">Study Tracker</span>
        </div>

        <nav className="seg" role="tablist" aria-label="View">
          {GLOBAL_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-controls={t.panelId}
              aria-selected={view === t.id}
              data-view={t.id}
              onClick={() => navigateTo(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="topbar-spacer">
          <button
            type="button"
            id="topbar-timer-pill"
            className={`topbar-timer${pillVisible ? ` ${timer.status}` : ''}`}
            hidden={!pillVisible}
            title="Open Group Study Timer"
            onClick={() => navigateTo('groups')}
          >
            {pillVisible ? (
              <>
                <span className="topbar-timer-dot" aria-hidden="true" />
                <span className="topbar-timer-clock num">
                  {StudyTimer.formatClockHMS(pillTotal)}
                </span>
                {timer.status === 'break' ? (
                  <span className="topbar-timer-tag">Break</span>
                ) : null}
              </>
            ) : null}
          </button>

          <button
            type="button"
            id="theme-toggle-btn"
            className="icon-btn"
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={toggleTheme}
          >
            {theme === 'dark' ? (
              <Sun size={16} aria-hidden="true" />
            ) : (
              <Moon size={16} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm widget-btn"
            id="widget-btn"
            title="Open a small window with today's plan that stays on your desktop"
            onClick={() => void window.api?.openWidget?.()}
          >
            <span className="widget-btn-prefix">Today </span>widget
          </button>
        </div>
      </header>

      <main className="main">
        {view === 'schedule' ? (
          <ScheduleView
            subTab={scheduleSubTab}
            onSubTabChange={setScheduleSubTab}
            data={data}
            today={today}
            onCommitData={commitData}
            onToast={showToast}
          />
        ) : null}

        {view === 'goals-log' ? (
          <GoalsLogView
            subTab={goalsLogSubTab}
            onSubTabChange={setGoalsLogSubTab}
            data={data}
            catalog={catalog}
            today={today}
            onAddGoal={tracker.addGoal}
            onRenameGoal={tracker.renameGoal}
            onToggleArchiveGoal={tracker.toggleArchiveGoal}
            onDeleteGoal={tracker.deleteGoal}
            onAddSubgoal={tracker.addSubgoal}
            onRenameSubgoal={tracker.renameSubgoal}
            onDeleteSubgoal={tracker.deleteSubgoal}
            onSetTrackLink={tracker.setTrackLink}
            onOpenEntryModal={openEntryModal}
            onDeleteEntry={tracker.deleteEntry}
            onSaveProblem={tracker.saveProblem}
            onDeleteProblem={tracker.deleteProblem}
            onOpenTrack={(trackId) => navigateTo('practice', trackId)}
          />
        ) : null}

        {view === 'practice' ? (
          <PracticeView
            subTab={practiceSubTab}
            onSubTabChange={setPracticeSubTab}
            data={data}
            catalog={catalog}
            refreshingCatalog={refreshingCatalog}
            today={today}
            onSaveProblem={tracker.saveProblem}
            onDeleteProblem={tracker.deleteProblem}
            onUpdateLimit={tracker.updateLimit}
            onRefreshCatalog={tracker.refreshCatalog}
            onToast={showToast}
          />
        ) : null}

        {view === 'tasks' ? (
          <TasksView
            data={data}
            today={today}
            onCommitData={commitData}
            onToast={showToast}
          />
        ) : null}

        {view === 'groups' ? (
          <GroupsView
            study={study}
            goals={data.goals}
            hasInFlightSaves={inFlightTimerSavesRef.current > 0}
            boardMode={tracker.groupsBoardMode}
            onBoardModeChange={tracker.changeGroupsBoardMode}
            weekStart={tracker.weeklyWeekStart}
            onWeekChange={tracker.changeWeeklyWeekStart}
            onStart={tracker.startStudy}
            onPause={tracker.pauseStudy}
            onResume={tracker.resumeStudy}
            onStop={tracker.stopStudy}
            subjectDraft={tracker.subjectDraft}
            onSubjectFocus={tracker.handleSubjectFocus}
            onSubjectChange={tracker.handleSubjectChange}
            onLogSession={tracker.logStudySession}
            onEditSession={tracker.editStudySession}
            onDeleteSession={tracker.deleteStudySession}
            onSelectGroup={tracker.selectStudyGroup}
            onRefreshBoard={() => void tracker.refreshActiveBoard()}
            onRefreshWeeklyBoard={() => void tracker.refreshWeeklyBoard()}
            onCreateGroup={tracker.createGroup}
            onJoinGroup={tracker.joinGroup}
            onLeaveGroup={tracker.leaveGroup}
            onUpdateDisplayName={tracker.updateDisplayName}
            onToast={showToast}
          />
        ) : null}
      </main>

      <footer className="footer">
        <div className="footer-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            id="export-btn"
            onClick={() => void tracker.exportData()}
          >
            Export data
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            id="import-btn"
            onClick={() => void handleImportClick()}
          >
            Import data
          </button>
        </div>
        <button
          type="button"
          className="data-path"
          id="data-path"
          title="Show in folder"
          onClick={() => void window.api?.revealDataFile?.()}
        >
          {dataPath ? `Data: ${dataPath}` : ''}
        </button>
      </footer>

      <EntryModal
        open={!!entryModal}
        goals={data.goals}
        today={today}
        goalId={entryModal?.goalId}
        subgoalId={entryModal?.subgoalId}
        date={entryModal?.date}
        entry={entryModal?.entry}
        initialHours={entryModal?.initialHours}
        initialDescription={entryModal?.initialDescription}
        onClose={closeEntryModal}
        onSubmit={submitEntryModal}
      />

      <ConfirmDialog
        open={!!pendingImport}
        title="Replace all your data?"
        message={
          pendingImport
            ? `The file has ${describeData(pendingImport)}. It will replace your current ${describeData(data)}.`
            : ''
        }
        confirmLabel="Replace data"
        danger
        onCancel={() => setPendingImport(null)}
        onConfirm={() => {
          if (pendingImport) tracker.applyImportedData(pendingImport);
          setPendingImport(null);
        }}
      />

      <InfoDialog
        open={!!importError}
        title="Couldn't import that file"
        message={importError || ''}
        onClose={() => setImportError(null)}
      />

      <InfoDialog
        open={!!loadNotice}
        title={
          loadNotice?.kind === 'corrupt'
            ? "Your data file couldn't be read"
            : "Your data file couldn't be opened"
        }
        message={
          loadNotice ? (
            loadNotice.kind === 'corrupt' ? (
              <>
                {loadNotice.message}
                <br />
                <br />
                The old file was kept at <strong>{loadNotice.path}</strong> and the app has started
                with empty data. If you have an export, use Import data to restore it.
              </>
            ) : (
              <>
                {loadNotice.message}
                <br />
                <br />
                Saving is turned off for this session so the file at{' '}
                <strong>{loadNotice.path}</strong> isn&apos;t overwritten. Close the app and check
                the file.
              </>
            )
          ) : (
            ''
          )
        }
        onClose={clearLoadNotice}
      />

      <div id="toasts" className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast${t.kind ? ` ${t.kind}` : ''}${t.actionLabel ? ' toast-interactive' : ''}`}
          >
            <span>{t.message}</span>
            {t.actionLabel && t.onAction ? (
              <button
                type="button"
                className="toast-btn"
                onClick={() => {
                  removeToast(t.id);
                  t.onAction!();
                }}
              >
                {t.actionLabel}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </>
  );
}

export default App;
