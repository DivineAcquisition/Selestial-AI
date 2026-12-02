import type { Metadata } from "next";

import { CallLanding } from "@/components/acquisition/landing";
import { PublicPage } from "@/components/trust/public-page";
import { CALL_PAGE, CALL_PATH } from "@/lib/acquisition/content";
import { loadPublicTrust } from "@/lib/trust/public";

export const metadata: Metadata = {
  title: CALL_PAGE.title,
  description: CALL_PAGE.description,
  alternates: { canonical: CALL_PATH },
};

/** The page is the same for everyone; which calendar shows is decided in the browser per booking session. */
export const revalidate = 300;

export default async function CallPage() {
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <CallLanding />
    </PublicPage>
  );
}
