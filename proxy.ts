import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { incrementCounter, isBotCampVisitPath } from "@/lib/botCamp";
import { incrementPageView, pageKeyForPath } from "@/lib/pageViews";

/**
 * Count page loads (aggregate numbers, no kid content): the Bot Camp lab page, the
 * homepage, and each lesson page. No cookies, IPs, or user agents are read or stored.
 * No-ops until BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID is set.
 * /bot-camp is a static HTML file, so ?_rsc= prefetches must not 404.
 * ?_rsc= requests are Next.js prefetch/navigation fetches, never counted.
 */
export function proxy(request: NextRequest, event: NextFetchEvent) {
  const path = request.nextUrl.pathname;
  const isRsc = request.nextUrl.searchParams.has("_rsc");
  if (isBotCampVisitPath(path) && isRsc) {
    return new NextResponse(null, { status: 204 });
  }
  if (request.method === "GET" && isBotCampVisitPath(path)) {
    event.waitUntil(incrementCounter("visits").catch(() => undefined));
  } else if (request.method === "GET" && !isRsc) {
    const key = pageKeyForPath(path);
    if (key) event.waitUntil(incrementPageView(key).catch(() => undefined));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/lessons/:slug", "/bot-camp", "/bot-camp/index.html"],
};
