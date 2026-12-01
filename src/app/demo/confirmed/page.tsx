import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { DemoConfirmed } from "@/components/demo/confirmed";
import { AUTH } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";
import { RECRUITER_CTA } from "@/lib/recruiter-offer/content";

import { PLANS, RECRUITER_INTRO } from "../../../../convex/lib/billing/catalog";
import { ghlUid } from "../../../../convex/lib/demo/ghl";

import { confirmBooking } from "./actions";

/**
 * After someone books a Selestial demo (docs/sales/demo-confirmed.md). Open to anyone: without a booking it
 * shows the general pre-call page (video, what the call covers, Recruiter at its regular price). A booking
 * comes from the key in the address's fragment, read in the browser and checked by the server; a verified one
 * adds the appointment, the call-prep question and the booked-demo Recruiter price. Never indexed, never
 * cached (src/proxy.ts also sends no-store and no-referrer for this path).
 *
 * The calendar's redirect after booking lands here with the booking's id: GoHighLevel as
 * /demo/confirmed?ghl_contact=<contact id>, Cal.com as ?uid=<booking>&email=…&attendeeName=… . The server turns
 * that id into a confirmation key and redirects to /demo/confirmed#<key> before anything renders, so names and
 * emails leave the address at once (and never reach the browser's history or any analytics). The booking itself
 * is confirmed only by the calendar's webhook (GHL_WEBHOOK_SECRET / CAL_WEBHOOK_SECRET).
 */
export const metadata: Metadata = {
  title: "Your call with Selestial",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function DemoConfirmedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  if (Object.keys(params).length > 0) {
    const uid = ghlUid(first(params.ghl_contact) ?? first(params.contact_id)) ?? first(params.uid) ?? first(params.bookingUid);
    const result = uid ? await confirmBooking(uid, { source: first(params.utm_source), medium: first(params.utm_medium), campaign: first(params.utm_campaign) }) : null;
    // Outside any try: redirect() works by throwing. Every query is dropped either way.
    redirect(result?.status === "ok" ? `/demo/confirmed#${result.key}` : uid ? "/demo/confirmed#booked" : "/demo/confirmed");
  }
  const hosts = hostMap(process.env);
  return (
    <DemoConfirmed
      prices={{ firstMonthCents: RECRUITER_INTRO.firstMonthCents, monthlyCents: PLANS.recruiter.monthlyCents }}
      links={{
        home: hrefFor("/", hosts),
        rebook: hrefFor(BOOK_CALL_PATH, hosts),
        privacy: hrefFor("/privacy", hosts),
        terms: hrefFor("/terms", hosts),
        recruiterSetup: hrefFor("/app/agents/recruiter/setup", hosts),
        recruiterHome: hrefFor("/app/agents/recruiter", hosts),
        recruiterApplicants: hrefFor("/app/agents/recruiter/applicants", hosts),
        recruiterForms: hrefFor("/app/agents/recruiter/forms", hosts),
        recruiterStart: hrefFor("/app/recruiter-start", hosts),
        recruiterRegular: hrefFor(RECRUITER_CTA.path, hosts),
        signIn: hrefFor(AUTH.login, hosts),
      }}
    />
  );
}
