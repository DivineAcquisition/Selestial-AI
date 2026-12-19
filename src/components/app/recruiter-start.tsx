"use client";

/**
 * /app/recruiter-start: the introductory Recruiter offer ($39 first month, then $49) inside the workspace
 * (convex/recruiterOffer.ts).
 *
 * Arrives from the /recruiter landing page, or from the demo confirmation page with ?handoff=<key>, through account
 * creation or sign-in. The key
 * links the verified booking to this company (Owner only) and leaves the address bar at once. Everything shown
 * is decided on the server: whether the $39 month is available, whether a purchase is still being confirmed,
 * and whether Recruiter is active. The purchase is the existing billing dialog (IntentDialog): Autumn shows the
 * exact charge, taxes included where they apply, before anything is paid.
 *
 * After a purchase this page is also Recruiter's guided setup (src/components/app/recruiter/onboarding.tsx):
 * checkout returns here for the same company, the page waits for billing to confirm the payment (it never
 * asks to buy again while it waits), and then leads the Owner through setup to a live application.
 */
import { AuraStrip } from "@/components/app/billing/paywall-art";
import { useMutation, useQuery } from "convex/react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useConfirmationPolling } from "@/components/app/billing/use-billing-refresh";
import { useCompany } from "@/components/app/company";
import { Completed, GuidedSetup, StaffStatus } from "@/components/app/recruiter/onboarding";
import { FormError, messageOf, useRun } from "@/components/app/form";
import { PaymentReturn, usePurchaseReturn } from "@/components/app/billing/payment-return";
import { IntentDialog } from "@/components/app/settings/billing";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trackDemo, trackOnce } from "@/lib/demo/analytics";
import { useQuietly } from "@/lib/app/report-failure";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { planName } from "../../../convex/lib/subscriptions/names";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

const WHY_NOT: Record<string, { title: string; body: string }> = {
  closed: { title: "Online checkout for Recruiter isn’t open yet", body: "Nothing has been charged. Book a call and we’ll set Recruiter up with you; if you already booked a demo, it’s still on." },
  used: { title: "This company has already used the introductory month", body: "The $39 first month is once per company." },
  not_new: { title: "The introductory month is for companies new to Recruiter", body: "This company has had Recruiter before, so the $39 first month doesn’t apply." },
};

export function RecruiterStart() {
  const quietly = useQuietly();
  const { companyId, name, role } = useCompany();
  const router = useRouter();
  const owner = role === "owner";
  const link = useMutation(api.recruiterOffer.linkBooking);
  const start = useMutation(api.recruiterOffer.start);
  const startRegular = useMutation(api.recruiterOffer.startRegular);
  const startFree = useMutation(api.recruiterOffer.startFree);
  const enter = useMutation(api.recruiterOffer.enter);
  const state = useQuery(api.recruiterOffer.state, { companyId });
  const setup = useQuery(api.setup.state, { companyId });
  const { busy, error, run } = useRun();
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(null);
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  const linked = useRef(false);
  const purchase = usePurchaseReturn();
  // Came from "Get My Free AI Recruiter" (lib/recruiter-offer/content.ts RECRUITER_FREE_START).
  const [cameForFree] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("offer") === "free");

  // Came here for Recruiter: its own guided setup starts (or resumes); the full-platform setup isn't forced.
  const onboarding = useQuery(api.recruiterOnboarding.state, { companyId });
  const entered = useRef(false);
  useEffect(() => {
    if (!owner || entered.current) return;
    entered.current = true;
    quietly(enter({ companyId }), "recruiter.start.enter");
  }, [owner, companyId, enter, quietly]);

  // Back from checkout: the return proves nothing, so the page waits for billing to confirm it, asking
  // billing to check again a few times (it is limited on the server), and never offers to buy again meanwhile.
  const [returnedFromCheckout] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("checkout") === "returned");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") !== "returned") return;
    params.delete("checkout");
    params.delete("company");
    const rest = params.toString();
    router.replace(rest ? `/app/recruiter-start?${rest}` : "/app/recruiter-start");
  }, [router]);
  const verified = onboarding?.verified === true || state?.active === true;
  // Back from checkout and not confirmed yet: billing is read on the shared, bounded schedule (use-billing-refresh.ts).
  const confirming = useConfirmationPolling(companyId, returnedFromCheckout && !verified && owner);

  useEffect(() => {
    if (!owner || linked.current) return;
    const handoff = new URLSearchParams(window.location.search).get("handoff");
    if (!handoff) return;
    linked.current = true;
    link({ companyId, handoff })
      .then((result) => {
        if (result.status === "expired") setLinkProblem("That link from your confirmation page has expired. Open your confirmation page again and choose Start Recruiter.");
        if (result.status === "linked_elsewhere") setLinkProblem("That booking is already connected to another company.");
      })
      .catch((caught: unknown) => setLinkProblem(messageOf(caught)))
      // The key has done its job: it leaves the address bar and the history.
      .finally(() => router.replace("/app/recruiter-start"));
  }, [owner, companyId, link, router]);

  useEffect(() => {
    if (state?.active && state.introMonth) trackOnce("recruiter_purchase_verified", `company-${companyId}`, { offer: "demo-intro" });
    if (state?.progress?.kind === "ready") trackOnce("recruiter_onboarding_completed", `company-${companyId}`);
  }, [state?.active, state?.introMonth, state?.progress?.kind, companyId]);

  const fullScreen = setup?.required === true || setup?.recruiterRequired === true || (setup?.recruiter !== null && setup?.recruiter !== undefined && setup.recruiter.status !== "complete");
  const live = onboarding && onboarding.exists ? onboarding : null;
  const guided = live && live.status !== "purchase" ? live : null;
  const verifying = returnedFromCheckout && !verified;
  // The guided setup has Recruiter's workspace beside the form on a wide screen.
  const wide = Boolean(guided && owner && guided.status !== "complete");
  return (
    <div className={fullScreen ? "min-h-screen bg-[#f8f9fc]" : undefined}>
      {fullScreen ? (
        <header className="border-b border-border bg-white px-5 py-4 sm:px-8">
          <div className={`mx-auto flex items-center justify-between ${wide ? "max-w-6xl" : "max-w-3xl"}`}>
            <Logo />
            <span className="text-xs font-semibold text-[#5126c7]">Recruiter setup</span>
          </div>
        </header>
      ) : null}
      <main className={`mx-auto grid gap-6 px-4 py-8 sm:px-8 sm:py-10 ${wide ? "max-w-6xl" : "max-w-3xl"}`}>
        <div className="flex items-center gap-4">
          <Image src="/agents/recruiter.webp" alt="" width={128} height={128} className="size-14 rounded-full ring-2 ring-[#eee8ff]" />
          <div>
            <p className="text-sm text-muted-foreground">Recruiter for</p>
            <h1 className="font-heading text-3xl tracking-tight text-strong">{name}</h1>
          </div>
        </div>
        {linkProblem ? (
          <p role="alert" className="rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-strong">
            {linkProblem}
          </p>
        ) : null}
        {purchase && owner ? <PaymentReturn purchase={purchase} confirmedText="Billing confirmed your Recruiter subscription. Your invoice is in Plan & Usage → Billing. Set up your Recruiter below: the first setup is free, up to 40 setup answers, and uses no credits." /> : null}
        {intentId ? <IntentDialog intentId={intentId} onClose={() => setIntentId(null)} /> : null}
        {!state || onboarding === undefined ? (
          <Skeleton className="h-48 rounded-2xl" />
        ) : guided && !owner ? (
          <StaffStatus state={guided} />
        ) : guided && guided.status === "complete" ? (
          <Completed state={guided} />
        ) : guided ? (
          <GuidedSetup state={guided} />
        ) : verifying ? (
          <Card title="Confirming your purchase">
            <p>{confirming.exhausted ? "Billing hasn't confirmed your payment yet. Some banks take a few minutes. There's no need to buy again: check again shortly, or contact support with the time you paid." : "Thanks. Billing is confirming your payment. This usually takes a few seconds, and this page moves on by itself. There's no need to buy again."}</p>
            {owner ? (
              <div>
                <Button variant="outline" loading={confirming.checking} onClick={() => void confirming.checkNow()}>
                  Check again
                </Button>
                {confirming.problem ? <p role="alert" className="mt-1 text-xs text-destructive-foreground">{confirming.problem}</p> : null}
              </div>
            ) : null}
          </Card>
        ) : (
          <Body state={state} owner={owner} busy={busy} cameForFree={cameForFree} onStart={() => void run(async () => { const id = await start({ companyId }); trackDemo("recruiter_checkout_started"); setIntentId(id); })} onStartRegular={() => void run(async () => { const id = await startRegular({ companyId }); trackDemo("recruiter_checkout_started", { price: "regular" }); setIntentId(id); })} onStartFree={() => void run(async () => { const id = await startFree({ companyId }); trackDemo("recruiter_checkout_started", { price: "free" }); setIntentId(id); })} onContinue={(id) => { const next = id ?? state.openIntentId; if (next) setIntentId(next); }} onRefresh={() => void confirming.checkNow()} />
        )}
        <FormError message={error} />
      </main>
    </div>
  );
}

type State = NonNullable<ReturnType<typeof useQuery<typeof api.recruiterOffer.state>>>;

function Terms({ state }: { state: State }) {
  return (
    <ul className="grid gap-1.5 text-sm">
      <li>Recruiter only: other agents, Company Chat and the rest of the platform come with Operate.</li>
      <li>{state.terms.credits ? `${state.terms.credits.toLocaleString("en-US")} Selestial Credits a month for Recruiter’s AI work.` : "A monthly allowance of Selestial Credits."}</li>
      <li>Your first Recruiter setup is free: preparing your role, application form and contractor agreement with Recruiter uses no credits, up to 40 setup answers.</li>
      <li>Texts and email are charged separately from a prepaid messaging balance.</li>
      <li>Cancel any time in Plan &amp; Usage; access continues to the end of the month you paid for.</li>
    </ul>
  );
}

/** On Recruiter Free: the paid Recruiter plan, offered as the upgrade (the $39 first month when it still applies). */
export function FreeUpgrade({ state, owner, busy, onStart, onStartRegular }: { state: State; owner: boolean; busy: boolean; onStart: () => void; onStartRegular: () => void }) {
  if (!owner) return null;
  const intro = state.eligibility === "eligible";
  if (!intro && !state.regular) return null;
  return (
    <AuraStrip className="mt-2 grid gap-3 p-5 pr-12 text-sm">
      <p>
        <span className="font-semibold">You’re on Recruiter Free: {state.terms.freeCredits.toLocaleString("en-US")} credits a month.</span>{" "}
        <span className="text-white/75">
          Recruiter is {intro ? `${usd(state.terms.firstMonthCents)} for your first month, then ${usd(state.terms.monthlyCents)}` : usd(state.terms.monthlyCents)} a month with {state.terms.credits ? state.terms.credits.toLocaleString("en-US") : "more"} credits.
        </span>
      </p>
      <div>
        <Button variant="outline" loading={busy} onClick={intro ? onStart : onStartRegular} className="border-transparent bg-white text-[#2A1C78] hover:bg-[#F3EFFF] dark:bg-white dark:text-[#2A1C78] dark:hover:bg-[#F3EFFF]">
          Upgrade to Recruiter
        </Button>
      </div>
    </AuraStrip>
  );
}

function Card({ title, children, tone = "plain" }: { title: string; children: React.ReactNode; tone?: "plain" | "accent" }) {
  return (
    <section role="status" aria-live="polite" className={tone === "accent" ? "rounded-2xl border border-[#e2d9ff] bg-white p-6 shadow-[0_24px_60px_-44px_rgba(81,38,199,0.55)]" : "rounded-2xl border border-border bg-white p-6"}>
      <h2 className="font-heading text-xl tracking-tight text-strong">{title}</h2>
      <div className="mt-2 grid gap-3 text-[15px] leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}

const cta = "inline-flex h-11 items-center justify-center rounded-[10px] bg-[#6838ef] px-5 text-[15px] font-medium text-white transition-colors hover:bg-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
const secondary = "inline-flex h-11 items-center justify-center rounded-[10px] border border-border bg-white px-5 text-[15px] font-medium text-strong hover:bg-[#f8f9fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";

function Ready({ state }: { state: State }) {
  const progress = state.progress;
  if (progress?.kind === "ready")
    return (
      <div className="flex flex-wrap gap-3">
        <Link href={progress.applications === 0 ? "/app/agents/recruiter/forms" : "/app/agents/recruiter/applicants"} className={cta}>
          {progress.applications === 0 ? "Share your application form" : `Review ${progress.applications} ${progress.applications === 1 ? "application" : "applications"}`}
        </Link>
        <Link href="/app/agents/recruiter" className={secondary}>
          Open Recruiter
        </Link>
      </div>
    );
  return (
    <div>
      <Link href="/app/agents/recruiter/hiring-setup" className={cta} onClick={() => trackDemo("recruiter_onboarding_started")}>
        {progress?.kind === "started" ? "Continue setup" : "Set up my Recruiter"}
      </Link>
    </div>
  );
}

function Body({ state, owner, busy, cameForFree = false, onStart, onStartRegular, onStartFree, onContinue, onRefresh }: { state: State; owner: boolean; busy: boolean; cameForFree?: boolean; onStart: () => void; onStartRegular: () => void; onStartFree: () => void; onContinue: (id?: Id<"billingIntents">) => void; onRefresh: () => void }) {
  // Someone who came for Recruiter Free is never shown a paid start unless they choose to see one.
  const [paidChosen, setPaidChosen] = useState(false);
  if (state.plan === "essentials" || state.plan === "operate" || state.plan === "expand")
    return (
      <Card title="Recruiter is included in your plan">
        <p>There’s nothing to buy. Recruiter is part of {planName(state.plan)}.</p>
        <Ready state={state} />
      </Card>
    );
  if (state.active)
    return (
      <Card title={state.progress?.kind === "ready" ? "Your Recruiter is set up" : "Your Recruiter is ready to set up."} tone="accent">
        <p>{state.progress?.kind === "ready" ? (state.progress.applications === 0 ? "Next: share your application form so applicants start arriving." : "Your applicants are waiting in Recruiter.") : state.booking ? "Tell us about your next hire so we can make your demo more relevant." : "Tell Recruiter about your next hire and it prepares your role, application form and agreement."}</p>
        {state.introMonth && state.renewsAt ? <p className="text-sm">Your first month is {usd(state.terms.firstMonthCents)}. From {day(state.renewsAt)}, Recruiter is {usd(state.terms.monthlyCents)} a month until you cancel.</p> : null}
        {state.booking?.focus ? <p className="text-sm">For your demo, you told us you’d most like help with: {state.booking.focus.toLowerCase()}</p> : null}
        <Ready state={state} />
        {state.free ? <FreeUpgrade state={state} owner={owner} busy={busy} onStart={onStart} onStartRegular={onStartRegular} /> : null}
      </Card>
    );
  if (state.startingFree)
    return (
      <Card title="Starting Recruiter Free">
        <p>Billing is setting up your free plan. Every plan needs a card on file: we place a $1.00 hold to check it and release it right away. Nothing is charged, and this page moves on by itself.</p>
        {state.freeIntentId && owner ? (
          <div>
            <Button variant="default" onClick={() => state.freeIntentId && onContinue(state.freeIntentId)}>
              Continue
            </Button>
          </div>
        ) : null}
      </Card>
    );
  if (state.processing)
    return (
      <Card title="Your payment is being confirmed">
        <p>There’s no need to buy again. Recruiter turns on as soon as billing confirms the payment; this page updates by itself.</p>
        <div className="flex flex-wrap gap-3">
          {state.openIntentId && owner ? (
            <Button variant="default" onClick={() => onContinue()}>
              Continue the purchase
            </Button>
          ) : null}
          {owner ? (
            <Button variant="outline" loading={busy} onClick={onRefresh}>
              I’ve paid, check again
            </Button>
          ) : null}
        </div>
      </Card>
    );
  if (!owner)
    return (
      <Card title="Only the company Owner can start Recruiter">
        <p>Subscriptions are managed by the Owner. Ask them to open this page, or to start Recruiter from Plan &amp; Usage.</p>
      </Card>
    );
  if (cameForFree && !state.freeAvailable && !paidChosen)
    return (
      <Card title="Recruiter Free isn’t available for this account right now">
        <p>Nothing has been charged, and nothing will be unless you choose a paid plan. This can happen while Recruiter Free is being switched on, or if this company already had a plan.</p>
        <p className="text-sm">You can write to support@selestial.io and we’ll sort it out, or look at the paid options.</p>
        <div>
          <Button className="h-11 px-5 text-[15px]" variant="outline" onClick={() => setPaidChosen(true)}>
            See paid options
          </Button>
        </div>
      </Card>
    );
  if (state.freeAvailable)
    return (
      <Card title="Start Recruiter free" tone="accent">
        <p>No card and no charge. Recruiter screens applicants, books interviews and keeps your hiring moving, with {state.terms.freeCredits.toLocaleString("en-US")} Selestial Credits a month for its AI work.</p>
        <ul className="grid gap-1.5 text-sm">
          <li>Your first Recruiter setup is free: preparing your role, application form and contractor agreement uses no credits, up to 40 setup answers.</li>
          <li>When the month’s credits run out, Recruiter pauses its AI work until they reset, or until you upgrade: Recruiter is {usd(state.terms.monthlyCents)} a month with {state.terms.credits ? state.terms.credits.toLocaleString("en-US") : "more"} credits.</li>
          <li>Texts and email are charged separately from a prepaid messaging balance.</li>
        </ul>
        <div>
          <Button className="h-11 px-5 text-[15px]" variant="default" loading={busy} onClick={onStartFree}>
            Start Recruiter free
          </Button>
        </div>
      </Card>
    );
  if (state.eligibility !== "eligible" && state.regular)
    return (
      <Card title={`Start Recruiter — ${usd(state.terms.monthlyCents)}/month`} tone="accent">
        <p>Recurring monthly subscription. You’ll see the exact charge, including any tax, before you pay.</p>
        <Terms state={state} />
        <div>
          <Button className="h-11 px-5 text-[15px]" variant="default" loading={busy} onClick={onStartRegular}>
            Start Recruiter — {usd(state.terms.monthlyCents)}/month
          </Button>
        </div>
      </Card>
    );
  if (state.eligibility !== "eligible") {
    const why = WHY_NOT[state.eligibility] ?? { title: "The introductory month isn’t available", body: "Nothing has been charged." };
    return (
      <Card title={why.title}>
        <p>{why.body}</p>
      </Card>
    );
  }
  return (
    <Card title={`Start Recruiter for ${usd(state.terms.firstMonthCents)}`} tone="accent">
      <p>
        {usd(state.terms.firstMonthCents)} for your first month, then {usd(state.terms.monthlyCents)}/month. Recurring subscription. You’ll see the exact charge, including any tax, before you pay.
      </p>
      <Terms state={state} />
      {state.booking ? <p className="text-sm text-strong">Optional. Your demo stays confirmed whether you purchase or not.</p> : null}
      <div>
        <Button className="h-11 px-5 text-[15px]" variant="default" loading={busy} onClick={onStart}>
          Start Recruiter for {usd(state.terms.firstMonthCents)}
        </Button>
      </div>
    </Card>
  );
}
