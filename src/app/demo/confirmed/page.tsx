import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { DemoConfirmed } from "@/components/demo/confirmed";
import { AUTH } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";

import { trackingTools } from "@/lib/consent/tools";

import { ghlUid } from "../../../../convex/lib/demo/ghl";
import { ICLOSED_CONTEXT_PARAMS, iclosedContext, iclosedUid } from "../../../../convex/lib/demo/iclosed";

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
 *
 * iClosed (/ai-team's first calendar) redirects here with its booking's parameters, including the invitee's name,
 * email and phone. Its call-details widget reads the booking from THIS page's query string, so the server keeps
 * only iClosed's opaque ids and the event's times (convex/lib/demo/iclosed.ts iclosedContext), drops everything
 * else, issues a confirmation key for `icl_<previewId>`, and redirects to /demo/confirmed?<kept>&icl=1#<key>. The
 * page removes those parameters from the address as soon as the widget has been created
 * (docs/marketing/ai-team-campaign.md).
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
  const iclosed = iclosedContext(params);
  const kept = new Set<string>([...ICLOSED_CONTEXT_PARAMS, "icl"]);
  // Already cleaned and confirmed by the step below: render, keeping only iClosed's context for its widget.
  const settled = iclosed && first(params.icl) === "1" && keys.every((name) => kept.has(name));
  if (iclosed && !settled) {
    const uid = iclosedUid(iclosed.get("previewId"))!;
    const result = await confirmBooking(uid, { source: first(params.utm_source), medium: first(params.utm_medium), campaign: first(params.utm_campaign) });
    iclosed.set("icl", "1");
    redirect(result.status === "ok" ? `/demo/confirmed?${iclosed.toString()}#${result.key}` : `/demo/confirmed?${iclosed.toString()}`);
  }
  if (keys.length > 0 && !settled) {
    const uid = ghlUid(first(params.ghl_contact) ?? first(params.contact_id)) ?? first(params.uid) ?? first(params.bookingUid);
    const result = uid ? await confirmBooking(uid, { source: first(params.utm_source), medium: first(params.utm_medium), campaign: first(params.utm_campaign) }) : null;
    // Outside any try: redirect() works by throwing. Every query is dropped either way.
    redirect(result?.status === "ok" ? `/demo/confirmed#${result.key}` : uid ? "/demo/confirmed#booked" : "/demo/confirmed");
  }
  const hosts = hostMap(process.env);
  return (
    <DemoConfirmed
      tools={trackingTools()}
      iclosed={settled ? iclosed!.toString() : null}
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
