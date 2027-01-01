import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Pencil, Trash2 } from 'lucide-react';
import * as Logic from '../../shared/logic';
import type {
  Catalog,
  CatalogItem,
  LeetCodeCatalogItem,
  LevelId,
  Problem,
  StudyData,
  Track,
  TrackId,
} from '../../shared/types';
import { plural } from '../hooks/useStudyTracker';
import { ConfirmDialog, Modal } from './Modal';

const SOLVE_LIMIT = 25;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function levelClass(trackId: TrackId, levelId: string): string {
  return `lv-${trackId}-${levelId}`;
}

function shortDate(iso: string): string {
  const d = Logic.parseISODate(iso);
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}

// 4 domain-specific difficulty marker shapes (circle, square, diamond, triangle).
function ShapeSvgElement({
  index,
  cx,
  cy,
  r,
  className,
  fill,
}: {
  index: number;
  cx: number;
  cy: number;
  r: number;
  className?: string;
  fill?: string;
}) {
  switch (index % 4) {
    case 0:
      return <circle cx={cx} cy={cy} r={r} className={className} fill={fill} />;
    case 1: {
      const s = r * 0.9;
      return (
        <rect
          x={cx - s}
          y={cy - s}
          width={2 * s}
          height={2 * s}
          rx={1.5}
          className={className}
          fill={fill}
        />
      );
    }
    case 2: {
      const s = r * 1.25;
      return (
        <path
          d={`M${cx} ${cy - s}L${cx + s} ${cy}L${cx} ${cy + s}L${cx - s} ${cy}Z`}
          className={className}
          fill={fill}
        />
      );
    }
    default: {
      const s = r * 1.2;
      return (
        <path
          d={`M${cx} ${cy - s}L${cx + s} ${cy + s * 0.75}L${cx - s} ${cy + s * 0.75}Z`}
          className={className}
          fill={fill}
        />
      );
    }
  }
}

export function DifficultyShape({
  index,
  trackId,
  levelId,
}: {
  index: number;
  trackId: TrackId;
  levelId: string;
}) {
  return (
    <svg className={levelClass(trackId, levelId)} viewBox="0 0 12 12" aria-hidden="true">
      <ShapeSvgElement index={index} cx={6} cy={6} r={4.6} />
    </svg>
  );
}

export interface PracticeViewProps {
  subTab: TrackId;
  onSubTabChange: (track: TrackId) => void;
  data: StudyData;
  catalog: Catalog | null;
  refreshingCatalog: boolean;
  today: string;
  onSaveProblem: (
    trackId: TrackId,
    values: { name: string; levelId: LevelId; minutes: number; date: string; url: string },
    editingProblem?: Problem | null
  ) => void;
  onDeleteProblem: (problemId: string) => void;
  onUpdateLimit: (trackId: TrackId, levelId: string, minutes: number) => void;
  onRefreshCatalog: () => void;
  onToast: (message: string, kind?: 'error') => void;
}

export function PracticeView({
  subTab,
  onSubTabChange,
  data,
  catalog,
  refreshingCatalog,
  today,
  onSaveProblem,
  onDeleteProblem,
  onUpdateLimit,
  onRefreshCatalog,
  onToast,
}: PracticeViewProps) {
  const track = Logic.getTrack(subTab)!;
  const [expandedTracks, setExpandedTracks] = useState<Record<string, boolean>>({});
  const [lastLevel, setLastLevel] = useState<Record<string, LevelId>>({});
  const [solveModal, setSolveModal] = useState<{ open: boolean; problem: Problem | null }>({
    open: false,
    problem: null,
  });
  const [confirmDelete, setConfirmDelete] = useState<Problem | null>(null);

  const [tip, setTip] = useState<{
    problem: Problem;
    x: number;
    y: number;
  } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipPos, setTipPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  const ownProblems = useMemo(
    () => data.problems.filter((p) => p.trackId === subTab),
    [data.problems, subTab]
  );
  const stats = useMemo(
    () => Logic.trackStats(data.problems, subTab, data.limits),
    [data.problems, subTab, data.limits]
  );
  const sorted = useMemo(() => Logic.sortEntries(ownProblems), [ownProblems]);
  const chronological = useMemo(() => Logic.chronological(ownProblems), [ownProblems]);

  const expanded = !!expandedTracks[subTab];
  const shownSolves = expanded ? sorted : sorted.slice(0, SOLVE_LIMIT);
  const pct = stats.count ? Math.round((stats.within / stats.count) * 100) : 0;

  // Hide chart tooltip on scroll or track switch.
  useEffect(() => {
    setTip(null);
  }, [subTab]);

  useEffect(() => {
    const main = document.querySelector('.main');
    if (!main) return;
    const hide = () => setTip(null);
    main.addEventListener('scroll', hide, { passive: true });
    return () => main.removeEventListener('scroll', hide);
  }, []);

  useEffect(() => {
    if (!tip || !tipRef.current) return;
    const r = tipRef.current.getBoundingClientRect();
    let left = tip.x + 14;
    let top = tip.y - r.height - 10;
    if (left + r.width > window.innerWidth - 8) left = tip.x - r.width - 14;
    if (top < 8) top = tip.y + 16;
    setTipPos({ left: Math.max(8, left), top });
  }, [tip]);

  const catalogList = catalog ? catalog[subTab] || [] : [];

  return (
    <section id="view-practice" className="view" role="tabpanel" aria-labelledby="tab-practice">
      <div className="sub-tabs-bar">
        <div className="sub-seg" role="tablist" aria-label="Practice track">
          <button
            type="button"
            role="tab"
            id="subtab-practice-leetcode"
            aria-selected={subTab === 'leetcode'}
            onClick={() => onSubTabChange('leetcode')}
          >
            LeetCode
          </button>
          <button
            type="button"
            role="tab"
            id="subtab-practice-usaco"
            aria-selected={subTab === 'usaco'}
            onClick={() => onSubTabChange('usaco')}
          >
            USACO
          </button>
        </div>
      </div>

      <div className="container container-wide">
        <div className="practice-head">
          <div>
            <h2>{track.name}</h2>
            <p>
              {stats.count
                ? `${plural(stats.count, 'solve')}, ${stats.within} within limit (${pct}%)`
                : 'Log each problem you solve and how long it took.'}
            </p>
            <p className="catalog-line">
              {catalogList.length
                ? `Problem list: ${catalogList.length.toLocaleString('en-AU')} ${track.name} problems, updated ${Logic.formatDateLong(Logic.toISODate(new Date(catalog!.fetchedAt)))}.`
                : 'Problem list not available.'}{' '}
              <button
                type="button"
                className="link-btn"
                disabled={refreshingCatalog}
                onClick={onRefreshCatalog}
              >
                {refreshingCatalog ? 'Refreshing…' : 'Refresh list'}
              </button>
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setSolveModal({ open: true, problem: null })}
          >
            Log a solve
          </button>
        </div>

        <div className="levels">
          {track.levels.map((lvl, idx) => (
            <LevelCard
              key={`${subTab}-${lvl.id}`}
              trackId={subTab}
              level={lvl}
              index={idx}
              limit={(data.limits[subTab] as Record<string, number>)[lvl.id]}
              stats={stats.levels[lvl.id]}
              onCommitLimit={(minutes) => onUpdateLimit(subTab, lvl.id, minutes)}
              onErrorToast={(msg) => onToast(msg, 'error')}
            />
          ))}
        </div>

        <div className="chart-card">
          <div className="chart-top">
            <h3 className="chart-title">Minutes per solve</h3>
            <div className="chart-legend" aria-hidden="true">
              {track.levels.map((l, i) => (
                <span key={l.id}>
                  <DifficultyShape index={i} trackId={subTab} levelId={l.id} />
                  {l.name}
                </span>
              ))}
              <span>
                <i className="key-line" />
                Limit
              </span>
            </div>
          </div>

          <PracticeChart
            track={track}
            solves={chronological}
            trackLimits={data.limits[subTab] as Record<string, number>}
            onShowTip={(problem, x, y) => setTip({ problem, x, y })}
            onHideTip={() => setTip(null)}
            onEditSolve={(problem) => {
              setTip(null);
              setSolveModal({ open: true, problem });
            }}
          />
        </div>

        <h3 className="section-title">Solves</h3>
        {!ownProblems.length ? (
          <div className="empty-state">
            <h2>No {track.name} solves yet</h2>
            <p>
              Click &apos;Log a solve&apos; after each problem. It&apos;ll show up on the chart
              against your limit.
            </p>
          </div>
        ) : (
          <>
            <ul className="solves">
              {shownSolves.map((p) => {
                const limit = Logic.limitFor(data.limits, p);
                const over = p.minutes > limit;
                const level = Logic.getLevel(subTab, p.levelId);
                const idx = track.levels.findIndex((l) => l.id === p.levelId);
                return (
                  <li key={p.id} className="solve">
                    <div className="solve-date num">{Logic.formatDateLong(p.date)}</div>
                    <div className="solve-level">
                      <DifficultyShape index={idx} trackId={subTab} levelId={p.levelId} />
                      {level?.name || p.levelId}
                    </div>
                    <div className="solve-name">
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
                    <div className="solve-time">
                      {over ? (
                        <span className="over-tag">{Logic.formatMinutes(p.minutes - limit)} over</span>
                      ) : null}
                      {Logic.formatMinutes(p.minutes)}
                    </div>
                    <div className="entry-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Edit solve"
                        aria-label="Edit solve"
                        onClick={() => setSolveModal({ open: true, problem: p })}
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Delete solve"
                        aria-label="Delete solve"
                        onClick={() => setConfirmDelete(p)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {ownProblems.length > SOLVE_LIMIT ? (
              <div className="entries-more">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    setExpandedTracks((prev) => ({ ...prev, [subTab]: !prev[subTab] }))
                  }
                >
                  {expanded ? `Show latest ${SOLVE_LIMIT}` : `Show all ${ownProblems.length} solves`}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* Floating chart tooltip */}
      {tip ? (
        <ChartTooltip tipRef={tipRef} problem={tip.problem} limits={data.limits} pos={tipPos} />
      ) : null}

      <SolveModal
        open={solveModal.open}
        trackId={subTab}
        problem={solveModal.problem}
        problems={data.problems}
        limits={data.limits}
        catalogList={catalogList}
        today={today}
        defaultLevel={lastLevel[subTab]}
        onClose={() => setSolveModal({ open: false, problem: null })}
        onSubmit={(values) => {
          setLastLevel((prev) => ({ ...prev, [subTab]: values.levelId }));
          onSaveProblem(subTab, values, solveModal.problem);
          setSolveModal({ open: false, problem: null });
        }}
      />

      <ConfirmDialog
        open={!!confirmDelete}
        title="Delete this solve?"
        message={
          confirmDelete
            ? `${confirmDelete.name}, ${Logic.formatMinutes(confirmDelete.minutes)} on ${Logic.formatDateLong(confirmDelete.date)}.`
            : ''
        }
        confirmLabel="Delete solve"
        danger
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) onDeleteProblem(confirmDelete.id);
          setConfirmDelete(null);
        }}
      />
    </section>
  );
}

function LevelCard({
  trackId,
  level,
  index,
  limit,
  stats,
  onCommitLimit,
  onErrorToast,
}: {
  trackId: TrackId;
  level: { id: LevelId; name: string };
  index: number;
  limit: number;
  stats: { count: number; over: number; median: number };
  onCommitLimit: (minutes: number) => void;
  onErrorToast: (msg: string) => void;
}) {
  const [draft, setDraft] = useState(String(limit));
  useEffect(() => {
    setDraft(String(limit));
  }, [limit]);

  const commit = () => {
    const res = Logic.validateLimit(draft);
    if (!res.ok) {
      setDraft(String(limit));
      onErrorToast(res.error);
      return;
    }
    if (res.value !== limit) onCommitLimit(res.value);
  };

  return (
    <div className="level">
      <div className="level-name">
        <DifficultyShape index={index} trackId={trackId} levelId={level.id} />
        {level.name}
      </div>
      <label className="level-limit">
        Limit
        <input
          type="number"
          min={1}
          max={Logic.MAX_MINUTES}
          step={1}
          inputMode="numeric"
          value={draft}
          aria-label={`${level.name} time limit in minutes`}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        min
      </label>
      <div className="level-sum">
        {stats.count ? (
          <>
            <strong>{plural(stats.count, 'solve')}</strong>, median {Logic.formatMinutes(stats.median)}
            {stats.over ? `, ${stats.over} over` : ''}
          </>
        ) : (
          'No solves yet'
        )}
      </div>
    </div>
  );
}

function PracticeChart({
  track,
  solves,
  trackLimits,
  onShowTip,
  onHideTip,
  onEditSolve,
}: {
  track: Track;
  solves: Problem[];
  trackLimits: Record<string, number>;
  onShowTip: (problem: Problem, x: number, y: number) => void;
  onHideTip: () => void;
  onEditSolve: (problem: Problem) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  const [focusedIdx, setFocusedIdx] = useState<number>(Math.max(0, solves.length - 1));

  useEffect(() => {
    setFocusedIdx(Math.max(0, solves.length - 1));
  }, [solves.length, track.id]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(measure);
      obs.observe(el);
      return () => obs.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  if (!solves.length) {
    return (
      <div ref={hostRef} id="chart-host">
        <div className="chart-empty">
          Your solves will appear here, one dot each,
          <br />
          with a dotted line at each difficulty&apos;s limit.
        </div>
      </div>
    );
  }

  const W = Math.max(width, 420);
  const H = 300;
  const m = { top: 14, right: 104, bottom: 30, left: 40 };
  const pw = W - m.left - m.right;
  const ph = H - m.top - m.bottom;

  const limitValues = track.levels.map((l) => trackLimits[l.id]);
  const scale = Logic.niceScale(Math.max(...solves.map((s) => s.minutes), ...limitValues) * 1.08, 5);
  const y = (v: number) => m.top + ph - (v / scale.max) * ph;
  const pad = Math.min(24, pw / 8);
  const x = (i: number) =>
    solves.length === 1 ? m.left + pw / 2 : m.left + pad + (i / (solves.length - 1)) * (pw - 2 * pad);

  const xIndices =
    solves.length > 2
      ? [...new Set([0, Math.floor((solves.length - 1) / 2), solves.length - 1])]
      : solves.map((_, i) => i);

  const labels = track.levels
    .map((l, i) => ({ l, i, y: y(trackLimits[l.id]), ly: 0 }))
    .sort((a, b) => a.y - b.y);
  const GAP = 14;
  if (labels.length) {
    labels[0].ly = labels[0].y;
    for (let k = 1; k < labels.length; k++) {
      labels[k].ly = Math.max(labels[k].y, labels[k - 1].ly + GAP);
    }
  }

  const handleHitKeyDown = (ev: React.KeyboardEvent<SVGCircleElement>, idx: number, p: Problem) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      onEditSolve(p);
      return;
    }
    const step = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    const nextIdx = idx + step;
    if (nextIdx < 0 || nextIdx >= solves.length) return;
    ev.preventDefault();
    setFocusedIdx(nextIdx);
    const hits = hostRef.current?.querySelectorAll<SVGCircleElement>('.hit');
    hits?.[nextIdx]?.focus();
  };

  return (
    <div ref={hostRef} id="chart-host">
      <svg
        className="chart"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={`Minutes per ${track.name} solve, oldest to newest`}
      >
        {scale.ticks.map((t) => {
          const ty = y(t);
          return (
            <React.Fragment key={t}>
              <line className="grid" x1={m.left} x2={m.left + pw} y1={ty} y2={ty} />
              <text className="axis-text" x={m.left - 8} y={ty + 4} textAnchor="end">
                {t}
              </text>
            </React.Fragment>
          );
        })}

        {xIndices.map((i) => {
          const anchor =
            solves.length === 1
              ? 'middle'
              : i === 0
                ? 'start'
                : i === solves.length - 1
                  ? 'end'
                  : 'middle';
          return (
            <text key={i} className="axis-text" x={x(i)} y={H - 8} textAnchor={anchor}>
              {shortDate(solves[i].date)}
            </text>
          );
        })}

        {labels.map((lab) => (
          <React.Fragment key={lab.l.id}>
            <line
              className={`limit-line ${levelClass(track.id, lab.l.id)}`}
              x1={m.left}
              x2={m.left + pw}
              y1={lab.y}
              y2={lab.y}
            />
            <g transform={`translate(${m.left + pw + 10} ${lab.ly})`}>
              <g className={`limit-shape ${levelClass(track.id, lab.l.id)}`}>
                <ShapeSvgElement index={lab.i} cx={4} cy={0} r={3.6} fill="currentColor" />
              </g>
              <text className="limit-label" x={13} y={4}>
                {lab.l.name} {trackLimits[lab.l.id]}m
              </text>
            </g>
          </React.Fragment>
        ))}

        {solves.map((s, i) => {
          const li = track.levels.findIndex((l) => l.id === s.levelId);
          const over = s.minutes > trackLimits[s.levelId];
          const cx = x(i);
          const cy = y(s.minutes);
          const lvlName = Logic.getLevel(track.id, s.levelId)?.name || s.levelId;
          return (
            <React.Fragment key={s.id}>
              <circle
                className="hit"
                cx={cx}
                cy={cy}
                r={12}
                tabIndex={i === focusedIdx ? 0 : -1}
                role="img"
                aria-label={`${s.name}, ${lvlName}, ${Logic.formatMinutes(s.minutes)}, ${over ? 'over' : 'within'} limit`}
                onPointerOver={(ev) => onShowTip(s, ev.clientX, ev.clientY)}
                onPointerMove={(ev) => onShowTip(s, ev.clientX, ev.clientY)}
                onPointerOut={onHideTip}
                onFocus={(ev) => {
                  const r = ev.currentTarget.getBoundingClientRect();
                  onShowTip(s, r.left + r.width / 2, r.top + r.height / 2);
                }}
                onBlur={onHideTip}
                onClick={() => onEditSolve(s)}
                onKeyDown={(ev) => handleHitKeyDown(ev, i, s)}
              />
              <ShapeSvgElement
                index={li}
                cx={cx}
                cy={cy}
                r={5}
                className={`pt ${levelClass(track.id, s.levelId)}`}
              />
            </React.Fragment>
          );
        })}
      </svg>
    </div>
  );
}

function ChartTooltip({
  tipRef,
  problem,
  limits,
  pos,
}: {
  tipRef: React.RefObject<HTMLDivElement>;
  problem: Problem;
  limits: StudyData['limits'];
  pos: { left: number; top: number };
}) {
  const limit = Logic.limitFor(limits, problem);
  const level = Logic.getLevel(problem.trackId, problem.levelId);
  const diff = problem.minutes - limit;
  const diffText =
    diff > 0
      ? `${Logic.formatMinutes(diff)} over`
      : diff === 0
        ? 'right on it'
        : `${Logic.formatMinutes(-diff)} under`;

  return (
    <div
      ref={tipRef}
      id="chart-tip"
      className="chart-tip"
      role="tooltip"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
    >
      <div className="tip-value">{Logic.formatMinutes(problem.minutes)}</div>
      <div className="tip-name">{problem.name}</div>
      <div className="tip-meta">
        {level?.name}, limit {Logic.formatMinutes(limit)}: {diffText}
      </div>
      <div className="tip-meta">{Logic.formatDateLong(problem.date)}</div>
    </div>
  );
}

export interface SolveModalProps {
  open: boolean;
  trackId: TrackId;
  problem: Problem | null;
  problems: Problem[];
  limits: StudyData['limits'];
  catalogList: CatalogItem[];
  today: string;
  defaultLevel?: LevelId;
  onClose: () => void;
  onSubmit: (values: {
    name: string;
    levelId: LevelId;
    minutes: number;
    date: string;
    url: string;
  }) => void;
}

// Searchable problem picker + solve logger, shared by PracticeView and GoalsLogView.
export function SolveModal({
  open,
  trackId,
  problem,
  problems,
  limits,
  catalogList,
  today,
  defaultLevel,
  onClose,
  onSubmit,
}: SolveModalProps) {
  const track = Logic.getTrack(trackId)!;
  const editing = !!problem;

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [levelId, setLevelId] = useState<LevelId>(track.levels[0].id);
  const [minutes, setMinutes] = useState('');
  const [date, setDate] = useState(today);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [comboOpen, setComboOpen] = useState(false);
  const [comboMatches, setComboMatches] = useState<CatalogItem[]>([]);
  const [comboActive, setComboActive] = useState(-1);
  const autoUrlRef = useRef<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const minutesRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const levelGroupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(problem ? problem.name : '');
    setUrl(problem ? problem.url || '' : '');
    setLevelId(problem ? problem.levelId : defaultLevel || track.levels[0].id);
    setMinutes(problem ? String(problem.minutes) : '');
    setDate(problem ? problem.date : today);
    setErrors({});
    setComboOpen(false);
    setComboMatches([]);
    setComboActive(-1);
    autoUrlRef.current = null;
  }, [open, problem, defaultLevel, track.levels, today]);

  const solvedCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of problems) {
      if (p.trackId === trackId && p.url) {
        map.set(p.url, (map.get(p.url) || 0) + 1);
      }
    }
    return map;
  }, [problems, trackId]);

  const closeCombo = () => {
    setComboOpen(false);
    setComboActive(-1);
  };

  const openComboWithQuery = (query: string) => {
    const matches = Logic.searchCatalog(trackId, catalogList, query, 8);
    if (!matches.length) {
      closeCombo();
      return;
    }
    setComboMatches(matches);
    setComboOpen(true);
    setComboActive(0);
  };

  const pickComboItem = (item: CatalogItem) => {
    const nextUrl = Logic.catalogUrl(trackId, item);
    autoUrlRef.current = nextUrl;
    setName(Logic.catalogLabel(trackId, item));
    setUrl(nextUrl);
    setLevelId(item.d);
    setErrors((prev) => ({ ...prev, name: '', url: '', levelId: '' }));
    closeCombo();
    minutesRef.current?.focus();
  };

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    closeCombo();
    const res = Logic.validateProblem(trackId, { name, levelId, minutes, date, url });
    setErrors(res.errors);
    if (!res.ok) {
      if (res.errors.name) nameRef.current?.focus();
      else if (res.errors.url) urlRef.current?.focus();
      else if (res.errors.levelId) {
        levelGroupRef.current?.querySelector<HTMLInputElement>('input[name="levelId"]')?.focus();
      } else if (res.errors.minutes) minutesRef.current?.focus();
      else if (res.errors.date) dateRef.current?.focus();
      return;
    }
    onSubmit({
      name: res.value.name,
      levelId: res.value.levelId as LevelId,
      minutes: res.value.minutes,
      date: res.value.date,
      url: res.value.url,
    });
  };

  const hint = catalogList.length
    ? `Type a number or name to search ${catalogList.length.toLocaleString('en-AU')} ${track.name} problems, or enter your own.`
    : 'Enter the problem name.';

  return (
    <Modal open={open} onClose={onClose} initialFocusRef={editing ? minutesRef : nameRef}>
      <form noValidate onSubmit={handleSubmit}>
        <h2 id="modal-title">{editing ? 'Edit solve' : `Log a ${track.name} solve`}</h2>

        <div className="field">
          <label htmlFor="f-pname" id="f-pname-label">
            Problem
          </label>
          <div className="combo">
            <input
              ref={nameRef}
              id="f-pname"
              name="name"
              type="text"
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={comboOpen}
              aria-controls="f-plist"
              aria-activedescendant={comboOpen && comboActive >= 0 ? `f-opt-${comboActive}` : undefined}
              aria-describedby="f-pname-hint"
              value={name}
              placeholder={trackId === 'leetcode' ? 'e.g. 146 or LRU Cache' : 'e.g. Candy Cane Feast'}
              className={errors.name ? 'invalid' : undefined}
              aria-invalid={errors.name ? 'true' : 'false'}
              onChange={(e) => {
                const next = e.target.value;
                if (autoUrlRef.current && url === autoUrlRef.current) {
                  setUrl('');
                }
                autoUrlRef.current = null;
                setName(next);
                setErrors((prev) => ({ ...prev, name: '' }));
                openComboWithQuery(next);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (!comboOpen) {
                    openComboWithQuery(name);
                    return;
                  }
                  const step = e.key === 'ArrowDown' ? 1 : -1;
                  setComboActive((prev) => (prev + step + comboMatches.length) % comboMatches.length);
                } else if (e.key === 'Enter' && !e.ctrlKey && comboOpen && comboActive >= 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  const item = comboMatches[comboActive];
                  if (item) pickComboItem(item);
                } else if (e.key === 'Escape' && comboOpen) {
                  e.preventDefault();
                  e.stopPropagation();
                  closeCombo();
                } else if (e.key === 'Tab') {
                  closeCombo();
                }
              }}
              onBlur={() => {
                setTimeout(() => {
                  if (document.activeElement !== nameRef.current) closeCombo();
                }, 0);
              }}
            />
            <ul id="f-plist" className="combo-list" role="listbox" aria-labelledby="f-pname-label" hidden={!comboOpen}>
              {comboMatches.map((item, i) => {
                const lvl = Logic.getLevel(trackId, item.d);
                const idx = track.levels.findIndex((l) => l.id === item.d);
                const solved = solvedCount.get(Logic.catalogUrl(trackId, item)) || 0;
                const isPremium = 'p' in item && (item as LeetCodeCatalogItem).p === 1;
                return (
                  <li
                    key={`${item.id}-${i}`}
                    id={`f-opt-${i}`}
                    className="combo-opt"
                    role="option"
                    aria-selected={i === comboActive}
                    onMouseDown={(ev) => ev.preventDefault()}
                    onMouseMove={() => {
                      if (i !== comboActive) setComboActive(i);
                    }}
                    onClick={() => pickComboItem(item)}
                  >
                    <DifficultyShape index={idx} trackId={trackId} levelId={item.d} />
                    <span className="combo-label">{Logic.catalogLabel(trackId, item)}</span>
                    {isPremium ? <span className="tag">Premium</span> : null}
                    {solved > 0 ? <span className="tag">Solved {solved}×</span> : null}
                    <span className="combo-level">{lvl?.name}</span>
                  </li>
                );
              })}
            </ul>
          </div>
          <p className="field-hint" id="f-pname-hint">
            {hint}
          </p>
          <p className="field-error">{errors.name || ''}</p>
        </div>

        <div className="field">
          <label htmlFor="f-url">
            Link <span className="optional">Optional</span>
          </label>
          <input
            ref={urlRef}
            id="f-url"
            name="url"
            type="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            placeholder="https://"
            className={errors.url ? 'invalid' : undefined}
            aria-invalid={errors.url ? 'true' : 'false'}
            onChange={(e) => {
              setUrl(e.target.value);
              setErrors((prev) => ({ ...prev, url: '' }));
            }}
          />
          <p className="field-error">{errors.url || ''}</p>
        </div>

        <div className="field">
          <span className="field-label" id="f-level-label">
            Difficulty
          </span>
          <div
            ref={levelGroupRef}
            className={`choices${errors.levelId ? ' invalid' : ''}`}
            role="radiogroup"
            aria-labelledby="f-level-label"
          >
            {track.levels.map((l, i) => (
              <label key={l.id} className="choice">
                <input
                  type="radio"
                  name="levelId"
                  value={l.id}
                  checked={levelId === l.id}
                  onChange={() => {
                    setLevelId(l.id);
                    setErrors((prev) => ({ ...prev, levelId: '' }));
                  }}
                />
                <span>
                  <DifficultyShape index={i} trackId={trackId} levelId={l.id} />
                  {l.name}
                  <span className="sr-only">
                    , limit {(limits[trackId] as Record<string, number>)[l.id]} minutes
                  </span>
                </span>
              </label>
            ))}
          </div>
          <p className="field-error">{errors.levelId || ''}</p>
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="f-min">Minutes taken</label>
            <input
              ref={minutesRef}
              id="f-min"
              name="minutes"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={minutes}
              placeholder="e.g. 30"
              className={errors.minutes ? 'invalid' : undefined}
              aria-invalid={errors.minutes ? 'true' : 'false'}
              onChange={(e) => {
                setMinutes(e.target.value);
                setErrors((prev) => ({ ...prev, minutes: '' }));
              }}
            />
            <p className="field-error">{errors.minutes || ''}</p>
          </div>

          <div className="field">
            <label htmlFor="f-pdate">Date</label>
            <input
              ref={dateRef}
              id="f-pdate"
              name="date"
              type="date"
              value={date}
              className={errors.date ? 'invalid' : undefined}
              aria-invalid={errors.date ? 'true' : 'false'}
              onChange={(e) => {
                setDate(e.target.value);
                setErrors((prev) => ({ ...prev, date: '' }));
              }}
            />
            <p className="field-error">{errors.date || ''}</p>
          </div>
        </div>

        <div className="modal-actions">
          <span className="hint">
            <kbd>Ctrl</kbd> + <kbd>Enter</kbd> to save
          </span>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            {editing ? 'Save changes' : 'Save solve'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
