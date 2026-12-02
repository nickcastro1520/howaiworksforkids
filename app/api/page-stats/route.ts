import { NextResponse } from "next/server";
import {
  BLOB_VISIT_WRITE_CAP,
  chicagoDate,
  isBlobConfigured,
  readCounter,
} from "@/lib/botCamp";
import {
  HOME_KEY,
  LESSON_KEY_PREFIX,
  LESSON_SLUGS,
  PAGE_VIEW_EXACT_WRITES,
  PAGE_VIEW_SAMPLE_WEIGHT,
  PAGE_VIEW_WRITE_CAP,
  readPageDay,
} from "@/lib/pageViews";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 45;
const DEFAULT_DAYS = 7;

function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/**
 * Per-day page-load counts for the homepage, each lesson, and the Bot Camp lab page,
 * so they can be compared side by side. Numbers only (America/Chicago days).
 *   /api/page-stats                      last 7 days
 *   /api/page-stats?day=YYYY-MM-DD       one day
 *   /api/page-stats?from=YYYY-MM-DD&to=YYYY-MM-DD   up to 45 days
 */
export async function GET(request: Request) {
  if (!isBlobConfigured()) {
    return NextResponse.json({
      configured: false,
      timezone: "America/Chicago",
      note: "Page-load counts need a Vercel Blob store.",
    });
  }
  const params = new URL(request.url).searchParams;
  const today = chicagoDate();
  const one = params.get("day");
  const to = one || params.get("to") || today;
  const from = one || params.get("from") || addDays(to, -(DEFAULT_DAYS - 1));
  if (!DAY.test(from) || !DAY.test(to) || from > to) {
    return NextResponse.json({ error: "Use day=YYYY-MM-DD or from=YYYY-MM-DD&to=YYYY-MM-DD (from <= to)" }, { status: 400 });
  }
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    days.push(d);
    if (days.length > MAX_DAYS) {
      return NextResponse.json({ error: `Ask for at most ${MAX_DAYS} days at a time` }, { status: 400 });
    }
  }

  const rows = await Promise.all(
    days.map(async (day) => {
      const [pages, visits] = await Promise.all([readPageDay(day), readCounter("visits", day)]);
      const lessons: Record<string, number> = {};
      let lessonsTotal = 0;
      for (const [key, n] of Object.entries(pages.counts)) {
        if (key.startsWith(LESSON_KEY_PREFIX)) {
          lessons[key.slice(LESSON_KEY_PREFIX.length)] = n;
          lessonsTotal += n;
        }
      }
      return {
        day,
        home: pages.counts[HOME_KEY] ?? 0,
        botCamp: visits.n,
        lessonsTotal,
        lessons,
        pagesCapped: pages.writes >= PAGE_VIEW_WRITE_CAP,
        botCampCapped: visits.writes >= BLOB_VISIT_WRITE_CAP,
      };
    }),
  );

  const totals = { home: 0, botCamp: 0, lessonsTotal: 0, lessons: {} as Record<string, number> };
  for (const slug of LESSON_SLUGS) totals.lessons[slug] = 0;
  for (const r of rows) {
    totals.home += r.home;
    totals.botCamp += r.botCamp;
    totals.lessonsTotal += r.lessonsTotal;
    for (const [slug, n] of Object.entries(r.lessons)) totals.lessons[slug] = (totals.lessons[slug] ?? 0) + n;
  }

  return NextResponse.json(
    {
      configured: true,
      timezone: "America/Chicago",
      from,
      to,
      days: rows,
      totals,
      note: `Page loads, not people: each count is one full page request for the homepage, a lesson page, or the Bot Camp lab page (/bot-camp only, not /bot-camp/teachers). Pages reached by clicking a link inside the site (Next.js client navigation and prefetches, ?_rsc=) are not counted, so lesson counts are lower than real lesson use; web crawlers are not filtered out. Homepage and lessons share one daily file: counts are exact for the first ${PAGE_VIEW_EXACT_WRITES} writes of the day, then sampled (about 1 in ${PAGE_VIEW_SAMPLE_WEIGHT}), and writing stops after ${PAGE_VIEW_WRITE_CAP} writes (pagesCapped). Bot Camp uses its own file with a ${BLOB_VISIT_WRITE_CAP}-write cap (botCampCapped). Concurrent requests may slightly undercount. Counting began on the day each counter shipped: Bot Camp Nov 11, 2026; homepage and lessons the day this endpoint shipped.`,
    },
    { headers: { "Cache-Control": "public, s-maxage=30" } },
  );
}
