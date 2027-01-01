import type {
  Catalog,
  LeetCodeCatalogItem,
  LeetCodeLevelId,
  UsacoCatalogItem,
  UsacoLevelId,
} from './types';

export const SOURCES = {
  leetcode: 'https://leetcode.com/api/problems/all/',
  usaco: 'https://raw.githubusercontent.com/cpinitiative/usaco-guide/master/src/components/markdown/ProblemsList/DivisionList/div_to_probs.json',
} as const;

// Sanity floors: a refresh that returns fewer than this is treated as broken.
export const MIN_COUNTS = { leetcode: 1000, usaco: 100 } as const;

const LC_LEVELS: Record<number, LeetCodeLevelId> = { 1: 'easy', 2: 'medium', 3: 'hard' };
const USACO_DIVISIONS: Record<string, UsacoLevelId> = {
  Bronze: 'bronze',
  Silver: 'silver',
  Gold: 'gold',
  Platinum: 'platinum',
};

interface RawLeetCodePair {
  stat?: {
    frontend_question_id?: unknown;
    question__title?: unknown;
    question__title_slug?: unknown;
    question__hide?: unknown;
  };
  difficulty?: { level?: number };
  paid_only?: unknown;
}

// LeetCode /api/problems/all/ -> [{ id, t, s, d, p }]
export function normalizeLeetcode(raw: unknown): LeetCodeCatalogItem[] {
  const data = raw as { stat_status_pairs?: unknown } | null;
  if (!data || !Array.isArray(data.stat_status_pairs)) {
    throw new Error('Unexpected LeetCode response.');
  }
  const out: LeetCodeCatalogItem[] = [];
  for (const pair of data.stat_status_pairs as RawLeetCodePair[]) {
    const st = pair && pair.stat;
    const d = pair && pair.difficulty && pair.difficulty.level !== undefined
      ? LC_LEVELS[pair.difficulty.level]
      : undefined;
    if (!st || !d || st.question__hide) continue;
    const id = Number(st.frontend_question_id);
    if (
      !Number.isInteger(id)
      || typeof st.question__title !== 'string'
      || typeof st.question__title_slug !== 'string'
    ) {
      continue;
    }
    out.push({
      id,
      t: st.question__title,
      s: st.question__title_slug,
      d,
      p: pair.paid_only ? 1 : 0,
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

// USACO Guide div_to_probs.json -> [{ id, t, c, d }]
export function normalizeUsaco(raw: unknown): UsacoCatalogItem[] {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Unexpected USACO list.');
  }
  const out: UsacoCatalogItem[] = [];
  for (const [division, list] of Object.entries(raw as Record<string, unknown>)) {
    const d = USACO_DIVISIONS[division];
    if (!d || !Array.isArray(list)) continue;
    for (const item of list) {
      if (!Array.isArray(item) || item.length < 3) continue;
      const id = Number(item[0]);
      if (!Number.isInteger(id) || typeof item[1] !== 'string' || typeof item[2] !== 'string') {
        continue;
      }
      out.push({ id, t: item[2], c: item[1], d });
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

export function isValidCatalog(cat: unknown): cat is Catalog {
  const c = cat as Partial<Catalog> | null;
  return !!c
    && Array.isArray(c.leetcode) && c.leetcode.length >= MIN_COUNTS.leetcode
    && Array.isArray(c.usaco) && c.usaco.length >= MIN_COUNTS.usaco
    && typeof c.fetchedAt === 'string';
}
