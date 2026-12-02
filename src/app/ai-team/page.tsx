import type { Metadata } from "next";
import { Suspense } from "react";

import { AiTeamPage } from "@/components/campaign/page";
import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { AI_TEAM_PATH, META } from "@/lib/campaign/ai-team";
import { calendarConfig, calendarFor } from "@/lib/campaign/calendar";
import { trackingTools } from "@/lib/consent/tools";
import { hostMap, hrefFor } from "@/lib/hosts";

export function generateMetadata(): Metadata {
  // Shown at the access host's root (src/lib/hosts.ts).
  const url = hrefFor(AI_TEAM_PATH, hostMap(process.env));
  return {
    title: { absolute: META.title },
    description: META.description,
    alternates: { canonical: url },
    // A paid-campaign landing page: kept out of search so it doesn't compete with the homepage.
    robots: { index: false, follow: true },
    openGraph: { type: "website", siteName: "Selestial", title: META.title, description: META.description, url },
  };
}

/** The calendar is decided per request (src/lib/campaign/calendar.ts), so the page is never served from a stale build. */
export const dynamic = "force-dynamic";

/** The request's moment and the calendar for it, decided once per request on the server. */
function decide(preview: string | undefined) {
  const now = Date.now();
  return { now, decision: calendarFor(calendarConfig(), now, preview) };
}

export default async function AiTeam({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const preview = Array.isArray(params.calendar) ? params.calendar[0] : params.calendar;
  const { now, decision } = decide(preview);
  const tools = trackingTools();
  return (
    <>
      <AiTeamPage decision={decision} serverNow={now} />
      <ConsentControls tools={tools} />
      <Suspense fallback={null}>
        <Trackers tools={tools} offer="platform" />
      </Suspense>
    </>
  );
}
