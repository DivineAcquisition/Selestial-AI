import type { Metadata } from "next";
import { Suspense } from "react";

import { ReferEarnPage } from "@/components/app/referrals/refer-earn";
import { hostMap, publicOrigin } from "@/lib/hosts";
import { partnerHref } from "@/lib/partners/content";

export const metadata: Metadata = { title: "Refer & earn" };

/**
 * Refer & earn: Selestial Partners inside the app. Referral links point at the partners host when it is set
 * (PARTNERS_ORIGIN), otherwise at the public site; /r works on both (src/lib/hosts.ts).
 */
export default function Page() {
  const map = hostMap(process.env);
  const linkOrigin = map.partners ?? publicOrigin(map);
  return (
    <Suspense>
      <ReferEarnPage linkOrigin={linkOrigin} termsHref={partnerHref("/terms")} portalHref={partnerHref("/dashboard")} />
    </Suspense>
  );
}
