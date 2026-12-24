import type { Metadata } from "next";
import Link from "next/link";

import { PublicPage } from "@/components/trust/public-page";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";
import { marketingPageGutter, marketingSectionTitle } from "@/lib/marketing/ui";
import { FACTS } from "@/lib/trust/documents/types";
import { loadPublicTrust } from "@/lib/trust/public";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

import { appointmentText, SMS_WORDING, type Appointment } from "../../../../convex/lib/demo/sequence/copy";

export const metadata: Metadata = {
  title: "Texts about your booked call",
  description: `How to agree to texts about a call you booked with ${FACTS.product}, what they say, and how to stop them.`,
  alternates: { canonical: "/sms-opt-in/calls" },
};

export const revalidate = 300;

/** A made-up call, so the samples are the real words (convex/lib/demo/sequence/copy.ts), never a copy of them. */
const SAMPLE: Appointment = { now: Date.UTC(2027, 0, 12, 18, 45), start: Date.UTC(2027, 0, 12, 19), end: Date.UTC(2027, 0, 12, 19, 30), zone: "America/New_York", joinUrl: "https://meet.google.com/abc-defg-hij", reschedule: null, cancel: null, manage: null };
const SAMPLES = (["join", "text_rescheduled", "text_canceled"] as const).map((kind) => appointmentText(kind, SAMPLE, { linksAllowed: true, inviteVerified: true })).filter((text) => text !== null);

/**
 * How people agree to texts about a booked sales call. The box itself is on the confirmation page someone reaches only
 * by booking (src/components/demo/confirmed.tsx, Texts), so this page shows it, in the same words, to anyone who asks:
 * linked from the number's carrier registration (docs/sales/call-texts.md). It collects nothing.
 */
export default async function CallTextsPage() {
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <div className={cn(marketingPageGutter, "pb-20 pt-10 sm:pb-28 sm:pt-16")}>
        <div className="mx-auto max-w-xl">
          <p className={sectionLabel}>Text messages</p>
          <h1 className={cn(marketingSectionTitle, "mt-3")}>Texts about your booked call</h1>
          <p className="mt-4 text-[15px] leading-7 text-zinc-600">
            When you <Link href={BOOK_CALL_PATH} className="underline underline-offset-2">book a call with {FACTS.product}</Link>, the page that confirms it asks whether you want texts about that one appointment. Booking a call, or giving a phone number, never signs you up. The box starts empty, and your call goes ahead either way.
          </p>

          <figure className="mt-8 grid gap-4 rounded-2xl border border-border bg-white p-6 shadow-sm">
            <figcaption className="text-sm font-medium text-zinc-900">What you see after booking</figcaption>
            <p className="text-lg font-semibold tracking-tight text-zinc-900">Want a text before the call?</p>
            <label className="flex items-start gap-3 text-sm leading-6 text-zinc-700">
              <input type="checkbox" disabled className="mt-1.5 size-4 shrink-0" />
              <span>{SMS_WORDING}</span>
            </label>
            <p className="text-xs leading-5 text-zinc-500">
              Then you type the mobile number you booked with and press “Text me about this call”. See our{" "}
              <Link href="/privacy" className="underline underline-offset-2">
                Privacy Policy
              </Link>{" "}
              and{" "}
              <Link href="/terms" className="underline underline-offset-2">
                Terms of Service
              </Link>
              .
            </p>
          </figure>

          <h2 className="mt-10 text-lg font-semibold tracking-tight text-zinc-900">What the texts say</h2>
          <ul className="mt-3 grid gap-3">
            {SAMPLES.map((text) => (
              <li key={text} className="rounded-xl bg-zinc-100 px-4 py-3 text-sm leading-6 text-zinc-800">
                {text}
              </li>
            ))}
          </ul>

          <h2 className="mt-10 text-lg font-semibold tracking-tight text-zinc-900">The terms</h2>
          <ul className="mt-3 grid list-disc gap-2 pl-5 text-sm leading-6 text-zinc-600">
            <li>
              Program: {FACTS.product} Call Reminders, from {FACTS.entity}. Reminders and schedule changes for the call you booked, and nothing promotional.
            </li>
            <li>Message frequency varies with your appointment. Message and data rates may apply. Carriers are not liable for delayed or undelivered messages.</li>
            <li>Reply STOP to any of these texts to stop them, or uncheck the box on your confirmation page. Reply HELP for help.</li>
            <li>Mobile numbers and text message consent are never sold or shared with third parties or affiliates for marketing or promotional purposes.</li>
          </ul>

          <p className="mt-8 text-sm text-zinc-600">
            Questions? Email{" "}
            <a href={`mailto:${FACTS.supportEmail}`} className="underline underline-offset-2">
              {FACTS.supportEmail}
            </a>
            . {FACTS.entity}, {FACTS.address}.
          </p>
        </div>
      </div>
    </PublicPage>
  );
}
