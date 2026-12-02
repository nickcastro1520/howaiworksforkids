/**
 * Homepage and lesson page-load counters (aggregate numbers only).
 * Same approach as the Bot Camp counters in lib/botCamp.ts: a private Vercel Blob
 * store, one small JSON file per day (America/Chicago), no cookies, no IPs, no user
 * agents, nothing a child does. Counts are exact for the first few writes of a day,
 * then sampled, and writing stops at a daily cap so the Hobby tier's 2,000 monthly
 * advanced operations are never exceeded (see the budget note in lib/botCamp.ts).
 *
 * One file per day holds every page's count, so the write cap is shared across the
 * homepage and all lessons: pv/YYYY-MM-DD.json = { writes, counts: { home, "lesson/<slug>" } }.
 */

import { BlobNotFoundError, get, put } from "@vercel/blob";
import { chicagoDate, isBlobConfigured } from "@/lib/botCamp";
import { LESSONS } from "@/lib/lessons";

/** Combined daily put cap for the homepage and all lessons. */
export const PAGE_VIEW_WRITE_CAP = 22;
/** The first this many writes of the day add exactly 1. */
export const PAGE_VIEW_EXACT_WRITES = 10;
/** After the exact phase, a write adds this many and happens with probability 1/weight. */
export const PAGE_VIEW_SAMPLE_WEIGHT = 10;

export const HOME_KEY = "home";
export const LESSON_KEY_PREFIX = "lesson/";

export const LESSON_SLUGS: readonly string[] = LESSONS.map((l) => l.slug);
const LESSON_SLUG_SET = new Set<string>(LESSON_SLUGS);

export type PageDay = {
  writes: number;
  counts: Record<string, number>;
};

/** The counter key for a request path, or null when the path is not counted. */
export function pageKeyForPath(pathname: string): string | null {
  if (pathname === "/") return HOME_KEY;
  const m = /^\/lessons\/([a-z0-9-]+)$/.exec(pathname);
  if (m && LESSON_SLUG_SET.has(m[1])) return LESSON_KEY_PREFIX + m[1];
  return null;
}

export function pageViewBlobPath(day: string): string {
  return `pv/${day}.json`;
}

/**
 * Decide whether to write a new daily file, and what the next stored values are.
 * `rand` is a number in [0, 1), like Math.random().
 */
export function planPageIncrement(
  current: PageDay,
  key: string,
  cap = PAGE_VIEW_WRITE_CAP,
  exactWrites = PAGE_VIEW_EXACT_WRITES,
  sampleWeight = PAGE_VIEW_SAMPLE_WEIGHT,
  rand = Math.random(),
): { write: false } | { write: true; next: PageDay } {
  if (current.writes >= cap) return { write: false };
  const have = current.counts[key] ?? 0;
  if (current.writes < exactWrites) {
    return { write: true, next: { writes: current.writes + 1, counts: { ...current.counts, [key]: have + 1 } } };
  }
  if (rand >= 1 / sampleWeight) return { write: false };
  return {
    write: true,
    next: { writes: current.writes + 1, counts: { ...current.counts, [key]: have + sampleWeight } },
  };
}

function emptyDay(): PageDay {
  return { writes: 0, counts: {} };
}

export function normalizePageDay(data: unknown): PageDay {
  if (!data || typeof data !== "object") return emptyDay();
  const rec = data as { writes?: unknown; counts?: unknown };
  const writes = Number(rec.writes);
  const counts: Record<string, number> = {};
  if (rec.counts && typeof rec.counts === "object") {
    for (const [k, v] of Object.entries(rec.counts as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) counts[k] = n;
    }
  }
  return { writes: Number.isFinite(writes) && writes >= 0 ? writes : 0, counts };
}

export async function readPageDay(day: string): Promise<PageDay> {
  if (!isBlobConfigured()) return emptyDay();
  try {
    const res = await get(pageViewBlobPath(day), { access: "private", useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return emptyDay();
    const text = await new Response(res.stream).text();
    return normalizePageDay(JSON.parse(text) as unknown);
  } catch (err) {
    if (err instanceof BlobNotFoundError) return emptyDay();
    throw err;
  }
}

export async function incrementPageView(key: string, now = new Date()): Promise<void> {
  if (!isBlobConfigured()) return;
  const day = chicagoDate(now);
  const current = await readPageDay(day);
  const planned = planPageIncrement(current, key);
  if (!planned.write) return;
  await put(pageViewBlobPath(day), JSON.stringify(planned.next), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 0,
    contentType: "application/json",
  });
}
