import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { RecruiterOfferPage } from "@/components/recruiter-offer/page";
import { trackingTools } from "@/lib/consent/tools";
import { hostMap, hrefFor, RECRUITER_OFFER_PATH } from "@/lib/hosts";
import { META, RECRUITER_INDEXABLE, recruiterFreeShown } from "@/lib/recruiter-offer/content";
import { loadFreePlaces } from "@/lib/recruiter-offer/free-places";

/** The access host's /recruiter when its host is set (src/lib/hosts.ts); otherwise this path. */
function canonical(): string {
  return hrefFor(RECRUITER_OFFER_PATH, hostMap(process.env));
}

export function generateMetadata(): Metadata {
  const url = canonical();
  return {
    title: { absolute: META.title },
    description: META.description,
    alternates: { canonical: url },
    // Kept out of search until the offer can actually be bought (src/lib/recruiter-offer/content.ts).
    robots: RECRUITER_INDEXABLE ? undefined : { index: false, follow: false },
    openGraph: { type: "website", siteName: "Selestial", title: META.title, description: META.description, url },
    twitter: { card: "summary_large_image", title: META.title, description: META.description },
  };
}

/** Short, so the page moves to the paid offer soon after the last free place goes. The count itself is live. */
export const revalidate = 60;

export default async function Recruiter() {
  const places = recruiterFreeShown() ? await loadFreePlaces() : null;
  const tools = trackingTools();
  return (
    <>
      <RecruiterOfferPage places={places} />
      <ConsentControls tools={tools} />
      <Suspense fallback={null}>
        <Trackers tools={tools} offer="recruiter" />
      </Suspense>
    </>
  );
}
