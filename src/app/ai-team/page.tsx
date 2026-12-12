import type { Metadata } from "next";
import { Suspense } from "react";

import { AiTeamPage } from "@/components/campaign/page";
import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { AI_TEAM_PATH, META } from "@/lib/campaign/ai-team";
import { trackingTools } from "@/lib/consent/tools";
import { loadFoundingView } from "@/lib/founding/status";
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

export const revalidate = 300;

export default async function AiTeam() {
  const tools = trackingTools();
  // The holiday offer shows only while the backend says a new company can start it; unreachable means no offer card.
  const { holiday } = await loadFoundingView();
  return (
    <>
      <AiTeamPage holiday={holiday} />
      <ConsentControls tools={tools} />
      <Suspense fallback={null}>
        <Trackers tools={tools} offer="platform" />
      </Suspense>
    </>
  );
}
