import type { Metadata } from "next";

import { LandingPage } from "@/components/marketing/landing";
import { TrustSection } from "@/components/trust/landing-trust";
import { PublicPage } from "@/components/trust/public-page";
import { loadFoundingView } from "@/lib/founding/status";
import { loadPricingView } from "@/lib/pricing/load";
import { loadPublicTrust } from "@/lib/trust/public";

/** The one address search engines should use for this page: the public site's (see src/lib/hosts.ts). */
export const metadata: Metadata = { alternates: { canonical: "/" } };

/** Trust claims and the operator's details are re-read from the record every five minutes. */
export const revalidate = 300;

export default async function Home() {
  // The holiday offer shows only while the backend says a new company can start it (convex/founding.ts status);
  // unreachable means no offer.
  const [trust, { holiday }, pricing] = await Promise.all([loadPublicTrust(), loadFoundingView(), loadPricingView()]);
  return (
    <PublicPage trust={trust} onHome offer="platform" holiday={holiday}>
      <LandingPage trustSection={<TrustSection trust={trust} />} pricing={pricing} />
    </PublicPage>
  );
}
