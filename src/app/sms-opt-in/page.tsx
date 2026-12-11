import type { Metadata } from "next";
import Link from "next/link";

import { PublicPage } from "@/components/trust/public-page";
import { marketingPageGutter, marketingSectionTitle } from "@/lib/marketing/ui";
import { FACTS } from "@/lib/trust/documents/types";
import { loadPublicTrust } from "@/lib/trust/public";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Text message sign-up",
  description: `How to opt in to text messages from ${FACTS.product}.`,
  alternates: { canonical: "/sms-opt-in" },
};

export const revalidate = 300;

/** The full opt-in wording, shown beside the phone number field exactly as a person sees it. */
const SMS_OPT_IN_CONSENT = `By checking this box, I agree to receive text messages from ${FACTS.product} (${FACTS.entity}) at the mobile number I entered, including account notifications, one-time verification codes, and alerts about work awaiting my approval. Message frequency varies. Msg & data rates may apply. Reply HELP for help or STOP to opt out at any time. Consent is not a condition of any purchase. We will not share mobile information with third parties for promotional or marketing purposes.`;

/** A public page that shows the text opt-in form: the phone number field, the unchecked consent box, and the links. Linked from the carrier (10DLC) campaign registration. */
export default async function SmsOptInPage() {
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <div className={cn(marketingPageGutter, "pb-20 pt-10 sm:pb-28 sm:pt-16")}>
        <div className="mx-auto max-w-xl">
          <p className={sectionLabel}>Text messages</p>
          <h1 className={cn(marketingSectionTitle, "mt-3")}>Get texts from {FACTS.product}</h1>
          <p className="mt-4 text-[15px] leading-7 text-zinc-600">
            Enter your mobile number and agree below. We then text a confirmation code to that number, and you enter it to finish. We never text a number that has not been confirmed.
          </p>

          <form action="/sign-in" method="get" className="mt-8 grid gap-5 rounded-2xl border border-border bg-white p-6 shadow-sm" aria-label="Text message opt-in form">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-zinc-900">Mobile phone number</span>
              <input
                type="tel"
                name="phone"
                inputMode="tel"
                autoComplete="tel"
                placeholder="(512) 555-0100"
                required
                className="h-11 rounded-lg border border-zinc-300 bg-white px-3 text-[15px] text-zinc-900 outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
              />
            </label>

            <label className="flex items-start gap-3 text-sm leading-6 text-zinc-700">
              <input type="checkbox" name="sms_consent" value="yes" className="mt-1.5 size-4 shrink-0" />
              <span>{SMS_OPT_IN_CONSENT}</span>
            </label>
            <p className="-mt-2 text-xs leading-5 text-zinc-500">Optional. You can use {FACTS.product} without agreeing to texts. Program: {FACTS.product} Account Alerts.</p>

            <p className="text-xs leading-5 text-zinc-500">
              See our{" "}
              <Link href="/messaging" className="underline underline-offset-2">
                Messaging practices
              </Link>
              ,{" "}
              <Link href="/terms" className="underline underline-offset-2">
                Terms of Service
              </Link>{" "}
              and{" "}
              <Link href="/privacy" className="underline underline-offset-2">
                Privacy Policy
              </Link>
              .
            </p>

            <button type="submit" className="h-11 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-zinc-800">
              Send me a confirmation code
            </button>
          </form>

          <p className="mt-6 text-sm text-zinc-600">
            Questions? Email <a href={`mailto:${FACTS.supportEmail}`} className="underline underline-offset-2">{FACTS.supportEmail}</a>. {FACTS.entity}, {FACTS.address}.
          </p>
        </div>
      </div>
    </PublicPage>
  );
}
