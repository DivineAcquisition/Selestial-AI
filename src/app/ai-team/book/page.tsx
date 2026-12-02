import type { Metadata } from "next";
import { Suspense } from "react";

import { AccessBookPage } from "@/components/campaign/book-page";
import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { BOOK_PAGE, META } from "@/lib/campaign/ai-team";
import { calendarConfig, calendarFor } from "@/lib/campaign/calendar";
import { trackingTools } from "@/lib/consent/tools";
import { ACCESS_BOOK_PATH, hostMap, hrefFor } from "@/lib/hosts";

export function generateMetadata(): Metadata {
  return {
    title: { absolute: BOOK_PAGE.title },
    description: META.description,
    alternates: { canonical: hrefFor(ACCESS_BOOK_PATH, hostMap(process.env)) },
    robots: { index: false, follow: true },
  };
}

/** Shown at the access host's /book-a-call (src/lib/hosts.ts). The calendar is decided per request. */
export const dynamic = "force-dynamic";

function decide(preview: string | undefined) {
  const now = Date.now();
  return { now, decision: calendarFor(calendarConfig(), now, preview) };
}

export default async function AccessBook({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const { now, decision } = decide(Array.isArray(params.calendar) ? params.calendar[0] : params.calendar);
  const tools = trackingTools();
  return (
    <>
      <AccessBookPage decision={decision} serverNow={now} />
      <ConsentControls tools={tools} />
      <Suspense fallback={null}>
        <Trackers tools={tools} offer="platform" />
      </Suspense>
    </>
  );
}
