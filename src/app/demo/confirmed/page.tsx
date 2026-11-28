import type { Metadata } from "next";

import { DemoConfirmed } from "@/components/demo/confirmed";
import { AUTH } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";

/**
 * After someone books a Selestial demo (docs/sales/demo-confirmed.md). Personal: the booking comes from the
 * key in the address's fragment, read in the browser and checked by the server. Never indexed, never cached
 * (src/proxy.ts also sends no-store and no-referrer for this path).
 */
export const metadata: Metadata = {
  title: "Your demo is confirmed",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

export default function DemoConfirmedPage() {
  const hosts = hostMap(process.env);
  return (
    <DemoConfirmed
      links={{
        home: hrefFor("/", hosts),
        rebook: hrefFor(BOOK_CALL_PATH, hosts),
        privacy: hrefFor("/privacy", hosts),
        terms: hrefFor("/terms", hosts),
        recruiterSetup: hrefFor("/app/agents/recruiter/hiring-setup", hosts),
        recruiterHome: hrefFor("/app/agents/recruiter", hosts),
        recruiterApplicants: hrefFor("/app/agents/recruiter/applicants", hosts),
        recruiterForms: hrefFor("/app/agents/recruiter/forms", hosts),
        recruiterStart: hrefFor("/app/recruiter-start", hosts),
        signIn: hrefFor(AUTH.login, hosts),
      }}
    />
  );
}
