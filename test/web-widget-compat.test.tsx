import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as L from '../src/shared/logic';
import * as ST from '../src/shared/study-timer';
import type { PublicStudyState, StudyData, WindowApi } from '../src/shared/types';
import { WidgetApp } from '../src/widget/WidgetApp';

const ROOT = path.resolve(__dirname, '..');

function readRepoFile(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function makeStudyState(overrides: Partial<PublicStudyState> = {}): PublicStudyState {
  const nowMs = Date.now();
  return {
    version: 1,
    profile: { userId: 'u1', displayName: 'Aaditya' },
    timer: ST.emptyTimer(nowMs),
    activeGroupId: null,
    groups: [],
    supabaseConfigured: true,
    lastSyncedAt: null,
    pendingSync: false,
    syncStatus: 'idle',
    syncError: null,
    ...overrides,
  };
}

describe('web & widget compatibility', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('web/index.html, src/widget.html, and scripts/build-web.js preserve web/phone invariants', () => {
    const webHtml = readRepoFile('web/index.html');
    expect(webHtml).toContain('<body class="phone">');
    expect(webHtml).toContain('<div id="widget-root"></div>');
    expect(webHtml).toContain("default-src 'self'");
    expect(webHtml).toContain("script-src 'self'");
    expect(webHtml).toContain('widget.css');
    expect(webHtml).toContain('mobile.css');
    expect(webHtml).toContain('capacitor.js');
    expect(webHtml).toContain('web-api.js');
    expect(webHtml).toContain('widget.js');

    // Order of scripts/stylesheets
    expect(webHtml.indexOf('widget.css')).toBeLessThan(webHtml.indexOf('mobile.css'));
    expect(webHtml.indexOf('capacitor.js')).toBeLessThan(webHtml.indexOf('web-api.js'));
    expect(webHtml.indexOf('web-api.js')).toBeLessThan(webHtml.indexOf('widget.js'));

    // Desktop-only elements & legacy logic.js must be absent
    expect(webHtml).not.toContain('lock-btn');
    expect(webHtml).not.toContain('widget-timer');
    expect(webHtml).not.toContain('study-timer.js');
    expect(webHtml).not.toContain('logic.js');

    const widgetHtml = readRepoFile('src/widget.html');
    expect(widgetHtml).toContain('<div id="widget-root"></div>');
    expect(widgetHtml).toContain('widget.css');
    expect(widgetHtml).toContain('widget.js');

    const buildWeb = readRepoFile('scripts/build-web.js');
    expect(buildWeb).toContain('web-api.ts');
    expect(buildWeb).toContain('widget.js');
    expect(buildWeb).toContain('widget.css');
    expect(buildWeb).toContain('seed.json');
  });

  it('web/web-api.ts initializes window.api in web mode and WidgetApp omits desktop-only controls', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));

    // Importing web/web-api.ts populates window.api
    await import('../web/web-api');
    expect(window.api.platform).toBe('web');
    expect(await window.api.studyLoad()).toBeNull();
    expect(await window.api.studySaveTimer(ST.emptyTimer())).toEqual({ ok: true });
    expect(typeof window.api.onDataChanged(() => {})).toBe('function');
    expect(typeof window.api.onStudyChanged(() => {})).toBe('function');

    // Corrupt localStorage recovery preserves backup under study-tracker-data-corrupt-*
    localStorage.setItem('study-tracker-data', '{not-valid-json');
    const corruptLoad = await window.api.loadData();
    expect(corruptLoad.notice?.kind).toBe('corrupt');
    const backupKey = Object.keys(localStorage).find((k) => k.startsWith('study-tracker-data-corrupt-'));
    expect(backupKey).toBeTruthy();

    // Save valid data and render WidgetApp in web mode
    const seedData: StudyData = {
      ...L.emptyData(),
      goals: [{ id: 'g1', name: 'Algorithms', createdAt: '2026-10-14', archived: false, subgoals: [], linkedTracks: [] }],
      tasks: [{ id: 't1', text: 'Practice DP', goalId: 'g1', week: L.weekStart(L.todayLocal()), done: false, doneAt: '', createdAt: '1' }],
    };
    expect(await window.api.saveData(seedData)).toEqual({ ok: true });

    render(<WidgetApp />);
    await waitFor(() => expect(document.getElementById('day')?.textContent).toBeTruthy());

    // Desktop-only controls must be absent in web mode
    expect(document.getElementById('lock-btn')).toBeNull();
    expect(document.getElementById('lockbar')).toBeNull();
    expect(document.getElementById('running-apps')).toBeNull();
    expect(document.getElementById('widget-timer')).toBeNull();
    expect(document.querySelector('[data-action="open-app"]')).toBeNull();
    expect(document.querySelector('[data-action="close"]')).toBeNull();

    // Menu omits desktop-only pin and login items
    fireEvent.click(document.getElementById('menu-btn')!);
    const menu = document.getElementById('menu')!;
    expect(menu.hidden).toBe(false);
    expect(menu.querySelector('[data-action="pin"]')).toBeNull();
    expect(menu.querySelector('[data-action="login"]')).toBeNull();
    expect(menu.querySelector('[data-action="today"]')).not.toBeNull();

    // Switching mode persists in localStorage under study-tracker-widget-mode
    fireEvent.click(document.getElementById('mode-btn')!);
    await waitFor(() => expect(localStorage.getItem('study-tracker-widget-mode')).toBe('tasks'));
    expect(screen.getByText('Practice DP')).toBeInTheDocument();
  });

  it('WidgetApp omits Focus Lock controls on darwin while keeping #widget-timer active', async () => {
    const nowMs = Date.now();
    const activeTimer = ST.startTimer(ST.emptyTimer(nowMs), { subject: 'Algorithms' }, nowMs - 15_000);
    const api: WindowApi = {
      platform: 'darwin',
      loadData: vi.fn(async () => ({ data: L.emptyData(), notice: null, path: null })),
      saveData: vi.fn(async () => ({ ok: true as const })),
      onDataChanged: vi.fn(() => () => {}),
      widgetState: vi.fn(async () => ({
        mode: 'today' as const,
        pinned: false,
        loginAvailable: false,
        openAtLogin: false,
      })),
      lockState: vi.fn(async () => ({
        active: false,
        until: null,
        apps: [],
        now: nowMs,
        supported: false,
      })),
      studyLoad: vi.fn(async () => makeStudyState({ timer: activeTimer })),
      studySaveTimer: vi.fn(async (t) => ({ ok: true, state: makeStudyState({ timer: t }) })),
      onLockChanged: vi.fn(() => () => {}),
      onStudyChanged: vi.fn(() => () => {}),
    };
    window.api = api;

    render(<WidgetApp />);

    await waitFor(() => expect(document.getElementById('wt-clock')).not.toBeNull());

    // Focus Lock controls are omitted on darwin
    expect(document.getElementById('lock-btn')).toBeNull();
    expect(document.getElementById('lockbar')).toBeNull();
    expect(document.getElementById('running-apps')).toBeNull();

    // #widget-timer is active with clock + Pause/Stop actions
    const wtBar = document.getElementById('widget-timer')!;
    expect(wtBar.hidden).toBe(false);
    expect(document.getElementById('wt-clock')?.textContent).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(document.getElementById('wt-actions')?.dataset.status).toBe('studying');
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  it('WidgetApp enables Focus Lock on win32 when supported: true and hides when supported: false', async () => {
    const nowMs = Date.now();
    const winSupportedApi: WindowApi = {
      platform: 'win32',
      loadData: vi.fn(async () => ({ data: L.emptyData(), notice: null, path: null })),
      saveData: vi.fn(async () => ({ ok: true as const })),
      onDataChanged: vi.fn(() => () => {}),
      widgetState: vi.fn(async () => ({
        mode: 'today' as const,
        pinned: false,
        loginAvailable: true,
        openAtLogin: false,
      })),
      lockState: vi.fn(async () => ({
        active: false,
        until: null,
        apps: ['discord.exe'],
        now: nowMs,
        supported: true,
      })),
      runningApps: vi.fn(async () => ['discord.exe', 'chrome.exe']),
      studyLoad: vi.fn(async () => makeStudyState()),
      studySaveTimer: vi.fn(async (t) => ({ ok: true, state: makeStudyState({ timer: t }) })),
      onLockChanged: vi.fn(() => () => {}),
      onStudyChanged: vi.fn(() => () => {}),
    };
    window.api = winSupportedApi;

    render(<WidgetApp />);

    await waitFor(() => expect(winSupportedApi.lockState).toHaveBeenCalled());
    const lockBtn = document.getElementById('lock-btn');
    expect(lockBtn).not.toBeNull();
    expect(document.getElementById('lockbar')).not.toBeNull();
    expect(document.getElementById('running-apps')).not.toBeNull();

    // Clicking #lock-btn opens the Focus Lock panel and fetches running apps
    fireEvent.click(lockBtn!);
    await waitFor(() => expect(winSupportedApi.runningApps).toHaveBeenCalled());
    expect(screen.getByText('discord')).toBeInTheDocument();

    cleanup();

    // When lockState() reports supported: false (e.g. omitted platform or unsupported host), Focus Lock is hidden
    const unsupportedApi: WindowApi = {
      ...winSupportedApi,
      platform: undefined as unknown as string,
      lockState: vi.fn(async () => ({
        active: false,
        until: null,
        apps: [],
        now: nowMs,
        supported: false,
      })),
    };
    window.api = unsupportedApi;

    render(<WidgetApp />);
    await waitFor(() => expect(unsupportedApi.lockState).toHaveBeenCalled());
    await waitFor(() => expect(document.getElementById('lock-btn')).toBeNull());
    expect(document.getElementById('lockbar')).toBeNull();
  });
});
