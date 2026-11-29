import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { DemoConfirmed } from "@/components/demo/confirmed";
import { AUTH } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";

import { confirmBooking } from "./actions";

/**
 * After someone books a Selestial demo (docs/sales/demo-confirmed.md). Personal: the booking comes from the
 * key in the address's fragment, read in the browser and checked by the server. Never indexed, never cached
 * (src/proxy.ts also sends no-store and no-referrer for this path).
 *
 * Cal.com's "redirect on booking" lands here as /demo/confirmed?uid=<booking>&email=…&attendeeName=… . The
 * server turns the booking id into a confirmation key and redirects to /demo/confirmed#<key> before anything
 * renders, so the attendee's name and email leave the address at once (and never reach the browser's history
 * or any analytics). The booking itself is still confirmed only by Cal.com's signed webhook.
 */
export const metadata: Metadata = {
  title: "Your demo is confirmed",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function DemoConfirmedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  if (Object.keys(params).length > 0) {
    const uid = first(params.uid) ?? first(params.bookingUid);
    const result = uid ? await confirmBooking(uid, { source: first(params.utm_source), medium: first(params.utm_medium), campaign: first(params.utm_campaign) }) : null;
    // Outside any try: redirect() works by throwing. Every query is dropped either way.
    redirect(result?.status === "ok" ? `/demo/confirmed#${result.key}` : uid ? "/demo/confirmed#booked" : "/demo/confirmed");
  }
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
