"use client";

import { CardCheckApproval } from "@/components/app/billing/card-check-approval";
import { changes, included } from "@/components/app/billing/plan-diff";
import { PlanChanges } from "@/components/app/billing/plan-changes";
import { ContinueAfterUpgrade } from "@/components/app/billing/continue-after-upgrade";
import { TeamOnPlan } from "@/components/app/billing/team-on-plan";
import { ReferEarnCard } from "@/components/partners/refer-earn";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { AiFeatures } from "@/components/app/billing/ai-features";
import { CardForm, CARD_SETUP_PARAM } from "@/components/app/billing/card-form";
import { CreditCheckout } from "@/components/app/billing/checkout/credit-checkout";
import { methodName, price } from "@/components/app/billing/checkout/format";
import { CardCheckNote, continueLabel, HostedProgress, NextStepNote, purchaseWords, useGoOnce } from "@/components/app/billing/checkout/hosted";
import { CheckoutStatus, DEFAULT_CARD_USES, OrderSummary, PaymentMethodRow, PaymentTerms, willCharge, type SummaryRow } from "@/components/app/billing/checkout/parts";
import { OpenPurchases, useCreditCheckout } from "@/components/app/billing/checkout/provider";
import { PayInvoice } from "@/components/app/billing/pay-invoice";
import { BillingWorkspace } from "@/components/app/billing/workspace";
import { CancelFlowDialog, usd } from "@/components/app/billing/cancel-flow";
import { EarlyOfferConfirmNote, EarlyPriceLine } from "@/components/app/billing/early-offer";
import { ImpactTab } from "@/components/app/billing/impact";
import { ExpandWaitlistCard } from "@/components/app/subscriptions/waitlist-card";
import { MessagingTab, ThreeBalances } from "@/components/app/billing/messaging";
import { PaymentReturn, usePurchaseReturn } from "@/components/app/billing/payment-return";
import { useBillingRefresh } from "@/components/app/billing/use-billing-refresh";
import { UsageDashboard } from "@/components/app/billing/usage";
import { AvatarStack, CreditRing, HeroCard, HeroStat, Motion, SegmentedTabs } from "@/components/app/billing/visuals";
import { useCompany } from "@/components/app/company";
import { NeedHelp } from "@/components/app/help/need-help";
import { FormError, useRun } from "@/components/app/form";
import { useHostedCardPage } from "@/components/app/billing/hosted-card";
import { Guard } from "@/components/app/settings/guard";
import { Panel } from "@/components/app/shell";
import { Check, ChevronRight, Coins, Gauge, MessageSquareText, ShieldCheck, TrendingUp, Wallet } from "@/components/icons";
import { agentPath } from "@/lib/app/navigation";
import type { AgentId } from "../../../../convex/lib/billing/catalog";
import { EARLY_OFFER, PUBLIC_MONTHLY_CENTS } from "../../../../convex/lib/billing/publicCatalog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import { cn } from "@/lib/utils";
import { journeyArgs } from "@/lib/attribution/browser";
import { useQuietly, useReportFailure } from "@/lib/app/report-failure";

import { formatUnits } from "../../../../convex/lib/messagingBilling/money";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { APPROVED_INCLUDED_CREDITS, RECRUITER_INTRO } from "../../../../convex/lib/billing/catalog";
import { planName } from "../../../../convex/lib/subscriptions/names";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.billing.planAndUsage>>>;
type Connected = Extract<Data, { connected: true }>;

const day = (at: number | null | undefined) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const n = (value: number) => value.toLocaleString("en-US");

/** Settings → Plan & Usage. Only the Owner reaches the query: for anyone else it is skipped, never sent. */
type Tab = "plan" | "usage" | "messaging" | "billing" | "impact";
const tabOf = (params: URLSearchParams | null): Tab => {
  const value = params?.get("tab");
  return value === "usage" || value === "messaging" || value === "billing" || value === "impact" ? value : "plan";
};
function useTab(): Tab {
  return tabOf(useSearchParams());
}

const TABS = [
  { id: "plan", label: "Plan", href: "/app/settings/billing?tab=plan", icon: Wallet },
  { id: "usage", label: "AI credits", href: "/app/settings/billing?tab=usage", icon: Gauge },
  { id: "messaging", label: "Messaging", href: "/app/settings/billing?tab=messaging", icon: MessageSquareText },
  { id: "billing", label: "Billing", href: "/app/settings/billing?tab=billing", icon: Coins },
  { id: "impact", label: "Impact", href: "/app/settings/billing?tab=impact", icon: TrendingUp },
] as const;

function Tabs() {
  return <SegmentedTabs label="Plan & usage sections" tabs={TABS} active={useTab()} />;
}

function PlanUsageInner() {
  const { companyId, role } = useCompany();
  const params = useSearchParams();
  const data = useQuery(api.billing.planAndUsage, role === "owner" ? { companyId } : "skip");
  if (role !== "owner") return <OwnerOnly what="Plan & usage" />;
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <Motion>
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
      {tabOf(params) === "plan" ? <ContinueAfterUpgrade /> : null}
      {!data.connected && tabOf(params) === "impact" ? (
        <>
          <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-strong">Billing isn&apos;t available for your account right now, so what you paid can&apos;t be shown. Your agents&apos; completed work is still counted below.</p>
          <Tabs />
          <ImpactTab />
        </>
      ) : !data.connected ? (
        <div role="status" className="rounded-2xl border border-border bg-card px-4 py-4 sm:px-5">
          <p className="text-sm font-semibold text-strong">Billing isn&apos;t available for your account yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Selestial&apos;s team is finishing setup. Until then AI work is paused; schedules, records, cleaner links and everything else keep working. The plans are shown below for reference.</p>
          <p className="mt-2 text-sm">
            <Link href="/app/settings/billing?tab=impact" className="font-medium text-brand-600 underline-offset-4 hover:underline">
              See your AI team&apos;s impact
            </Link>
          </p>
        </div>
      ) : (
        <ConnectedView data={data} />
      )}
      {!data.connected && tabOf(params) !== "impact" ? <Comparison catalog={data.catalog} current={data.plan} canBuy={false} trialDays={null} holiday={false} free={false} /> : null}
      {!data.connected && tabOf(params) !== "impact" ? (
        <Guard>
          <AiFeatures />
        </Guard>
      ) : null}
      {/* Selestial Partners: only for a company that has a plan, never during setup (src/components/partners/refer-earn.tsx). */}
      {data.connected && data.plan && tabOf(params) !== "plan" ? <ReferEarnCard /> : null}
      {data.connected && tabOf(params) === "plan" ? null : <NeedHelp area="billing_plan" words="A charge you don't recognise, or your plan looks wrong?" />}
    </div>
    </Motion>
  );
}

function ConnectedView({ data }: { data: Connected }) {
  const { companyId } = useCompany();
  const billingRefresh = useBillingRefresh(companyId);
  const askBilling = billingRefresh.ask;
  const [intent, setIntent] = useState<{ id: Id<"billingIntents">; clicked: boolean } | null>(data.pendingIntent ? { id: data.pendingIntent, clicked: false } : null);
  const intentId = intent?.id ?? null;
  // Opened by a click on this page: the dialog may go straight on to Stripe or the portal. One restored on load is not,
  // so coming back from Stripe never bounces the Owner there again.
  const setIntentId = (id: Id<"billingIntents"> | null) => setIntent(id ? { id, clicked: true } : null);
  const account = data.account;
  const tab = useTab();
  const purchase = usePurchaseReturn();
  const wantsManage = useSearchParams()?.get("manage") === "1";
  const [managing, setManaging] = useState(wantsManage);
  const manage = useRef<HTMLDivElement>(null);
  const listed = data.catalog.plans.some((row) => row.id === data.plan);
  const openManage = () => {
    setManaging(!managing);
    if (!managing) requestAnimationFrame(() => manage.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  };
  useEffect(() => {
    // Back from Stripe or the billing portal: read Autumn's record again. A purchase shows its own confirmation below.
    // A purchase's own confirmation polls (PaymentReturn); this reads once, sharing the same request.
    const back = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("billing");
    if (back === "returned" || back === "left") void askBilling();
  }, [askBilling]);
  return (
    <>
      {purchase ? <PaymentReturn purchase={purchase} /> : null}
      {data.env === "sandbox" ? <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-strong">Sandbox billing: test cards only, nothing is really charged{data.rateCard?.fixture ? ", and credit prices are test values, not offers" : ""}.</p> : null}
      {data.problem ? <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-strong">AI prices aren&apos;t published for your account yet, so new AI work is paused. Everything else keeps working.</p> : null}
      {account?.notices.length ? (
        <ul className="grid gap-2">
          {account.notices.slice(0, 3).map((notice) => (
            <li key={notice.at} role="status" className="rounded-xl border border-border bg-card px-4 py-2 text-sm text-strong">
              {notice.text} <span className="text-xs text-muted-foreground">{day(notice.at)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <OpenPurchases />
      <Tabs />
      {/* Just back from this purchase's page: its status above already says where it is. */}
      {intentId && !(intent?.clicked === false && intentId === purchase) ? <IntentDialog key={intentId} intentId={intentId} openedByClick={intent?.clicked ?? false} onClose={() => setIntentId(null)} /> : null}
      {tab === "plan" ? (
        <>
          <EnterpriseCard show="offer" onIntent={setIntentId} />
          <Comparison
            catalog={data.catalog}
            current={data.plan}
            canBuy
            trialDays={data.operateTrialDays}
            launchTrialDays={data.launchTrialDays}
            holiday={data.holidayOffer !== null}
            free={account?.free ?? false}
            terms={data.operateOffer}
            moves={data.moves}
            moveDownBlocked={data.moveDownBlocked}
            renewsAt={account?.subscription?.periodEnd ?? null}
            mine={data.plan && listed ? <MyPlan data={data} onIntent={setIntentId} managing={managing} onManage={openManage} /> : undefined}
          />
          {/* A plan that isn't among the cards (Enterprise) is shown on its own, since no card stands for it. */}
          {data.plan && (managing || !listed) ? (
            <div ref={manage} id="your-plan" className="grid min-w-0 scroll-mt-24 gap-5 [&>*]:min-w-0">
              <CurrentPlan data={data} onIntent={setIntentId} />
              <EnterpriseCard show="contract" onIntent={setIntentId} />
              <TeamOnPlan onIntent={setIntentId} />
              <ThreeBalances plan={account?.plan ? (data.catalog.plans.find((row) => row.id === account.plan) ?? null) : null} credits={account?.credits ?? null} />
              {data.plan !== "expand" ? <ExpandWaitlistCard /> : null}
              <NeedHelp area="billing_plan" words="A charge you don't recognise, or your plan looks wrong?" />
            </div>
          ) : null}
          {!data.plan ? (
            <details className="group/expand">
              <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                Running several locations? Expand is coming
                <ChevronRight className="size-4 transition-transform group-open/expand:rotate-90 motion-reduce:transition-none" aria-hidden />
              </summary>
              <div className="mt-3">
                <ExpandWaitlistCard />
              </div>
            </details>
          ) : null}
        </>
      ) : null}
      {tab === "messaging" ? <MessagingTab onIntent={setIntentId} /> : null}
      {tab === "usage" ? (
        <UsageDashboard
          afterOverview={
            <Guard>
              <AiFeatures />
            </Guard>
          }
        />
      ) : null}
      {tab === "impact" ? <ImpactTab /> : null}
      {tab === "billing" ? (
        <>
          <TopUps data={data} onIntent={setIntentId} />
          <BillingWorkspace
            plan={(() => {
              const current = data.catalog.plans.find((row) => row.id === data.account?.plan) ?? null;
              const sub = data.account?.subscription;
              return { name: current?.name ?? null, monthlyCents: current?.monthlyCents ?? null, periodEnd: sub?.periodEnd ?? null, endsAt: sub?.endsAt ?? null, trialEndsAt: sub?.trialEndsAt ?? null, free: data.account?.free ?? false };
            })()}
            fallback={<Billing data={data} onIntent={setIntentId} />}
          />
        </>
      ) : null}
      {tab === "impact" || (tab === "plan" && !managing) ? null : (
      <div className="flex items-center gap-3">
        <Button size="sm" variant="outline" loading={billingRefresh.checking} onClick={() => void billingRefresh.ask({ force: true })}>
          Refresh billing details
        </Button>
        <span className="text-xs text-muted-foreground">
          {account ? `Last updated ${new Date(account.syncedAt).toLocaleString()}.` : "Not updated yet."}
          {account?.syncProblem ? " The last update didn't finish. Try again in a few minutes." : ""}
        </span>
      </div>
      )}
      <FormError message={billingRefresh.problem} />
    </>
  );
}

/**
 * The Enterprise contract in force, or the offer Selestial made, from convex/enterprise.ts. Accepting opens the same
 * confirmation as any plan: the exact charge from billing, confirmed before anything is paid.
 */
function EnterpriseCard({ show, onIntent }: { /** An offer waits above the cards; a contract in force is under "Manage plan". */ show: "offer" | "contract"; onIntent: (id: Id<"billingIntents">) => void }) {
  const { companyId } = useCompany();
  const data = useQuery(api.enterprise.mine, { companyId });
  const accept = useMutation(api.billing.acceptEnterprise);
  const { busy, error, run } = useRun();
  if (!data || (show === "offer" ? !data.offer : !data.active || Boolean(data.offer))) return null;
  const terms = (row: NonNullable<typeof data.active>) => [
    `${money(row.monthlyCents)} a month, ${n(row.includedCredits)} AI credits each month`,
    `Up to ${n(row.limits.office_users)} office users, ${n(row.limits.active_cleaners)} active cleaners, ${n(row.limits.locations)} locations and ${n(row.limits.objectives)} running objectives`,
    row.endsAt ? `Until ${day(row.endsAt)}` : "No end date",
  ];
  return (
    <section aria-labelledby="enterprise-contract" className="grid gap-2 rounded-2xl border border-border bg-card p-5 text-sm">
      <h2 id="enterprise-contract" className="font-heading text-lg text-strong">
        {data.active ? "Your Enterprise contract" : "Your Enterprise offer"}
      </h2>
      {data.active ? (
        <>
          <p className="text-muted-foreground">Every released AI agent, with the limits in your contract. It shows as Expand where plans are compared.</p>
          <ul className="grid list-disc gap-1 pl-4 text-strong">
            {terms(data.active).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : null}
      {data.offer ? (
        <>
          <p className="text-muted-foreground">Selestial prepared these terms for your company. Accepting shows the exact charge before anything is paid.</p>
          <ul className="grid list-disc gap-1 pl-4 text-strong">
            {terms(data.offer).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {data.offer.open ? (
            <div>
              <Button size="sm" variant="primary" loading={busy} onClick={() => void run(async () => onIntent(await accept({ companyId })))}>
                Review and accept
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground">You can accept it from {day(data.offer.opensAt)}.</p>
          )}
          <FormError message={error} />
        </>
      ) : null}
    </section>
  );
}

type CatalogAgent = Data["catalog"]["agents"][number];
/** Whether a plan includes an agent, from the server's catalog. Recruiter is a single-agent plan, not a smaller Operate. */
function includedIn(row: CatalogAgent, plan: string): boolean {
  if (plan === "essentials") return row.essentials;
  if (plan === "expand") return row.expand;
  if (plan === "recruiter") return row.recruiter;
  return row.operate;
}

/**
 * What a company needs to know on its own plan's card: when it renews or ends, or what is wrong, with the press that answers it.
 * Credits, limits, balances and cancelling open under the cards.
 */
function MyPlan({ data, onIntent, managing, onManage }: { data: Connected; onIntent: (id: Id<"billingIntents">) => void; managing: boolean; onManage: () => void }) {
  const { companyId } = useCompany();
  const resume = useMutation(api.billing.resumePlan);
  const { busy, error, run } = useRun();
  const offer = useQuery(api.earlyOffer.mine, { companyId });
  const retention = useQuery(api.cancellation.status, { companyId });
  const account = data.account;
  const sub = account?.subscription;
  const name = data.catalog.plans.find((row) => row.id === data.plan);
  const free = account?.free === true;
  const earlyMove = offer?.kind === "active" && sub?.scheduledAutumnPlanId === "operate";
  const trialEndsAt = sub?.trialEndsAt ?? null;
  const words = sub?.pastDue
    ? "Payment overdue. Update your payment method to keep agents working."
    : free
      ? `No charge. Free credits reset ${day(account?.credits?.nextResetAt ?? sub?.periodEnd)}.`
      : trialEndsAt && !sub?.endsAt
        ? `Free trial ends ${day(trialEndsAt)}. ${money(offer?.kind === "trial" ? offer.monthlyCents : (name?.monthlyCents ?? 0))} a month from then, charged to your card, unless you cancel before.`
        : sub?.endsAt
          ? `Ends ${day(sub.endsAt)} and won't renew.`
          : sub?.scheduledPlan && !earlyMove
            ? `Changes to ${planName(sub.scheduledPlan) ?? "another plan"} on ${day(sub.scheduledAt ?? sub.periodEnd)}.`
            : `Renews ${day(sub?.periodEnd)}.`;
  return (
    <>
      <p className={cn("text-sm", sub?.pastDue ? "font-medium text-destructive-foreground" : "text-muted-foreground")}>{words}</p>
      {offer?.kind === "trial" ? <EarlyPriceLine offer={offer} /> : null}
      {retention?.offer ? <RetentionLine status={retention} /> : null}
      <div className="flex flex-wrap gap-2">
        {sub?.pastDue ? (
          <Button size="lg" variant="primary" className="flex-1" render={<Link href="/app/settings/billing?tab=billing" />}>
            Update payment
          </Button>
        ) : sub?.endsAt ? (
          <Button size="lg" variant="primary" className="flex-1" loading={busy} onClick={() => void run(async () => onIntent(await resume({ companyId })))}>
            Reactivate subscription
          </Button>
        ) : sub?.scheduledPlan && !earlyMove ? (
          <Button size="lg" variant="outline" className="flex-1" loading={busy} onClick={() => void run(async () => onIntent(await resume({ companyId })))}>
            Keep the current plan
          </Button>
        ) : null}
        <Button size="lg" variant="outline" className="flex-1" aria-expanded={managing} aria-controls={managing ? "your-plan" : undefined} onClick={onManage}>
          {managing ? "Close" : "Manage plan"}
        </Button>
      </div>
      <FormError message={error} />
    </>
  );
}

export function CurrentPlan({ data, onIntent }: { data: Connected; onIntent: (id: Id<"billingIntents">) => void }) {
  const { companyId } = useCompany();
  const resume = useMutation(api.billing.resumePlan);
  const change = useMutation(api.billing.startPlanChange);
  const { busy, error, run } = useRun();
  const [cancelOpen, setCancelOpen] = useState(false);
  const offer = useQuery(api.earlyOffer.mine, { companyId });
  const retention = useQuery(api.cancellation.status, { companyId });
  const account = data.account;
  const plan = account?.plan ?? null;
  const sub = account?.subscription;
  const early = offer?.kind === "active" ? offer : null;
  // The move to the full price after the early-user year is part of the offer: shown, never offered to undo.
  const earlyMove = !!early && sub?.scheduledAutumnPlanId === "operate";
  const name = plan ? data.catalog.plans.find((row) => row.id === plan)! : null;
  const free = account?.free === true;
  const trialEndsAt = sub?.trialEndsAt ?? null;
  const credits = account?.credits ?? null;
  const onPlan = plan ? data.catalog.agents.filter((row) => includedIn(row, plan)) : [];
  const working = onPlan.filter((row) => row.released);
  const later = onPlan.filter((row) => !row.released);
  return (
    <HeroCard aura>
      <div className="grid items-center gap-6 md:grid-cols-[1fr_auto]">
        <div className="grid min-w-0 gap-4">
          {!name ? (
            <div>
              <p className="text-xs font-semibold text-brand-600">Your plan</p>
              <h2 className="mt-1 font-heading text-2xl tracking-tight text-strong">No active plan yet</h2>
              <p className="mt-1 text-sm text-muted-foreground">Agents and AI work need an active plan. See what it includes below.</p>
            </div>
          ) : (
            <div>
              <p className="flex items-center gap-2 text-xs font-semibold text-brand-600">
                <span aria-hidden className={sub?.pastDue ? "size-2 rounded-full bg-destructive" : "live-pulse size-2 rounded-full bg-success"} />
                {sub?.pastDue ? "Payment overdue" : sub?.endsAt ? "Ending" : trialEndsAt ? "Free trial" : "Active plan"}
              </p>
              <h2 className="mt-1 font-heading text-3xl tracking-tight text-strong">
                {free ? `${name.name} Free` : name.name} <span className="text-lg font-normal text-muted-foreground">· {free ? "free" : `${money(early ? early.monthlyCents : name.monthlyCents)} a month`}</span>
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {sub?.pastDue ? "Update your payment method on the Billing tab to keep agents working. " : ""}
                {free
                  ? `No charge. Your free credits reset ${day(credits?.nextResetAt ?? sub?.periodEnd)}; when they run out, upgrade to keep Recruiter working.`
                  : trialEndsAt && !sub?.endsAt
                    ? `Your free trial ends ${day(trialEndsAt)}. ${name.name} is ${money(offer?.kind === "trial" ? offer.monthlyCents : name.monthlyCents)} a month from then, charged to your card, unless you cancel before.${account?.cardCheck?.status === "passed" ? " Your card was checked with a $1.00 hold that was released straight away." : ""}${data.teamSetup?.state === "waiting" ? " Selestial's team will reach out to set up your company with you." : ""}`
                    : sub?.endsAt
                      ? `Ends ${day(sub.endsAt)} and won't renew.`
                      : `Renews ${day(sub?.periodEnd)}.`}
                {earlyMove ? ` Operate's full price starts ${day(sub?.scheduledAt ?? sub?.periodEnd)}.` : sub?.scheduledPlan ? ` Changes to ${planName(sub.scheduledPlan) ?? "another plan"} on ${day(sub.scheduledAt ?? sub.periodEnd)}.` : ""}
              </p>
              <EarlyPriceLine offer={offer} />
              <RetentionLine status={retention} />
            </div>
          )}
          {working.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <AvatarStack agents={working.map((row) => ({ id: row.agent, label: row.name }))} />
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-strong">{working.map((row) => row.name).join(", ")}</span> working for you
                {later.length ? `, and ${later.length} more as they're released` : ""}.
              </p>
            </div>
          ) : null}
          {credits ? (
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <HeroStat label="Credits this cycle" value={n(credits.granted)} />
              <HeroStat label="Used" value={n(credits.used)} />
              <HeroStat label="Reserved" value={n(account?.reserved ?? 0)} hint="For work running now" />
              <HeroStat label="Resets" value={credits.nextResetAt ? day(credits.nextResetAt) : "—"} />
            </dl>
          ) : null}
        </div>
        {credits ? (
          <div className="grid justify-items-center gap-2">
            <CreditRing left={credits.remaining} total={credits.granted} low={credits.granted > 0 && credits.remaining < credits.granted * 0.1} empty={credits.remaining <= 0} />
            <Link href="/app/settings/billing?tab=usage" className="text-xs font-medium text-brand-600 underline-offset-2 hover:underline">
              See where credits went
            </Link>
          </div>
        ) : null}
      </div>
      {plan ? (
        <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
          {free ? (
            <Link href="/app/recruiter-start" className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              Upgrade to Recruiter
            </Link>
          ) : null}
          {data.moves?.length ? (
            // The same page's plan cards, each with its own button: a larger plan now, a smaller one at renewal.
            <Button size="sm" variant="outline" render={<a href="#plans" />}>
              Change plan
            </Button>
          ) : null}
          {plan === "operate" || (plan === "expand" && !data.moves?.some((move) => move.plan === "operate")) ? null : !sub?.scheduledPlan && !(plan === "expand" && data.moveDownBlocked) ? (
            // From Recruiter or Launch the move is an upgrade that starts now (prorated by billing); from Expand it waits for renewal.
            <Button size="sm" variant={plan === "recruiter" || plan === "essentials" ? "default" : "outline"} loading={busy} onClick={() => void run(async () => onIntent(await change({ companyId, plan: "operate" })))}>
              {plan === "recruiter" || plan === "essentials" ? (data.operateTrialDays ? `Try Operate free for ${data.operateTrialDays} days` : "Upgrade to Operate") : "Move to Operate at renewal"}
            </Button>
          ) : null}
          {sub?.endsAt ? (
            <Button size="sm" variant="default" loading={busy} onClick={() => void run(async () => onIntent(await resume({ companyId })))}>
              Reactivate subscription
            </Button>
          ) : sub?.scheduledPlan && !earlyMove ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(async () => onIntent(await resume({ companyId })))}>
              Keep the current plan
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setCancelOpen(true)}>
              {free ? "Leave Recruiter Free" : "Cancel subscription"}
            </Button>
          )}
        </div>
      ) : null}
      {plan === "recruiter" && free && !sub?.endsAt ? <p className="mt-2 text-xs text-muted-foreground">Recruiter is {money(PUBLIC_MONTHLY_CENTS.recruiter)} a month with {APPROVED_INCLUDED_CREDITS.recruiter.toLocaleString("en-US")} credits. Operate adds every other agent and Selestial AI{data.operateTrialDays ? `, and you can try it free for ${data.operateTrialDays} days (card required, nothing charged until the trial ends)` : ""}.</p> : null}
      {plan === "recruiter" && !free && !sub?.scheduledPlan && !sub?.endsAt ? <p className="mt-2 text-xs text-muted-foreground">Upgrading replaces Recruiter with Operate on the same subscription. Before anything is charged you see what is due today, prorated for the rest of this month, and the new monthly price. If you don&apos;t finish, Recruiter keeps working as it is.</p> : null}
      {sub?.endsAt ? <p className="mt-2 text-xs text-muted-foreground">Renewal is off. You can use Selestial until {day(sub.endsAt)}. Reactivating before then keeps your plan as it is, with nothing charged until your normal renewal.</p> : null}
      <CancelFlowDialog open={cancelOpen} onClose={() => setCancelOpen(false)} />
      <FormError message={error} />
    </HeroCard>
  );
}

/** The retention discount in force, and the next subscription payment. Plain words: no coupon or provider terms. */
function RetentionLine({ status }: { status: ReturnType<typeof useQuery<typeof api.cancellation.status>> }) {
  if (!status) return null;
  const { offer, next } = status;
  return (
    <>
      {offer ? (
        <p className="mt-2 inline-flex flex-wrap items-center gap-x-2 rounded-lg bg-brand-500/[0.07] px-3 py-1.5 text-sm text-strong">
          <span className="font-medium text-brand-600">{offer.percent}% off your subscription</span>
          <span className="text-muted-foreground">
            {offer.state === "applied" ? `${offer.renewalsLeft} discounted ${offer.renewalsLeft === 1 ? "payment" : "payments"} left, then ${usd(offer.resumesCents)} a month from ${day(offer.resumesAt)}.` : "Being confirmed with billing."}
          </span>
        </p>
      ) : null}
      {next ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Next subscription payment: <span className="font-medium text-strong">{usd(next.cents)}</span> on {day(next.at)}
          {next.discounted ? " (discounted)" : ""}, plus tax if applicable. Usage is billed separately.
        </p>
      ) : null}
    </>
  );
}

/** Buying credits. A top-up adds credits only: it never changes the plan or unlocks an agent. */
function TopUps({ data, onIntent }: { data: Connected; onIntent: (id: Id<"billingIntents">) => void }) {
  const { companyId } = useCompany();
  const topUp = useMutation(api.billing.startTopUp);
  const checkout = useCreditCheckout();
  const { busy, error, run } = useRun();
  // In the workspace the pack opens in the credit checkout, in place; elsewhere (previews) in the purchase dialog.
  const buy = (credits: number) => run(async () => (checkout ? checkout.buyCredits("billing", credits) : onIntent(await topUp({ companyId, credits, origin: "billing" }))));
  return (
    <section id="top-ups" className="scroll-mt-24">
      <Panel title="Buy credits">
        {data.topUps.packs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Top-ups are not on sale yet. Until they are, credits come with the plan each month.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{data.topUps.validity} {data.topUps.consumption}</p>
            <p className="mt-1 text-xs text-muted-foreground">A top-up adds credits only: it never unlocks an agent or a feature. The exact price is shown before you pay. Nothing is bought automatically.</p>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {data.topUps.packs.map((pack) => (
                <li key={pack.credits} className="flex flex-col rounded-xl border border-border bg-white p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-heading text-3xl tracking-tight text-strong">{money(pack.priceCents)}</p>
                    <span className="rounded-full bg-brand-500/10 px-2 py-0.5 text-xs font-medium text-brand-600 ring-1 ring-brand-500/25">+{pack.bonusPercent}% bonus</span>
                  </div>
                  <p className="mt-1 text-sm text-strong">{pack.credits.toLocaleString("en-US")} credits</p>
                  <Button className="mt-3" size="sm" variant="outline" loading={busy} disabled={!data.account?.plan} onClick={() => void buy(pack.credits)}>
                    Buy {pack.credits.toLocaleString("en-US")} credits
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
        <FormError message={error} />
      </Panel>
    </section>
  );
}

function Billing({ data, onIntent }: { data: Connected; onIntent: (id: Id<"billingIntents">) => void }) {
  const { companyId } = useCompany();
  const portal = useMutation(api.billing.openBillingPortal);
  const { busy, error, run } = useRun();
  const invoices = data.account?.invoices ?? [];
  const card = data.account?.card ?? null;
  // Back from a card that needed a redirect to verify: the form reopens and checks the card with Stripe.
  const [resume] = useState(() => (typeof window === "undefined" ? null : (new URLSearchParams(window.location.search).get(CARD_SETUP_PARAM) as Id<"billingCardSetups"> | null)));
  const [cardOpen, setCardOpen] = useState(resume !== null);
  // The card is changed right here, in Stripe's own form. The hosted page is only for when that form can't be used.
  const updateCard = () => setCardOpen(true);
  const hostedCard = useCallback(() => {
    setCardOpen(false);
    void run(async () => onIntent(await portal({ companyId, purpose: "payment_method" })));
  }, [companyId, onIntent, portal, run]);
  const closeCard = () => {
    setCardOpen(false);
    if (resume) {
      const url = new URL(window.location.href);
      for (const key of [CARD_SETUP_PARAM, "setup_intent", "setup_intent_client_secret", "redirect_status"]) url.searchParams.delete(key);
      window.history.replaceState(null, "", url.toString());
    }
  };
  return (
    <Panel title="Billing">
      {cardOpen ? (
        <div className="mb-3">
          <CardForm companyId={companyId} resume={resume} onClose={closeCard} onFallback={hostedCard} />
        </div>
      ) : card ? (
        <CardOnFile card={card} busy={busy} onUpdate={updateCard} />
      ) : null}
      <p className="text-sm text-muted-foreground">Cards, billing contact, invoices and receipts are also in Stripe&rsquo;s secure customer portal.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" loading={busy} disabled={!data.account} onClick={() => void run(async () => onIntent(await portal({ companyId, purpose: "portal" })))}>
          Manage billing in Stripe
        </Button>
        {/* The card line above has its own button once the card is known. */}
        {!card || card.status === "unknown" ? (
          <Button size="sm" variant="outline" loading={busy} disabled={!data.account} onClick={updateCard}>
            Update payment method
          </Button>
        ) : null}
      </div>
      <h3 className="mt-4 text-sm font-semibold text-strong">Invoices</h3>
      {invoices.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">No invoices yet.</p>
      ) : (
        <ul className="mt-1 grid gap-1 text-sm">
          {invoices.map((invoice) => (
            <li key={invoice.id} className="flex justify-between gap-2 border-b border-border py-1 last:border-0">
              <span className="text-strong">
                {day(invoice.createdAt)} · {({ paid: "Paid", open: "Due", draft: "Draft", void: "Voided", uncollectible: "Unpaid" } as Record<string, string>)[invoice.status] ?? "Invoice"}
              </span>
              <span className="tabular-nums">
                {money(invoice.cents)}
                {invoice.url ? (
                  <a className="ml-2 underline underline-offset-2" href={invoice.url} target="_blank" rel="noreferrer">
                    View
                  </a>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      <FormError message={error} />
    </Panel>
  );
}

const CARD_BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay", cartes_bancaires: "Cartes Bancaires" };
const expiry = (card: { expMonth: number; expYear: number }) => `${String(card.expMonth).padStart(2, "0")}/${String(card.expYear % 100).padStart(2, "0")}`;

/** The card plans, messaging top-ups and texting fees are charged to: brand, last four digits and expiry only. */
function CardOnFile({ card, busy, onUpdate }: { card: NonNullable<Connected["account"]>["card"]; busy: boolean; onUpdate: () => void }) {
  const details = card.details;
  const brand = details ? (CARD_BRANDS[details.brand] ?? details.brand.charAt(0).toUpperCase() + details.brand.slice(1)) : "";
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-border bg-muted/40 px-3 py-2.5">
      <div className="min-w-0 text-sm">
        <p className="text-xs text-muted-foreground">Card on file</p>
        {card.status === "unknown" ? (
          <p className="text-strong">Not checked yet. Refresh billing details to see it.</p>
        ) : card.status === "none" || !details ? (
          <p className="font-medium text-strong">No card on file</p>
        ) : (
          <p className="break-words font-medium text-strong">
            {/* Stripe Link and bank accounts don't expire like a card (convex/lib/finance/stripe.ts paymentMethodFactsOf). */}
            {details.brand === "link" ? "Stripe Link" : details.brand === "bank" ? `Bank account •••• ${details.last4}` : `${brand} •••• ${details.last4} · ${card.status === "expired" ? "expired" : "expires"} ${expiry(details)}`}
          </p>
        )}
        {card.status === "expired" && details ? (
          <p role="status" className="text-xs text-warning-foreground">
            Expired {expiry(details)}. Update it so charges don&apos;t fail.
          </p>
        ) : card.status === "none" ? (
          <p className="text-xs text-muted-foreground">Add one so texting fees and automatic top-ups can be charged.</p>
        ) : null}
      </div>
      {card.status === "unknown" ? null : (
        <Button size="sm" variant={card.status === "valid" ? "outline" : "primary"} loading={busy} onClick={onUpdate}>
          {card.status === "none" ? "Add a card" : "Update card"}
        </Button>
      )}
    </div>
  );
}

/** The next Operate purchase exactly as the server will send it (convex/lib/billing/operateOffer.ts). */
type OperateTerms = { offer: "early" | null; trialDays: number | null; firstMonthlyCents: number; discountMonths: number | null; regularMonthlyCents: number; includedCredits: number } | null;

/** What a purchase without a trial charges and when, in the words shown before the Owner is asked to confirm. */
function operateChargeWords(terms: NonNullable<OperateTerms>): string {
  const after = terms.discountMonths ? ` for your first ${terms.discountMonths} paid months, then ${money(terms.regularMonthlyCents)} a month` : " a month";
  return `${money(terms.firstMonthlyCents)} is charged today${after}. ${terms.includedCredits.toLocaleString("en-US")} AI credits a month are included; texts and emails are paid from a separate messaging balance. You’ll see the exact charge before you pay.`;
}

/**
 * The early-user price a plan card shows, or null for the plan's own price. Only EARLY_OFFER.plan (Operate) ever has
 * one, and only while it can be bought and the server says a place is open or held: Launch and every other plan never do.
 */
export function earlyPriceFor<T extends { kind: string }>(planId: string, buying: boolean, offer: T | null | undefined): Extract<T, { kind: "available" | "reserved" }> | null {
  if (!buying || planId !== EARLY_OFFER.plan || !offer) return null;
  return offer.kind === "available" || offer.kind === "reserved" ? (offer as Extract<T, { kind: "available" | "reserved" }>) : null;
}

export function Comparison({ catalog, current, canBuy, trialDays, launchTrialDays = null, holiday, free, terms = null, moves = [], moveDownBlocked = null, renewsAt = null, mine: mineFoot }: { catalog: Data["catalog"]; current: Data["plan"]; canBuy: boolean; /** The free trial Operate's next purchase carries, and Launch's (convex/lib/billing/trial.ts). */ trialDays: number | null; launchTrialDays?: number | null; holiday: boolean; free: boolean; terms?: OperateTerms; moves?: Connected["moves"]; moveDownBlocked?: string | null; renewsAt?: number | null; /** Under the company's own plan: when it renews and how to manage it. */ mine?: React.ReactNode }) {
  // Recruiter on its own, or Launch, can buy a larger plan: an upgrade of the same subscription, not a second one.
  const upgrading = current === "recruiter" || current === "essentials";
  const { companyId } = useCompany();
  const change = useMutation(api.billing.startPlanChange);
  const { busy, error, run } = useRun();
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(null);
  // Asked only where a purchase can be made; the server answers "none" unless $199 would be honored.
  const offer = useQuery(api.earlyOffer.mine, canBuy ? { companyId } : "skip");
  // Chosen on the pricing page before signing up (?plan=operate or ?plan=essentials for Launch): its price is shown
  // once, to confirm or close, if anyone can buy it now. Previewing charges nothing; only the Owner's "Confirm and pay" does.
  const param = useSearchParams()?.get("plan");
  const review = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (intentId) review.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [intentId]);
  const chosen = param === "operate" || param === "essentials" ? param : null;
  const previewed = useRef(false);
  useEffect(() => {
    if (previewed.current || !canBuy || (current && !upgrading) || !chosen) return;
    const plan = catalog.plans.find((row) => row.id === chosen && row.onSale);
    if (!plan || (plan.id as string) === (current as string | null)) return;
    previewed.current = true;
    const key = `selestial:plan-preview:${companyId}`;
    if (window.sessionStorage.getItem(key)) return;
    window.sessionStorage.setItem(key, String(Date.now()));
    void run(async () => setIntentId(await change({ companyId, plan: chosen })));
  }, [canBuy, current, upgrading, chosen, catalog.plans, companyId, change, run]);
  return (
    <section id="plans" aria-label="Plans" className="@container scroll-mt-24">
      {/* The review opens above the cards; on a phone the button pressed can be a screen or two below it. */}
      <div ref={review} className="scroll-mt-24" />
      {intentId ? <IntentDialog intentId={intentId} onClose={() => setIntentId(null)} /> : null}
      <div className={catalog.plans.length > 1 ? cn("grid grid-cols-[minmax(0,1fr)] gap-4 @2xl:grid-cols-2", catalog.plans.length === 3 && "@4xl:grid-cols-3") : "grid max-w-lg gap-4"}>
        {/* The company's own plan leads; the others keep the catalog's order. */}
        {[...catalog.plans].sort((a, b) => Number(b.id === current) - Number(a.id === current)).map((plan) => {
          const currentRow = current ? (catalog.plans.find((row) => row.id === current) ?? null) : null;
          const mine = current === plan.id;
          const move = moves.find((row) => row.plan === plan.id) ?? null;
          const buying = canBuy && (!current || upgrading || move?.when === "now") && move?.when !== "renewal" && plan.onSale && plan.id !== current;
          const movingDown = canBuy && move?.when === "renewal";
          const agents = catalog.agents.filter((row) => includedIn(row, plan.id));
          const working = agents.filter((row) => row.released);
          const later = agents.filter((row) => !row.released);
          // The early-user price belongs to one plan (EARLY_OFFER.plan, Operate) and is shown only where the server
          // says it will be honored. Every other plan, Launch included, shows its own price with no discount.
          const early = earlyPriceFor(plan.id, buying && (!current || upgrading), offer);
          const paying = mine && offer?.kind === "active" ? offer : null;
          const trial = plan.id === "operate" ? trialDays : plan.id === "essentials" ? launchTrialDays : null;
          const holds = plan.details
            ? [
                { label: "credits a month", value: plan.details.credits },
                ...(plan.details.limits
                  ? [
                      { label: plan.details.limits.active_cleaners === 1 ? "cleaner" : "cleaners", value: plan.details.limits.active_cleaners },
                      { label: plan.details.limits.office_users === 1 ? "office user" : "office users", value: plan.details.limits.office_users },
                    ]
                  : []),
              ]
            : [];
          return (
            <section
              key={plan.id}
              aria-labelledby={`plan-card-${plan.id}`}
              className={cn("relative isolate flex min-w-0 flex-col gap-5 overflow-hidden rounded-[1.75rem] border bg-card p-5 shadow-(--elevation-xs) sm:p-6", mine ? "border-brand-500 ring-1 ring-brand-500" : "border-border")}
            >
              {mine || buying ? <div aria-hidden className="pointer-events-none absolute -top-24 -right-20 -z-10 size-64 rounded-full bg-brand-500/12 blur-3xl" /> : null}
              <div>
                <div className="flex min-h-7 items-center justify-between gap-2">
                  <h3 id={`plan-card-${plan.id}`} className="font-heading text-xl font-semibold tracking-[-0.025em] text-strong">
                    {plan.name}
                  </h3>
                  {mine ? <span className="rounded-full bg-brand-500 px-2.5 py-1 text-xs font-semibold text-white">Your plan</span> : early ? <span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand-300">Early-user plan</span> : null}
                </div>
                <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-strong">
                  {early ? (
                    <span className="text-xl text-muted-foreground line-through decoration-2 decoration-brand-500/70">
                      <span className="sr-only">Regular price </span>
                      {money(plan.monthlyCents)}
                    </span>
                  ) : null}
                  <span className="font-heading text-5xl font-semibold tracking-[-0.05em] tabular-nums">{mine && free ? "Free" : money(early ? early.monthlyCents : paying ? paying.monthlyCents : plan.monthlyCents)}</span>
                  {mine && free ? null : <span className="text-sm text-muted-foreground">a month</span>}
                </p>
                {early ? <p className="mt-1 text-sm font-medium text-strong">For your first {early.months} months, then {money(early.fullCents)}.</p> : null}
                {paying && !paying.ending ? <p className="mt-1 text-sm font-medium text-strong">Until {day(paying.endsAt)}, then {money(paying.fullCents)}.</p> : null}
                {plan.summary ? <p className="mt-2 text-sm text-muted-foreground">{plan.summary}</p> : null}
              </div>

              <div className="flex items-center gap-3">
                <AvatarStack agents={working.map((row) => ({ id: row.agent, label: row.name }))} />
                <p className="text-sm font-medium text-strong">
                  {working.length} agent{working.length === 1 ? "" : "s"}
                </p>
              </div>

              {holds.length ? (
                <dl className="grid grid-cols-[1.35fr_1fr_1fr] gap-2 border-t border-border pt-4">
                  {holds.map((row) => (
                    <div key={row.label} className="flex min-w-0 flex-col-reverse justify-end">
                      <dt className="text-xs leading-tight text-muted-foreground">{row.label}</dt>
                      <dd className="text-lg font-semibold tracking-[-0.025em] text-strong tabular-nums">{n(row.value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}

              <details className="group/more">
                <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                  {currentRow && !mine ? "What changes" : "Everything in it"}
                  <ChevronRight className="size-4 transition-transform group-open/more:rotate-90 motion-reduce:transition-none" aria-hidden />
                </summary>
                <div className="mt-3 grid gap-3">
                  {currentRow && !mine ? (
                    <PlanChanges title={`What changes on ${plan.name}`} changes={changes(currentRow, plan, catalog.agents)} />
                  ) : (
                    <>
                      <p className="text-sm text-foreground">
                        <span className="font-medium text-strong">Agents:</span> {working.map((row) => row.name).join(", ")}.
                      </p>
                      <PlanChanges title={mine ? "What your plan includes" : "What it includes"} changes={included(plan)} includedView />
                    </>
                  )}
                  {later.length ? (
                    <p className="text-xs text-muted-foreground">
                      Not released yet: {later.map((row) => row.name).join(", ")}. {plan.id === "expand" ? "Included when released." : "No plan or purchase makes one available sooner."}
                    </p>
                  ) : null}
                </div>
              </details>

              {mine && mineFoot ? <div className="mt-auto grid gap-3">{mineFoot}</div> : null}
              {buying ? (
                <div className="mt-auto grid gap-2.5">
                  <Button className="w-full" size="lg" variant="gradient" loading={busy} onClick={() => {
                    const id = plan.id;
                    if (id !== "recruiter") void run(async () => setIntentId(await change({ companyId, plan: id })));
                  }}>
                    {trial ? `Start your ${trial}-day free trial` : current ? `Upgrade to ${plan.name}` : `Choose ${plan.name}`}
                  </Button>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                      {trial
                        ? `Card required. Nothing is charged today: we place a $1.00 hold to check the card and release it right away. ${plan.name} is ${money(early ? early.monthlyCents : plan.monthlyCents)} a month from day ${trial + 1}${early ? ` for your first ${early.months} months, then ${money(early.fullCents)}` : ""}, unless you cancel before then in Plan & Usage.${holiday ? " Holiday offer: Selestial's team sets up your company with you." : ""}`
                        : current && !free
                          ? "You’ll see what is due today, prorated, and the new monthly price before you pay."
                          : plan.id === "operate" && terms && !current
                            ? operateChargeWords(terms)
                            : "You’ll see the exact charge before you pay."}
                      {trial ? "" : " Card required: a $1.00 hold checks it first and is released right away."}
                  </p>
                  {early ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {early.kind === "reserved" ? "A place at the early-user price is held for your purchase while its payment is completed." : `${early.placesLeft} of ${early.places} early-user places left. A place is yours once your first payment goes through.`} The plan, agents and credits are exactly Operate&apos;s.
                    </p>
                  ) : null}
                </div>
              ) : movingDown ? (
                <div className="mt-auto grid gap-2.5">
                  <Button className="w-full" size="lg" variant="outline" loading={busy} disabled={moveDownBlocked !== null} onClick={() => void run(async () => setIntentId(await change({ companyId, plan: plan.id })))}>
                    Move to {plan.name} at renewal
                  </Button>
                  <p className="text-xs leading-relaxed text-muted-foreground">{moveDownBlocked ?? `You keep ${currentRow?.name ?? "your plan"} until ${renewsAt ? day(renewsAt) : "it renews"}. Nothing is charged today, and you see what changes before you confirm.`}</p>
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
      <details className="group/compare mt-4">
        <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
          {catalog.plans.length > 1 ? "Compare everything in each plan" : "See everything in the plan, and what isn't released yet"}
          <ChevronRight className="size-4 transition-transform group-open/compare:rotate-90 motion-reduce:transition-none" aria-hidden />
        </summary>
      <div className="mt-2 rounded-[1.35rem] border border-border bg-card p-4 sm:p-5">
      <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 font-medium">Agent</th>
            {catalog.plans.map((plan) => (
              <th key={plan.id} className="py-1 font-medium">
                {plan.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {catalog.agents.map((row) => (
            <tr key={row.agent} className="border-t border-border">
              <td className="py-1.5 text-strong">
                {row.name} {!row.released ? <span className="text-xs text-muted-foreground">· not released yet</span> : null}
              </td>
              {catalog.plans.map((plan) => (
                <td key={plan.id} className="py-1.5 text-muted-foreground">
                  {includedIn(row, plan.id) ? (row.released ? "Included" : "Included when released") : "—"}
                </td>
              ))}
            </tr>
          ))}
          {catalog.features.map((row) => (
            <tr key={row.feature} className="border-t border-border">
              <td className="py-1.5 text-strong">
                {row.name} {!row.built ? <span className="text-xs text-muted-foreground">· not available yet</span> : null}
              </td>
              {catalog.plans.map((plan) => (
                <td key={plan.id} className="py-1.5 text-muted-foreground">
                  {plan.id === "expand" ? (row.built ? "Included" : "Included when available") : plan.id === "recruiter" ? (plan.details?.features.includes(row.name) ? "Included" : "—") : row.expandOnly ? "—" : "Included"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Also included: {catalog.bothInclude.join("; ")}. Bespoke implementation, migration and custom development are scoped separately.</p>
      </div>
      </details>
      <FormError message={error} />
    </section>
  );
}

/** A purchase or change in progress: Autumn's price and date, the Owner's confirmation, then the payment page if one is needed. */
/**
 * Before a move down: what changes here, screen by screen (convex/lib/billing/planChange.ts). Agents leaving the plan with
 * their open work, features, and anything over the new plan's team or objective limits. Nothing is removed by the move.
 */
function PlanChangeEffects({ plan }: { plan: "essentials" | "operate" | "expand" | "recruiter" }) {
  const { companyId } = useCompany();
  const effects = useQuery(api.billing.planChangeEffects, { companyId, plan });
  if (!effects || (effects.lines.length === 0 && !effects.givesUpEarlyPrice)) return null;
  return (
    <div className="grid gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm" data-plan-change-effects>
      <p className="font-medium text-strong">What changes on {effects.toName}</p>
      <ul className="grid list-disc gap-1 pl-4 text-muted-foreground">
        {effects.givesUpEarlyPrice ? <li className="font-medium text-strong">You give up your early-user price for Operate. It can&apos;t be offered to you again.</li> : null}
        {effects.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * `inline`: drawn as part of a page (setup) instead of a dialog, and a card is only ever entered on Stripe's own page,
 * never in a form here. Everything else, the exact amounts, the agreement and the card check, is the same purchase.
 */
export function IntentDialog({ intentId, onClose, openedByClick = true, inline = false }: { intentId: Id<"billingIntents">; onClose: () => void; openedByClick?: boolean; inline?: boolean }) {
  const report = useReportFailure();
  const quietly = useQuietly();
  const { companyId } = useCompany();
  const intent = useQuery(api.billing.intent, { companyId, intentId });
  // The Owner already asked for this: "Confirm and pay" here, or the portal / update-card button. Once billing hands
  // back the Stripe or portal link, go there in the same tab instead of asking for a second click. The link stays as a
  // fallback in case the navigation is blocked or slow.
  const [confirmedHere, setConfirmedHere] = useState(false);
  const went = useRef(false);
  const url = intent?.url ?? null;
  // An invoice that can be paid here (a declined card, or the bank asking) is paid here; only Stripe's checkout page,
  // where the card is first collected, still opens on its own.
  const native = !!intent?.payInvoiceId;
  const hosted = intent?.checkout.hosted ?? null;
  const ready = !!url && !native && !hosted && (intent?.stage === "payment_needed" || intent?.stage === "done");
  const asked = confirmedHere || (openedByClick && (intent?.kind === "portal" || intent?.kind === "payment_method"));
  useEffect(() => {
    if (!ready || !asked || went.current || !url) return;
    went.current = true;
    window.location.assign(url);
  }, [ready, asked, url]);
  // On the provider's own page: the card page first when there is no card, then the page to confirm on, each only after a click here.
  useGoOnce(hosted && (intent?.stage === "card_needed" || intent?.checkout.state === "page_open") ? url : null, confirmedHere);
  const confirm = useMutation(api.billing.confirmIntent);
  const noteJourney = useMutation(api.acquisition.noteJourney);
  const dismiss = useMutation(api.billing.dismissIntent);
  const offer = useQuery(api.earlyOffer.mine, { companyId });
  const { busy, error, run } = useRun();
  // false, "consent" (the Owner is told a new card becomes the default), or true (Stripe's card form is open).
  const [changingCard, setChangingCard] = useState<boolean | "consent">(false);
  const hostedCard = useHostedCardPage(companyId);
  const openHostedCard = hostedCard.open;
  const fallbackCard = useCallback(() => {
    setChangingCard(false);
    openHostedCard();
  }, [openHostedCard]);
  // Closing is remembered, so a purchase that was closed is not put back in front of the Owner on the next visit.
  const close = () => {
    quietly(dismiss({ companyId, intentId }), "billing.intent.dismiss");
    onClose();
  };
  if (intent === undefined) return null;
  if (intent === null) return null;
  // Credits are bought in the credit checkout: the same purchase, its own dialog (components/app/billing/checkout).
  if (intent.kind === "top_up") return <TopUpCheckout intentId={intentId} onClose={onClose} />;
  if (intent.atRenewal) return <MoveDownDialog intent={intent} busy={busy} error={error} onClose={close} onConfirm={() => void run(async () => void (await confirm({ companyId, intentId, expectedTotalCents: intent.preview?.dueNowCents })))} />;
  if (intent.checkout.hosted) return <HostedDialog intent={intent} inline={inline} offer={offer} busy={busy} error={error} onClose={close} onContinue={() => void run(async () => {
    if (intent.kind === "plan_change") await noteJourney({ companyId, journey: journeyArgs() }).catch((caught: unknown) => report(caught, "billing.journey"));
    setConfirmedHere(true);
    await confirm({ companyId, intentId, expectedTotalCents: intent.preview?.dueNowCents });
  })} />;
  const preview = intent.preview;
  const what = intent.kind === "messaging_top_up" ? `Add ${formatUnits(intent.quantity ?? 0)} to your messaging balance` : intent.kind === "plan_change" ? (intent.planId === "recruiter" ? (intent.offer === "recruiter_intro" ? `Start Recruiter: ${money(RECRUITER_INTRO.firstMonthCents)} for your first month` : intent.offer === "recruiter_free" ? "Start Recruiter Free" : "Start Recruiter") : `Move to ${planName(intent.planId) ?? "the new plan"}`) : intent.kind === "cancel" ? "End the plan at renewal" : intent.kind === "uncancel" ? "Keep the plan" : "Billing portal";
  const purchase = intent.kind === "messaging_top_up" || intent.kind === "plan_change";
  const dueNow = preview ? money(preview.dueNowCents) : "";
  const payLabel = intent.kind === "messaging_top_up" ? `Add ${formatUnits(intent.quantity ?? 0)} · Pay ${dueNow}` : intent.kind === "plan_change" ? (preview && preview.dueNowCents > 0 ? `Confirm ${intent.change?.fromName ? "upgrade" : "purchase"} · ${dueNow}` : intent.cardCheckDisclosure ? "Verify card and start" : "Confirm change") : "Confirm and pay";
  const card = intent.card?.details && intent.card.status === "valid" ? intent.card.details : null;
  return (
    <div role={inline ? "region" : "dialog"} aria-label={what} className="rounded-2xl border border-brand-500/40 bg-card p-4 sm:p-5">
      {purchase ? <p className="text-xs font-medium text-brand-600">Secure checkout</p> : null}
      <h3 className="text-base font-semibold text-strong">{what}</h3>
      {intent.stage === "previewing" || (intent.stage === "submitting" && !intent.problem) ? <p className="mt-1 text-sm text-muted-foreground">Asking billing…</p> : null}
      {intent.stage === "checking_card" && intent.cardCheck?.status === "authenticating" ? <CardCheckApproval intentId={intentId} /> : null}
      {intent.stage === "checking_card" && intent.cardCheck?.status !== "authenticating" ? <p role="status" className="mt-1 text-sm text-strong">Checking your card with a temporary $1.00 authorization. We request its release right away and you aren&apos;t charged for it.</p> : null}
      {intent.stage === "card_needed" ? (
        <div className="mt-2 grid gap-2 text-sm">
          <p role="status" className="text-strong">{intent.problem}</p>
          {inline ? (
            <div>
              <Button size="sm" variant="primary" className="min-h-11 sm:min-h-8" loading={hostedCard.waiting} onClick={() => (intent.url ? window.location.assign(intent.url) : openHostedCard())}>
                Add your card on Stripe
              </Button>
            </div>
          ) : changingCard === true ? (
            <CardForm companyId={companyId} title="Add a card" onClose={() => setChangingCard(false)} onFallback={() => (intent.url ? window.location.assign(intent.url) : fallbackCard())} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" onClick={() => setChangingCard(true)}>
                Add a card
              </Button>
              {intent.url ? (
                <a className="text-sm font-medium underline underline-offset-2" href={intent.url}>
                  Use Stripe&apos;s secure page instead
                </a>
              ) : null}
            </div>
          )}
          <span className="text-xs text-muted-foreground">Your plan starts once the card passes the check. Nothing is charged before then.</span>
        </div>
      ) : null}
      {(intent.stage === "submitting" || intent.stage === "payment_needed") && intent.problem ? <p role="status" className="mt-1 text-sm text-strong">{intent.problem}</p> : null}
      {intent.stage === "awaiting_confirmation" && preview ? (
        <div className="mt-2 grid gap-1 text-sm">
          {intent.problem ? (
            <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-strong">
              {intent.problem}
            </p>
          ) : null}
          <EarlyOfferConfirmNote early={intent.offer === "early"} offer={offer} />
          {intent.kind === "plan_change" && intent.cardCheckDisclosure ? <p className="rounded-lg border border-brand-500/30 bg-brand-500/[0.06] px-3 py-2 text-strong">A card is needed to start. We&apos;ll place a temporary $1 authorization on your card and request its release right away. It&apos;s never charged, but your bank may show it as pending for a few days, and it may ask you to approve it.</p> : intent.kind === "plan_change" ? <p className="rounded-lg border border-brand-500/30 bg-brand-500/[0.06] px-3 py-2 text-strong">Every plan needs a card on file. Before your plan starts, we place a $1.00 hold on the card to check it and release it right away. You aren&apos;t charged for it.</p> : null}
          {intent.change && intent.change.fromName && intent.change.fromName !== intent.change.toName ? (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-border px-3 py-2">
                <p className="text-xs text-muted-foreground">Current plan</p>
                <p className="font-medium text-strong">{intent.change.fromName}</p>
                {intent.change.fromMonthlyCents !== null ? <p className="text-xs text-muted-foreground">{money(intent.change.fromMonthlyCents)}/mo</p> : null}
              </div>
              <div className="rounded-xl border border-brand-500/40 bg-brand-500/[0.04] px-3 py-2">
                <p className="text-xs text-muted-foreground">New plan</p>
                <p className="font-medium text-strong">{intent.change.toName}</p>
                <p className="text-xs text-muted-foreground">{money(intent.change.toMonthlyCents)}/mo</p>
              </div>
            </div>
          ) : null}
          {intent.change?.gains.length ? (
            <div className="rounded-xl border border-border px-3 py-2">
              <p className="text-xs font-medium text-strong">Your additional capabilities</p>
              <ul className="mt-1 grid gap-0.5 text-muted-foreground">
                {intent.change.gains.map((row) => (
                  <li key={row.agent}>
                    <Check className="mr-1 inline size-3.5 text-success-foreground" aria-hidden />
                    {row.name}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="rounded-xl border border-border px-3 py-2">
            <p className="text-xs font-medium text-strong">Order summary</p>
            <ul className="mt-1 grid gap-0.5">
              {preview.lines.map((line, index) => (
                <li key={index} className="flex justify-between gap-3 text-muted-foreground">
                  <span>{line.label}</span>
                  <span className="tabular-nums">{money(line.cents)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 flex justify-between gap-3 border-t border-border pt-1.5 font-semibold text-strong">
              <span>Total due today</span>
              <span className="tabular-nums">
                {money(preview.dueNowCents)} {preview.currency.toUpperCase() !== "USD" ? preview.currency.toUpperCase() : ""}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">Takes effect {preview.effectiveAt ? day(preview.effectiveAt) : "once the payment is confirmed"}.{preview.nextCycleCents !== null ? ` Then ${money(preview.nextCycleCents)} from ${day(preview.nextCycleAt)}.` : ""} Any sales tax is added on the invoice.</p>
          </div>
          {/* The method billing charges, and a new card only with agreement that it becomes the default (never silently). */}
          {purchase && preview.dueNowCents > 0 ? (
            inline ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3.5 py-2.5">
                <p className="min-w-0 text-strong">{card ? `Paid with ${methodName(card)}` : "You’ll enter your card on Stripe’s secure page next."}</p>
                {card ? (
                  <Button size="sm" variant="ghost" loading={hostedCard.waiting} onClick={openHostedCard}>
                    Use a different card
                  </Button>
                ) : null}
              </div>
            ) : (
              <PaymentMethodRow companyId={companyId} method={intent.card} onFallback={fallbackCard} />
            )
          ) : null}
          {intent.terms ? (
            <details className="mt-1 rounded-lg border border-border bg-[#f8f9fc] px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium text-strong focus-visible:outline-2 focus-visible:outline-[#6838ef]">What you&apos;re agreeing to</summary>
              <ul className="mt-2 grid gap-1 text-muted-foreground">
                <li>{intent.terms.planName}, billed monthly.{intent.offer ? ` When the offer ends it's ${money(intent.terms.regularMonthlyCents)} a month.` : ""} It renews automatically each month until you cancel.</li>
                {intent.terms.agents.length ? <li>Agents included: {intent.terms.agents.join(", ")}. Other agents stay locked and show how to upgrade.</li> : null}
                <li>{intent.terms.includedCredits ? `${n(intent.terms.includedCredits)} AI credits included each month, reset at renewal.` : "AI credits are included each month."} More AI work can be paid for with credit packs, only if you buy them.</li>
                <li>Texts and email aren&apos;t part of the plan price: they are paid from a separate prepaid messaging balance you add funds to.</li>
                <li>Cancel any time in Plan &amp; Usage. Access continues to the end of the month you paid for.</li>
              </ul>
            </details>
          ) : null}
          {preview.lostAgents.length || preview.lostFeatures.length ? <p className="text-strong">At that date the company loses: {[...preview.lostAgents, ...preview.lostFeatures].join(", ")}. Records, completed work, signed agreements and portal data are kept. Work already started before then finishes; new work for these stops.</p> : null}
          {intent.kind === "plan_change" && (intent.planId === "essentials" || intent.planId === "operate" || intent.planId === "expand") ? <PlanChangeEffects plan={intent.planId} /> : null}
          {intent.kind === "plan_change" && intent.planId === "expand" ? <p className="text-xs text-muted-foreground">Credits used so far this month still count after the upgrade: the new allowance is Expand&apos;s, less what was already used.</p> : null}
          {purchase && willCharge(preview) ? <PaymentTerms plan={intent.kind === "plan_change"} /> : null}
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="primary" loading={busy} onClick={() => void run(async () => {
              // Campaign attribution and the advertising choice, refreshed as the plan checkout opens (convex/acquisition.ts). Never blocks paying.
              if (intent.kind === "plan_change") await noteJourney({ companyId, journey: journeyArgs() }).catch((caught: unknown) => report(caught, "billing.journey"));
              setConfirmedHere(true);
              await confirm({ companyId, intentId });
            })}>
              {payLabel}
            </Button>
            <Button size="sm" variant="ghost" onClick={close}>
              Not now
            </Button>
          </div>
        </div>
      ) : null}
      {intent.stage === "payment_needed" && intent.payInvoiceId ? (
        <div className="mt-2 grid gap-2 text-sm">
          <p className="text-strong">{intent.problem ? null : "Your payment needs one more step."} Pay it here with your card on file, approve it with your bank if asked, or add a different card first.</p>
          {changingCard === true ? (
            <CardForm companyId={companyId} title="Pay with a different card" onClose={() => setChangingCard(false)} onFallback={() => setChangingCard(false)} />
          ) : changingCard === "consent" ? (
            <div role="group" aria-label="Change the default payment method" className="grid gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2">
              <p className="text-strong">A card you add here becomes your default for {DEFAULT_CARD_USES}{card ? `, in place of the card ending in ${card.last4}` : ""}.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" onClick={() => setChangingCard(true)}>
                  Make a new card my default
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setChangingCard(false)}>
                  Keep the current card
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <PayInvoice invoiceId={intent.payInvoiceId} label={preview ? `Pay ${money(preview.dueNowCents)}` : "Pay now"} />
              <Button size="sm" variant="ghost" loading={inline && hostedCard.waiting} onClick={() => (inline ? openHostedCard() : setChangingCard("consent"))}>
                Use a different card
              </Button>
            </div>
          )}
          <span className="text-xs text-muted-foreground">Nothing changes here until billing confirms the payment. You won&apos;t be charged twice.</span>
        </div>
      ) : null}
      {intent.url && !native && (intent.stage === "payment_needed" || intent.stage === "done") ? (
        <p className="mt-2 text-sm">
          {asked ? <span className="block text-muted-foreground">Taking you there now…</span> : null}
          <a className="font-medium underline underline-offset-2" href={intent.url}>
            {intent.kind === "portal" || intent.kind === "payment_method" ? "Continue to the billing portal" : "Continue to payment"}
          </a>
          <span className="block text-xs text-muted-foreground">Nothing changes here until billing confirms the payment.</span>
        </p>
      ) : null}
      {intent.stage === "done" && !intent.url ? <p className="mt-2 text-sm text-strong">Done. This page updates when billing confirms it.</p> : null}
      {intent.stage === "done" && intent.kind === "plan_change" && intent.change?.gains.length ? (
        <div className="mt-2 rounded-xl border border-success/40 bg-success/10 px-3 py-2 text-sm">
          <p className="font-medium text-strong">Set up your new agents</p>
          <p className="text-xs text-muted-foreground">They unlock as soon as billing confirms the plan. Each one walks you through a short setup.</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {intent.change.gains.map((row) => (
              <li key={row.agent}>
                <Link className="font-medium underline underline-offset-2" href={agentPath(row.agent as AgentId)}>
                  {row.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {purchase && intent.stage === "awaiting_confirmation" ? <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="size-3.5" aria-hidden />Payments securely processed by Stripe</p> : null}
      {intent.stage === "failed" ? <p className="mt-2 text-sm text-destructive-foreground">{intent.problem}</p> : null}
      {intent.stage !== "awaiting_confirmation" || !preview ? (
        <Button className="mt-2" size="sm" variant="ghost" onClick={close}>
          Close
        </Button>
      ) : null}
      {hostedCard.waiting ? <p role="status" className="mt-2 text-sm text-muted-foreground">Opening Stripe&rsquo;s secure card page…</p> : null}
      {hostedCard.problem ? <p role="alert" className="mt-2 text-sm text-destructive-foreground">{hostedCard.problem}</p> : null}
      <FormError message={error} />
    </div>
  );
}


/**
 * Moving to a smaller plan at renewal: nothing is paid today, the current plan runs to the end of its period, and it can
 * be undone until then. What the company would lose is said before the button, and "scheduled" only once billing shows it.
 */
function MoveDownDialog({ intent, busy, error, onClose, onConfirm }: { intent: ShownIntent; busy: boolean; error: string | null; onClose: () => void; onConfirm: () => void }) {
  const to = intent.change?.toName ?? planName(intent.planId) ?? "the smaller plan";
  const from = intent.change?.fromName ?? "your current plan";
  const preview = intent.preview;
  const at = preview?.effectiveAt ?? preview?.nextCycleAt ?? intent.renewsAt;
  const when = at ? day(at) : "your next renewal";
  const reviewing = intent.stage === "awaiting_confirmation" && preview;
  const scheduled = intent.stage === "done" && intent.checkout.planActive;
  const title = `Move to ${to}`;
  return (
    <div role="dialog" aria-label={title} className="rounded-2xl border border-brand-500/40 bg-card p-4 sm:p-5">
      <h3 className="font-heading text-lg leading-tight text-strong">{title}</h3>
      {intent.stage === "previewing" ? <p role="status" className="mt-1 text-sm text-muted-foreground">Getting the details…</p> : null}
      {reviewing ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm text-muted-foreground">
            You keep <span className="font-medium text-strong">{from}</span> until {when}. Nothing is charged today, and you can undo this any time before then.
          </p>
          <OrderSummary
            rows={[
              { label: "Due today", value: price(0, preview.currency), tone: "total" },
              { label: `${to} starts`, value: when },
              { label: `Then each month, from ${when}`, value: price(preview.nextCycleCents ?? intent.change?.toMonthlyCents ?? 0, preview.currency), tone: "strong", hint: `${intent.change?.fromMonthlyCents ? `Instead of ${price(intent.change.fromMonthlyCents, preview.currency)}. ` : ""}Renews until you cancel. Sales tax, if any, is added on the invoice.` },
              ...(intent.terms?.includedCredits ? [{ label: "AI credits each month", value: n(intent.terms.includedCredits), hint: "Credits you bought stay yours." }] : []),
            ]}
          />
          {intent.planId === "essentials" || intent.planId === "operate" || intent.planId === "recruiter" ? <PlanChangeEffects plan={intent.planId} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" loading={busy} onClick={onConfirm}>
              {at ? `Move to ${to} on ${when}` : `Move to ${to} at renewal`}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Keep {from}
            </Button>
          </div>
        </div>
      ) : intent.stage === "previewing" ? null : (
        <div className="mt-3 grid gap-3">
          {intent.stage === "failed" ? (
            <CheckoutStatus tone="danger" title="Your plan wasn't changed">{intent.problem ?? "Nothing was changed or charged."}</CheckoutStatus>
          ) : scheduled ? (
            <CheckoutStatus tone="success" title={`${to} starts ${when}`}>You keep {from} until then. To undo this, choose &ldquo;Keep the current plan&rdquo; on your plan card.</CheckoutStatus>
          ) : (
            <CheckoutStatus tone="progress" busy title="Scheduling your change…">{intent.problem ?? "Nothing is charged. This updates by itself once billing confirms it."}</CheckoutStatus>
          )}
          <Button className="justify-self-start" size="sm" variant="ghost" onClick={onClose}>
            {scheduled ? "Done" : "Close"}
          </Button>
        </div>
      )}
      <FormError message={error} />
    </div>
  );
}

type ShownIntent = NonNullable<ReturnType<typeof useQuery<typeof api.billing.intent>>>;

/**
 * Reviewing a plan or messaging funds that are paid on the provider's own page, and then where that purchase is. The
 * figures are Autumn's; the button says what the next page is, and nothing here charges anything.
 */
function HostedDialog({ intent, inline, offer, busy, error, onClose, onContinue }: { intent: ShownIntent; inline: boolean; offer: React.ComponentProps<typeof EarlyOfferConfirmNote>["offer"]; busy: boolean; error: string | null; onClose: () => void; onContinue: () => void }) {
  const hosted = intent.checkout.hosted!;
  const preview = intent.preview;
  const plan = intent.kind === "plan_change";
  const change = intent.change;
  const upgrade = !!change?.fromName && change.fromName !== change.toName;
  const name = purchaseWords({ kind: intent.kind, quantity: intent.quantity, planName: change?.toName ?? planName(intent.planId) ?? null });
  const title = !plan ? `Add ${name}` : `${intent.stage === "awaiting_confirmation" || intent.stage === "previewing" ? "Review " : ""}${upgrade ? "upgrade to " : ""}${name}`.replace(/^u/, "U");
  // With no card on file, the card page comes first (the $1.00 check needs one); the page to pay on follows it.
  const cardFirst = plan && intent.cardCheckRequired && intent.card?.status !== "valid";
  const reviewing = intent.stage === "awaiting_confirmation" && preview;
  const rows: SummaryRow[] = [];
  if (reviewing) {
    const inUsd = (value: number) => price(value, preview.currency);
    if (preview.lines.length > 1 || preview.taxCents !== undefined) for (const line of preview.lines) rows.push({ label: line.label, value: inUsd(line.cents) });
    if (preview.taxCents !== undefined) rows.push({ label: "Tax", value: inUsd(preview.taxCents) });
    rows.push({ label: "Due today", value: inUsd(preview.dueNowCents), tone: "total", hint: [plan && upgrade && preview.dueNowCents > 0 ? "For the rest of this billing period. It's worked out to the second, so the next page can differ by a few cents." : null, preview.taxCents === undefined && preview.dueNowCents > 0 ? "If sales tax applies, the final amount is worked out from your billing address on the next page, before you pay." : null].filter(Boolean).join(" ") || undefined });
    if (plan && preview.nextCycleCents !== null) rows.push({ label: intent.trialDays ? `First charge, ${day(preview.nextCycleAt)}` : `Then each month, from ${day(preview.nextCycleAt)}`, value: inUsd(preview.nextCycleCents), tone: "strong", hint: intent.terms?.discountMonths ? `${inUsd(intent.terms.firstMonthlyCents)} a month for ${intent.terms.discountMonths === 1 ? "the first month" : `the first ${intent.terms.discountMonths} paid months`}, then ${inUsd(intent.terms.regularMonthlyCents)}. Renews until you cancel.` : "Renews until you cancel." });
    if (plan) rows.push({ label: "Starts", value: preview.effectiveAt ? day(preview.effectiveAt) : intent.trialDays ? (hosted.startsHere ? "Once your card passes the check" : "When you confirm") : "When your payment is confirmed" });
  }
  return (
    <div role={inline ? "region" : "dialog"} aria-label={title} className="rounded-2xl border border-brand-500/40 bg-card p-4 sm:p-5">
      <h3 className="font-heading text-lg leading-tight text-strong">{title}</h3>
      {intent.stage === "previewing" ? <p role="status" className="mt-1 text-sm text-muted-foreground">Getting your total…</p> : null}
      {reviewing ? (
        <div className="mt-3 grid gap-3">
          {intent.problem ? (
            <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm text-strong">
              {intent.problem}
            </p>
          ) : null}
          <EarlyOfferConfirmNote early={intent.offer === "early"} offer={offer} />
          {upgrade && change ? (
            <p className="text-sm text-muted-foreground">
              From <span className="font-medium text-strong">{change.fromName}</span>
              {change.fromMonthlyCents !== null ? ` at ${usd(change.fromMonthlyCents)} a month` : ""} to <span className="font-medium text-strong">{change.toName}</span> at {usd(intent.terms?.firstMonthlyCents ?? change.toMonthlyCents)} a month. Your current subscription changes; you won&apos;t have two.
            </p>
          ) : null}
          <OrderSummary rows={rows} />
          {plan && (change?.gains.length || intent.terms?.includedCredits) ? (
            <section aria-label="What you get" className="text-sm">
              <h4 className="font-medium text-strong">What you get</h4>
              <ul className="mt-1.5 grid gap-1 text-muted-foreground sm:grid-cols-2">
                {change?.gains.map((row) => (
                  <li key={row.agent}>
                    <Check className="mr-1.5 inline size-3.5 text-success-foreground" aria-hidden />
                    {row.name}
                  </li>
                ))}
                {intent.terms?.includedCredits ? (
                  <li>
                    <Check className="mr-1.5 inline size-3.5 text-success-foreground" aria-hidden />
                    {n(intent.terms.includedCredits)} AI credits a month
                  </li>
                ) : null}
              </ul>
              {upgrade ? <p className="mt-1.5 text-xs text-muted-foreground">Credits used so far this month still count toward the new allowance. Credits you bought stay yours. Texts and email are paid from your messaging balance, as now.</p> : <p className="mt-1.5 text-xs text-muted-foreground">Texts and email are paid from a separate messaging balance.{willCharge(preview) ? "" : " Cancel any time in Plan & Usage."}</p>}
            </section>
          ) : null}
          {plan && (preview.lostAgents.length || preview.lostFeatures.length) ? <p className="text-sm text-strong">The company loses: {[...preview.lostAgents, ...preview.lostFeatures].join(", ")}.</p> : null}
          {plan && intent.cardCheckRequired ? <CardCheckNote cardFirst={cardFirst} /> : null}
          {willCharge(preview) ? <PaymentTerms plan={plan} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" loading={busy} onClick={onContinue}>
              {continueLabel(hosted.page, cardFirst, hosted.startsHere)}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Not now
            </Button>
          </div>
          <NextStepNote page={hosted.page} cardFirst={cardFirst} startsHere={hosted.startsHere} purchase={plan ? "plan" : "funds"} />
        </div>
      ) : null}
      {!reviewing && intent.stage !== "previewing" ? (
        <div className="mt-3 grid gap-3">
          <HostedProgress view={{ intentId: intent.id, what: name, plan, state: intent.checkout.state, stage: intent.stage, url: intent.url, page: hosted.page, startsHere: hosted.startsHere, closed: hosted.closed, reference: intent.checkout.reference, planActive: intent.checkout.planActive, withSupport: intent.checkout.withSupport, authenticating: intent.cardCheck?.status === "authenticating", note: intent.problem }} />
          <Button className="justify-self-start" size="sm" variant="ghost" onClick={onClose}>
            {intent.checkout.state === "fulfilled" ? "Done" : "Close"}
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

/** A credit purchase reached through IntentDialog: shown in the workspace's credit checkout, or on its own outside it. */
function TopUpCheckout({ intentId, onClose }: { intentId: Id<"billingIntents">; onClose: () => void }) {
  const host = useCreditCheckout();
  useEffect(() => {
    if (!host) return;
    host.show(intentId);
    onClose();
  }, [host, intentId, onClose]);
  return host ? null : <CreditCheckout intentId={intentId} onClose={onClose} />;
}

export function OwnerOnly({ what }: { what: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center">
      <p className="text-base font-semibold text-strong">{what} is for the Owner</p>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">Ask the company&apos;s Owner if you need something from this page.</p>
    </div>
  );
}

export function PlanBilling() {
  return (
    <Guard>
      <PlanUsageInner />
    </Guard>
  );
}
