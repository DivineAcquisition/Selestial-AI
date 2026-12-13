import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { DemoConfirmed } from "@/components/demo/confirmed";
import { AUTH } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";

import { trackingTools } from "@/lib/consent/tools";

import { ATTRIBUTION_PARAMS } from "../../../../convex/lib/attribution/model";
import { ghlUid } from "../../../../convex/lib/demo/ghl";

import { confirmBooking } from "./actions";

/**
 * After someone books a Selestial demo (docs/sales/demo-confirmed.md). Open to anyone: without a booking it
 * shows the general pre-call page (video, what the call covers; no Recruiter offer). A booking
 * comes from the key in the address's fragment, read in the browser and checked by the server; a verified one
 * adds the appointment, the call-prep question and the $29 first Recruiter month. Never indexed, never
 * cached (src/proxy.ts also sends no-store and no-referrer for this path).
 *
 * The calendar's redirect after booking lands here with the booking's id: GoHighLevel (historical) as
 * /demo/confirmed?ghl_contact=<contact id>, Cal.com as ?uid=<booking>&email=…&attendeeName=… . The server turns
 * that id into a confirmation key and redirects to /demo/confirmed#<key> before anything renders, so names and
 * emails leave the address at once (and never reach the browser's history or any analytics). The booking itself
 * is confirmed only by the calendar's webhook (Cal.com at /webhooks/cal with CAL_WEBHOOK_SECRET).
 *
 * December 9, 2026: iClosed replaced by Cal.com. The iClosed-specific redirect handling is removed; Cal.com
 * bookings redirect here with uid and are processed the same way as before.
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
  const keys = Object.keys(params);
  if (keys.length > 0) {
    // GHL uid format (historical) or Cal.com uid from redirect
    const uid = ghlUid(first(params.ghl_contact) ?? first(params.contact_id)) ?? first(params.uid) ?? first(params.bookingUid);
    // Only the campaign parameters are passed on (Meta's dynamic ones included); names and emails never are.
    const campaign = new URLSearchParams();
    for (const name of ATTRIBUTION_PARAMS) {
      const value = first(params[name]);
      if (value) campaign.set(name, value.slice(0, 200));
    }
    const result = uid ? await confirmBooking(uid, { source: first(params.utm_source), medium: first(params.utm_medium), campaign: first(params.utm_campaign) }, campaign.toString()) : null;
    // Outside any try: redirect() works by throwing. Every query is dropped either way.
    redirect(result?.status === "ok" ? `/demo/confirmed#${result.key}` : uid ? "/demo/confirmed#booked" : "/demo/confirmed");
  }
  const hosts = hostMap(process.env);
  return (
    <DemoConfirmed
      tools={trackingTools()}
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
        signIn: hrefFor(AUTH.login, hosts),
      }}
    />
  );
}
