"use client";

/**
 * The Recruiter Free paywall, in the paywall art ("The art of hiring before you're short."): three short lines of what
 * Recruiter does, then Stripe's card form, one line about the $1 authorization, and one button.
 *
 * The plan is Recruiter Free ($0 a month). Recruiter's paid plan ($49 a month) is only ever an upgrade the Owner
 * chooses later: nothing here starts a paid plan or schedules one.
 *
 * Order, so the card check has a card to check:
 *   1. Stripe's Payment Element saves the card (convex/billingCardUpdate.ts). The number never reaches Selestial.
 *   2. The free start is created (recruiterOffer.startFree) and, once billing has priced it at $0, confirmed: the
 *      Owner's click on the form is the confirmation. A price above $0 is never confirmed from here.
 *   3. The $1 manual authorization runs (convex/billingCardCheck.ts), with the bank's approval in the page when the
 *      bank asks for it. Recruiter Free starts only after the check passes; the page moves on by itself.
 * A company with no Stripe customer yet can't use the in-page form: the same start goes to Stripe's hosted card page.
 */
import { Check } from "@phosphor-icons/react";
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CardForm } from "@/components/app/billing/card-form";
import { AURA_DARK, PaywallArt, Star } from "@/components/app/billing/paywall-art";
import { CardCheckApproval } from "@/components/app/billing/card-check-approval";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { trackDemo } from "@/lib/demo/analytics";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export const AUTHORIZATION_LINE =
  "No charge today. We place a temporary $1 authorization to verify your card and request its release right away.";

/** Three short lines of what Recruiter Free does. */
export const value = (credits: number) => [
  "Screens every applicant and books the interviews",
  "Prepares your application form and the agreement or offer letter for each role",
  `${credits.toLocaleString("en-US")} Selestial Credits a month for its AI work`,
];

/** Which paywall art frames the card form: "art" (the panel beside the form), "summary" or "receipt". */
export type PaywallLayout = "art" | "summary" | "receipt";

export function FreeStartPaywall({
  companyId,
  monthlyCents,
  freeCredits,
  resumeIntentId = null,
  layout = "art",
}: {
  companyId: Id<"companies">;
  monthlyCents: number;
  freeCredits: number;
  resumeIntentId?: Id<"billingIntents"> | null;
  layout?: PaywallLayout;
}) {
  const startFree = useMutation(api.recruiterOffer.startFree);
  const confirm = useMutation(api.billing.confirmIntent);
  const { error, run } = useRun();
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(
    resumeIntentId,
  );
  // Stripe's hosted card page, for a company with no Stripe customer yet.
  const [hosted, setHosted] = useState(false);
  // A new form after a failed check: a fresh card setup, never the old one.
  const [attempt, setAttempt] = useState(0);
  const intent = useQuery(
    api.billing.intent,
    intentId ? { companyId, intentId } : "skip",
  );

  const begin = useCallback(
    () =>
      void run(async () => {
        const id = await startFree({ companyId });
        trackDemo("recruiter_checkout_started", { price: "free" });
        setIntentId(id);
      }),
    [run, startFree, companyId],
  );
  const beginHosted = useCallback(() => {
    setHosted(true);
    begin();
  }, [begin]);

  // Priced by billing at $0: confirmed once. Anything else stays unconfirmed and is shown as a problem.
  const confirmedFor = useRef<string | null>(null);
  const preview = intent?.preview ?? null;
  const free = preview !== null && preview.dueNowCents === 0;
  useEffect(() => {
    if (
      !intent ||
      intent.stage !== "awaiting_confirmation" ||
      !free ||
      confirmedFor.current === intent.id
    )
      return;
    confirmedFor.current = intent.id;
    void run(() => confirm({ companyId, intentId: intent.id }));
  }, [intent, free, run, confirm, companyId]);

  // No card billing can read yet (the hosted path, or a card that billing hasn't seen): Stripe's own page collects it.
  const redirected = useRef(false);
  useEffect(() => {
    if (
      !hosted ||
      intent?.stage !== "card_needed" ||
      !intent.url ||
      redirected.current
    )
      return;
    redirected.current = true;
    window.location.assign(intent.url);
  }, [hosted, intent?.stage, intent?.url]);

  const retry = () => {
    setIntentId(null);
    setHosted(false);
    confirmedFor.current = null;
    redirected.current = false;
    setAttempt((value) => value + 1);
  };

  const stage = intent?.stage ?? null;
  const notFree =
    stage === "awaiting_confirmation" && preview !== null && !free;
  const stopped =
    stage === "failed" ||
    stage === "payment_needed" ||
    notFree ||
    (stage === "card_needed" && !hosted);
  const working = intentId !== null && !stopped && stage !== "done";

  const price = `$${Math.round(monthlyCents / 100)}/month`;
  // The card form and what follows it: the same in every layout. Stripe's fields always sit on a plain surface.
  const checkout = (
    <>
      <div className="mt-2">
        {intentId === null ? (
          <CardForm
            key={attempt}
            bare
            companyId={companyId}
            title="Card for Recruiter Free"
            submitLabel="Verify card and start free"
            note={AUTHORIZATION_LINE}
            onClose={() => undefined}
            onSaved={begin}
            onFallback={beginHosted}
          />
        ) : stage === "checking_card" &&
          intent?.cardCheck?.status === "authenticating" ? (
          <CardCheckApproval intentId={intentId} />
        ) : stopped ? (
          <div className="grid gap-3">
            <p role="alert" className="text-sm text-destructive-foreground">
              {notFree
                ? "Billing priced this above $0, so nothing was started and nothing was charged. Please contact support@selestial.io."
                : (intent?.problem ??
                  "Your card couldn’t be verified. Nothing was charged.")}
            </p>
            {notFree ? null : (
              <div>
                <Button variant="outline" onClick={retry}>
                  Try another card
                </Button>
              </div>
            )}
          </div>
        ) : stage === "done" ? (
          <p role="status" className="text-sm text-strong">
            Your card is verified. Recruiter Free is starting.
          </p>
        ) : working ? (
          <p role="status" className="text-sm text-strong">
            {hosted && stage === "card_needed"
              ? "Opening Stripe’s secure card page…"
              : "Verifying your card…"}
          </p>
        ) : null}
      </div>
      <FormError message={error} />
    </>
  );
  if (layout === "summary") return <SummaryLayout price={price} lines={value(freeCredits)} chips={chips(freeCredits)}>{checkout}</SummaryLayout>;
  if (layout === "receipt") return <ReceiptLayout price={price} lines={value(freeCredits)}>{checkout}</ReceiptLayout>;
  return (
    <section aria-labelledby="free-paywall-title">
      <PaywallArt subject="recruiter" eyebrow="Recruiter Free" title={`Free, then ${price} only if you upgrade`} headingId="free-paywall-title">
        <ValueList lines={value(freeCredits)} />
        {checkout}
      </PaywallArt>
    </section>
  );
}

/** The value, briefly: what Recruiter does, never a promised figure. */
function ValueList({ lines, tone = "page" }: { lines: string[]; tone?: "page" | "aura" }) {
  return (
    <ul className={cn("grid gap-1.5 text-sm", tone === "aura" ? "text-white/85" : "text-[#3D3852] dark:text-white/80")}>
      {lines.map((line) => (
        <li key={line} className="flex gap-2">
          {tone === "aura" ? <Check aria-hidden weight="bold" className="mt-0.5 size-4 shrink-0 text-[#C9B6FF]" /> : <span aria-hidden className="mt-[0.45rem] size-1.5 shrink-0 rounded-[2px] bg-[#7B57FA]" />}
          {line}
        </li>
      ))}
    </ul>
  );
}

function Eyebrow({ onAura = false }: { onAura?: boolean }) {
  return (
    <p className={cn("inline-flex items-center gap-2 text-xs font-semibold tracking-wide uppercase", onAura ? "text-white/75" : "text-[#5E5872] dark:text-white/70")}>
      <span aria-hidden className="size-2.5 rounded-[3px] bg-gradient-to-br from-[#9C7DFF] to-[#3E2A9E] ring-1 ring-white/30" />
      Recruiter Free
    </p>
  );
}

const GRADIENT_LINE = "block bg-[linear-gradient(95deg,#9C7DFF,#6A43F0_45%,#3E2A9E)] bg-clip-text pb-1 text-transparent dark:bg-[linear-gradient(95deg,#D6CCFF,#9A88FC_50%,#7B57FA)]";
const LIGHT_LINE = "block bg-[linear-gradient(95deg,#FFFFFF,#D6CCFF_55%,#A890FF)] bg-clip-text pb-1 text-transparent";

/** The dark aura of the ads, with a few stars. White text reads on it in both themes. */
function DarkAura({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("relative isolate overflow-hidden text-white", className)}>
      <div aria-hidden className="absolute -inset-[20%] -z-10 blur-[30px]" style={{ background: AURA_DARK }} />
      <Star className="top-[14%] right-[12%] size-9 text-white drop-shadow-[0_0_14px_rgba(255,255,255,0.7)]" />
      <Star className="top-[42%] right-[30%] size-3 text-white/80" />
      <Star className="right-[8%] bottom-[18%] size-2 text-white/70" />
      {children}
    </div>
  );
}

/**
 * Options 1 and 2. Wide: the headline and the card form on the left; the order summary in white on the dark aura on
 * the right. Phone: a short aura band with the headline, the value as small chips, then the form, near the top.
 */
function SummaryLayout({ price, lines, chips, children }: { price: string; lines: string[]; chips: string[]; children: React.ReactNode }) {
  return (
    <section aria-labelledby="free-paywall-title" className="grid overflow-hidden rounded-2xl bg-gradient-to-b from-[#FCFBFF] to-[#F7F5FC] text-[#100D1C] ring-1 ring-[#7B57FA]/15 md:grid-cols-[1fr_0.9fr] md:gap-3 md:p-3 dark:from-[#0C0A1E] dark:to-[#0A0918] dark:text-white dark:ring-white/10">
      {/* Phone: the short band. */}
      <DarkAura className="px-5 pt-5 pb-6 md:hidden">
        <Eyebrow onAura />
        <p aria-hidden className="mt-2 font-heading text-2xl leading-[1.05] font-bold tracking-tight">
          <span className="block">The art of</span>
          <span className={LIGHT_LINE}>hiring before you&apos;re short.</span>
        </p>
        <p className="mt-2 text-sm font-semibold">$0 today · {price} only if you upgrade</p>
      </DarkAura>
      <div className="grid content-start gap-4 p-5 sm:p-6 md:py-8">
        <div className="hidden md:grid md:gap-3">
          <Eyebrow />
          <h2 id="free-paywall-title" className="font-heading text-[2.1rem] leading-[1.04] font-bold tracking-tight">
            <span className="block">The art of</span>
            <span className={GRADIENT_LINE}>hiring before you&apos;re short.</span>
          </h2>
        </div>
        <h2 className="sr-only md:hidden">Start Recruiter Free</h2>
        {/* Phone: the value as chips, so the card fields come up sooner. */}
        <ul className="flex flex-wrap gap-1.5 md:hidden">
          {chips.map((chip) => (
            <li key={chip} className="rounded-full bg-[#7B57FA]/10 px-2.5 py-1 text-xs font-medium text-[#3E2A9E] dark:bg-white/10 dark:text-white/85">
              {chip}
            </li>
          ))}
        </ul>
        <div>{children}</div>
      </div>
      {/* Wide: the order summary on the aura. */}
      <DarkAura className="hidden rounded-xl p-8 md:flex md:flex-col md:justify-end">
        <p className="text-sm font-semibold text-white/75">Recruiter Free</p>
        <p className="mt-1 font-heading text-5xl font-bold tracking-tight">$0 today</p>
        <p className="mt-1 text-sm text-white/75">{price} only if you upgrade</p>
        <div aria-hidden className="my-6 h-px bg-white/15" />
        <ValueList lines={lines} tone="aura" />
      </DarkAura>
    </section>
  );
}

/** The same value as short chips, for the phone. */
const chips = (credits: number) => ["Screens applicants", "Books interviews", "Drafts your documents", `${credits.toLocaleString("en-US")} credits a month`];

/**
 * Option 3. A dark aura panel carries the phrase, "$0 today" and the value; the white card form lies over its edge
 * like a receipt. On a phone the form overlaps the bottom of the panel.
 */
function ReceiptLayout({ price, lines, children }: { price: string; lines: string[]; children: React.ReactNode }) {
  return (
    <section aria-labelledby="free-paywall-title" className="relative md:pr-4">
      <DarkAura className="rounded-2xl px-6 pt-7 pb-16 md:min-h-[33rem] md:py-12 md:pr-[25rem] md:pl-10">
        <Eyebrow onAura />
        <h2 id="free-paywall-title" className="mt-3 font-heading text-[2rem] leading-[1.04] font-bold tracking-tight sm:text-[2.4rem]">
          <span className="block">The art of</span>
          <span className={LIGHT_LINE}>hiring before you&apos;re short.</span>
        </h2>
        <p className="mt-4 font-heading text-4xl font-bold tracking-tight">$0 today</p>
        <p className="mt-1 text-sm text-white/75">{price} only if you upgrade</p>
        <div className="mt-5">
          <ValueList lines={lines} tone="aura" />
        </div>
      </DarkAura>
      {/* The form lies over the panel's edge, like a receipt on the art. */}
      <div className="relative mx-3 -mt-10 rounded-2xl bg-white p-5 shadow-[0_30px_70px_-30px_rgba(16,10,60,0.55)] ring-1 ring-black/5 sm:p-6 md:absolute md:top-1/2 md:right-0 md:mx-0 md:mt-0 md:w-[23rem] md:-translate-y-1/2 dark:bg-[#0F0D22] dark:ring-white/10">
        <p className="mb-4 text-sm font-semibold text-strong">Your card</p>
        {children}
      </div>
    </section>
  );
}
