import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { DemoConfirmed } from "@/components/demo/confirmed";
import { AUTH } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";

import { ghlUid } from "../../../../convex/lib/demo/ghl";
import { isIclosedRedirect } from "../../../../convex/lib/prospects/iclosed";

import { confirmBooking } from "./actions";

/**
 * After someone books a Selestial demo (docs/sales/demo-confirmed.md). Open to anyone: without a booking it
 * shows the general pre-call page (video, what the call covers; no Recruiter offer). A booking
 * comes from the key in the address's fragment, read in the browser and checked by the server; a verified one
 * adds the appointment, the call-prep question and the $29 first Recruiter month. Never indexed, never
 * cached (src/proxy.ts also sends no-store and no-referrer for this path).
 *
 * The calendar's redirect after booking lands here with the booking's id: GoHighLevel as
 * /demo/confirmed?ghl_contact=<contact id>, Cal.com as ?uid=<booking>&email=…&attendeeName=… . The server turns
 * that id into a confirmation key and redirects to /demo/confirmed#<key> before anything renders, so names and
 * emails leave the address at once (and never reach the browser's history or any analytics). The booking itself
 * is confirmed only by the calendar's webhook (/webhooks/ghl with the secret made in Staff › Setup funnel, or Cal.com's).
 * iClosed (the launch-period calendar, docs/sales/acquisition.md) is the exception: its call-details widget reads the
 * booking context from this address, so its query (invitee_uuid, event_type_uuid, …) is kept and the page shows that
 * widget. The query names the invitee, so tracking never runs here with it (src/lib/consent/pages.ts).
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
  const hosts = hostMap(process.env);
  // iClosed's confirmation redirect: its call-details widget reads this query, so it stays as iClosed wrote it.
  const iclosed = isIclosedRedirect(params) ? { inviteeUuid: (() => {
    const entry = Object.entries(params).find(([key]) => key.toLowerCase() === "invitee_uuid");
    const value = entry ? first(entry[1]) : undefined;
    return value && /^[A-Za-z0-9-]{8,80}$/.test(value) ? value : null;
  })() } : null;
  if (!iclosed && Object.keys(params).length > 0) {
    const uid = ghlUid(first(params.ghl_contact) ?? first(params.contact_id)) ?? first(params.uid) ?? first(params.bookingUid);
    const result = uid ? await confirmBooking(uid, { source: first(params.utm_source), medium: first(params.utm_medium), campaign: first(params.utm_campaign) }) : null;
    // Outside any try: redirect() works by throwing. Every query is dropped either way.
    redirect(result?.status === "ok" ? `/demo/confirmed#${result.key}` : uid ? "/demo/confirmed#booked" : "/demo/confirmed");
  }
  return (
    <DemoConfirmed
      iclosed={iclosed}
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
