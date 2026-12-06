import type { D1Database } from '@cloudflare/workers-types';
import type { Product } from './db';
import { normalizeSearchQuery } from '../search/query';
import { cjkSearchTerms, likePattern, MAX_CJK_MATCHES } from '../search/cjk';

/**
 * Turn raw user input into a safe FTS5 MATCH query. FTS5 throws a syntax error
 * on bare special characters (`-`, `"`, `:`, `*`, etc.), so we keep only
 * alphanumeric tokens and prefix-match each one (`tee` → `tee*`). Returns null
 * when there's nothing searchable.
 */
export function toFtsQuery(raw: string): string | null {
  const tokens = normalizeSearchQuery(raw).toLowerCase().match(/[a-z0-9]+/g);
  if (!tokens || tokens.length === 0) return null;
  // Space-joined terms are ANDed by FTS5; trailing * makes each a prefix match.
  return tokens.map((t) => `${t}*`).join(' ');
}

function exclusionSql(ids: number[]): string {
  return ids.length > 0 ? ` AND p.id NOT IN (${ids.map(() => '?').join(',')})` : '';
}

/** Count active FTS matches, optionally excluding results supplied elsewhere. */
export async function countSearchProducts(
  db: D1Database,
  raw: string,
  excludeIds: number[] = [],
): Promise<number> {
  const query = toFtsQuery(raw);
  if (!query) return 0;

  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n
         FROM products_fts f
         JOIN products p ON p.id = f.rowid
        WHERE products_fts MATCH ? AND p.active = 1${exclusionSql(excludeIds)}`,
    )
    .bind(query, ...excludeIds)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** One page of active FTS matches, ranked by relevance (bm25). */
export async function searchProducts(
  db: D1Database,
  raw: string,
  limit = 50,
  offset = 0,
  excludeIds: number[] = [],
): Promise<Product[]> {
  const query = toFtsQuery(raw);
  if (!query || limit <= 0) return [];

  const { results } = await db
    .prepare(
      `SELECT p.*
         FROM products_fts f
         JOIN products p ON p.id = f.rowid
        WHERE products_fts MATCH ? AND p.active = 1${exclusionSql(excludeIds)}
        ORDER BY bm25(products_fts)
        LIMIT ? OFFSET ?`,
    )
    .bind(query, ...excludeIds, limit, offset)
    .all<Product>();
  return results ?? [];
}

/**
 * WHERE fragment + binds for the CJK path: every term must match name_zh,
 * description_zh or name (LIKE, escaped, parameterized). Null = nothing to match.
 */
function cjkWhere(raw: string, excludeIds: number[]): { sql: string; binds: unknown[]; first: string } | null {
  const terms = cjkSearchTerms(normalizeSearchQuery(raw));
  if (terms.length === 0) return null;
  const patterns = terms.map(likePattern);
  const clause =
    "(p.name_zh LIKE ? ESCAPE '\\' OR p.description_zh LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')";
  return {
    sql: `p.active = 1 AND ${patterns.map(() => clause).join(' AND ')}${exclusionSql(excludeIds)}`,
    binds: [...patterns.flatMap((p) => [p, p, p]), ...excludeIds],
    first: patterns[0],
  };
}

/** Matches for a CJK query, capped at MAX_CJK_MATCHES (a bound, like FTS paging). */
export async function countCjkProducts(
  db: D1Database,
  raw: string,
  excludeIds: number[] = [],
): Promise<number> {
  const where = cjkWhere(raw, excludeIds);
  if (!where) return 0;
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM products p WHERE ${where.sql} LIMIT ${MAX_CJK_MATCHES})`)
    .bind(...where.binds)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** One page of CJK matches: Chinese-name hits first, then English-name, then newest. */
export async function searchCjkProducts(
  db: D1Database,
  raw: string,
  limit = 50,
  offset = 0,
  excludeIds: number[] = [],
): Promise<Product[]> {
  const where = cjkWhere(raw, excludeIds);
  const bounded = Math.min(limit, MAX_CJK_MATCHES - offset);
  if (!where || bounded <= 0) return [];
  const { results } = await db
    .prepare(
      `SELECT p.* FROM products p
        WHERE ${where.sql}
        ORDER BY CASE WHEN p.name_zh LIKE ? ESCAPE '\\' THEN 0
                      WHEN p.name LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END,
                 p.created_at DESC, p.id DESC
        LIMIT ? OFFSET ?`,
    )
    .bind(...where.binds, where.first, where.first, bounded, offset)
    .all<Product>();
  return results ?? [];
}

/** Levenshtein edit distance between two strings. */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[n];
}

/** Distinct ≥3-char words from active products' name + description. */
async function productVocabulary(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT name, description FROM products WHERE active = 1')
    .all<{ name: string; description: string | null }>();
  const words = new Set<string>();
  for (const r of results ?? []) {
    const matches = `${r.name} ${r.description ?? ''}`.toLowerCase().match(/[a-z0-9]+/g);
    for (const w of matches ?? []) if (w.length >= 3) words.add(w);
  }
  return [...words];
}

/**
 * When a search finds nothing, propose a corrected query by snapping each token
 * to the nearest product word within a small edit distance. Returns null if no
 * token is improved. Runs in the Worker (no spellfix1 needed on D1).
 */
export async function suggestQuery(db: D1Database, raw: string): Promise<string | null> {
  const tokens = raw.toLowerCase().match(/[a-z0-9]+/g);
  if (!tokens || tokens.length === 0) return null;
  const vocab = await productVocabulary(db);
  if (vocab.length === 0) return null;

  let changed = false;
  const corrected = tokens.map((tok) => {
    if (vocab.includes(tok)) return tok;
    let best = tok;
    let bestDist = Infinity;
    for (const w of vocab) {
      if (Math.abs(w.length - tok.length) > 2) continue; // cheap prune
      const d = editDistance(tok, w);
      if (d < bestDist) {
        bestDist = d;
        best = w;
      }
    }
    const maxDist = tok.length <= 4 ? 1 : 2; // stricter for short words
    if (best !== tok && bestDist <= maxDist) {
      changed = true;
      return best;
    }
    return tok;
  });

  return changed ? corrected.join(' ') : null;
}
