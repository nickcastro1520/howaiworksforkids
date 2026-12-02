import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BLOB_PACK_WRITE_CAP,
  BLOB_SAMPLE_WRITE_CAP,
  BLOB_VISIT_WRITE_CAP,
} from "./botCamp";
import { LESSONS } from "./lessons";
import {
  HOME_KEY,
  LESSON_SLUGS,
  normalizePageDay,
  pageKeyForPath,
  pageViewBlobPath,
  PAGE_VIEW_EXACT_WRITES,
  PAGE_VIEW_SAMPLE_WEIGHT,
  PAGE_VIEW_WRITE_CAP,
  planPageIncrement,
} from "./pageViews";

test("pageKeyForPath counts the homepage and real lesson slugs only", () => {
  assert.equal(pageKeyForPath("/"), HOME_KEY);
  assert.equal(pageKeyForPath("/lessons/what-is-ai"), "lesson/what-is-ai");
  assert.equal(pageKeyForPath("/lessons/build-your-own-ai"), "lesson/build-your-own-ai");
  // Not counted: unknown slugs (404s), the lessons index pages, other pages, extra segments.
  assert.equal(pageKeyForPath("/lessons/not-a-lesson"), null);
  assert.equal(pageKeyForPath("/lessons"), null);
  assert.equal(pageKeyForPath("/lessons/section-2"), null);
  assert.equal(pageKeyForPath("/lessons/what-is-ai/extra"), null);
  assert.equal(pageKeyForPath("/lessons/what-is-ai/"), null);
  assert.equal(pageKeyForPath("/bot-camp"), null);
  assert.equal(pageKeyForPath("/parents"), null);
});

test("every lesson has a counter key and slugs are unique", () => {
  assert.equal(LESSON_SLUGS.length, LESSONS.length);
  assert.equal(new Set(LESSON_SLUGS).size, LESSONS.length);
  for (const l of LESSONS) assert.equal(pageKeyForPath(`/lessons/${l.slug}`), `lesson/${l.slug}`);
});

test("page-view blob path is day-stamped and outside the bc/ Bot Camp counters", () => {
  assert.equal(pageViewBlobPath("2026-12-02"), "pv/2026-12-02.json");
  assert.ok(!pageViewBlobPath("2026-12-02").startsWith("bc/"));
});

test("planPageIncrement is exact, then sampled, then capped, and only touches one key", () => {
  const first = planPageIncrement({ writes: 0, counts: {} }, "home", PAGE_VIEW_WRITE_CAP, PAGE_VIEW_EXACT_WRITES, PAGE_VIEW_SAMPLE_WEIGHT, 0.99);
  assert.deepEqual(first, { write: true, next: { writes: 1, counts: { home: 1 } } });

  const other = planPageIncrement(
    { writes: 3, counts: { home: 2, "lesson/what-is-ai": 1 } },
    "lesson/what-is-ai",
    PAGE_VIEW_WRITE_CAP,
    PAGE_VIEW_EXACT_WRITES,
    PAGE_VIEW_SAMPLE_WEIGHT,
    0.99,
  );
  assert.deepEqual(other, { write: true, next: { writes: 4, counts: { home: 2, "lesson/what-is-ai": 2 } } });

  const skip = planPageIncrement({ writes: PAGE_VIEW_EXACT_WRITES, counts: { home: 10 } }, "home", PAGE_VIEW_WRITE_CAP, PAGE_VIEW_EXACT_WRITES, PAGE_VIEW_SAMPLE_WEIGHT, 0.5);
  assert.deepEqual(skip, { write: false });

  const take = planPageIncrement({ writes: PAGE_VIEW_EXACT_WRITES, counts: { home: 10 } }, "home", PAGE_VIEW_WRITE_CAP, PAGE_VIEW_EXACT_WRITES, PAGE_VIEW_SAMPLE_WEIGHT, 0);
  assert.deepEqual(take, {
    write: true,
    next: { writes: PAGE_VIEW_EXACT_WRITES + 1, counts: { home: 10 + PAGE_VIEW_SAMPLE_WEIGHT } },
  });

  const capped = planPageIncrement({ writes: PAGE_VIEW_WRITE_CAP, counts: { home: 99 } }, "home", PAGE_VIEW_WRITE_CAP, PAGE_VIEW_EXACT_WRITES, PAGE_VIEW_SAMPLE_WEIGHT, 0);
  assert.deepEqual(capped, { write: false });
});

test("normalizePageDay tolerates junk", () => {
  assert.deepEqual(normalizePageDay(null), { writes: 0, counts: {} });
  assert.deepEqual(normalizePageDay({ writes: "x", counts: { home: -1, a: "3", b: "z" } }), { writes: 0, counts: { a: 3 } });
  assert.deepEqual(normalizePageDay({ writes: 4, counts: { home: 2 } }), { writes: 4, counts: { home: 2 } });
});

test("all counters together stay under the Hobby 2,000 monthly advanced operations", () => {
  const daily = BLOB_VISIT_WRITE_CAP + BLOB_PACK_WRITE_CAP + BLOB_SAMPLE_WRITE_CAP + PAGE_VIEW_WRITE_CAP;
  assert.ok(daily * 31 < 2000, `${daily} writes/day x 31 = ${daily * 31}`);
});
