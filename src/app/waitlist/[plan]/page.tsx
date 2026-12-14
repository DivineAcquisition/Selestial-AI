import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Check } from "@/components/icons";
import { AgentMark } from "@/components/marketing/agent-mark";
import { WaitlistForm } from "@/components/pricing/waitlist-form";
import { PublicPage } from "@/components/trust/public-page";
import { marketingLead, marketingPageGutter, marketingShell } from "@/lib/marketing/ui";
import { PRICING_PATH } from "@/lib/pricing/paths";
import { loadPublicTrust } from "@/lib/trust/public";
import { turnstileWidget } from "@/lib/turnstile/server";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

import { cardHighlights, ENTERPRISE_CAPABILITIES, ENTERPRISE_CONSULTATION, planAgents, TIER_COPY } from "../../../../convex/lib/subscriptions/plans";

const PLANS = ["expand", "enterprise"] as const;
type Plan = (typeof PLANS)[number];

export function generateStaticParams() {
  return PLANS.map((plan) => ({ plan }));
}

export async function generateMetadata({ params }: { params: Promise<{ plan: string }> }): Promise<Metadata> {
  const { plan } = await params;
  if (!(PLANS as readonly string[]).includes(plan)) return {};
  const copy = TIER_COPY[plan as Plan];
  return { title: `${copy.name} waitlist`, description: `${copy.positioning} Join the ${copy.name} waitlist to hear first when it opens.`, alternates: { canonical: `/waitlist/${plan}` } };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value.slice(0, 120) : undefined);

/** The Expand and Enterprise waitlists: what the plan is for, and a short form. No price is shown for either. */
export default async function WaitlistPage({ params, searchParams }: { params: Promise<{ plan: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ plan }, query, trust] = await Promise.all([params, searchParams, loadPublicTrust()]);
  if (!(PLANS as readonly string[]).includes(plan)) notFound();
  const id = plan as Plan;
  const copy = TIER_COPY[id];
  const points = id === "expand" ? cardHighlights("expand") : ENTERPRISE_CAPABILITIES.filter((item) => item.status === "available").concat(ENTERPRISE_CAPABILITIES.filter((item) => item.status === "planned").slice(0, 6));
  const source = one(query.from) ?? "pricing";
  return (
    <PublicPage trust={trust} offer="platform">
      <div className={cn(marketingPageGutter, "relative isolate pt-10 pb-20 sm:pt-16 sm:pb-28")}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 mx-auto h-[380px] max-w-4xl rounded-full bg-[radial-gradient(closest-side,rgba(104,56,239,0.14),transparent)] blur-2xl" />
        <div className={cn(marketingShell, "grid items-start gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]")}>
          <div>
            <Link href={PRICING_PATH} className="text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline">
              ← All plans
            </Link>
            <p className={cn(sectionLabel, "mt-6")}>{copy.name} waitlist</p>
            <h1 className="mt-3 font-heading text-[2.2rem] leading-[1.08] tracking-tight text-strong sm:text-5xl">{copy.tagline}</h1>
            <p className={cn(marketingLead, "mt-4")}>{copy.description}</p>
            <p className="mt-2 text-sm text-muted-foreground">{copy.positioning}</p>
            {id === "expand" ? (
              <div className="mt-6 flex items-center" aria-hidden>
                {planAgents("expand").map((agent, index) => (
                  <span key={agent.id} className={cn("rounded-full bg-card p-[2px] ring-2 ring-[#e4dcff]", index > 0 && "-ml-2.5", !agent.released && "opacity-55 grayscale")} style={{ zIndex: 20 - index }}>
                    <AgentMark id={agent.id} size="md" />
                  </span>
                ))}
              </div>
            ) : null}
            <ul className="mt-6 grid gap-2.5">
              {points.map((point) => (
                <li key={point.text} className="flex items-start gap-2.5 text-[14px] text-strong">
                  <span aria-hidden className="mt-px inline-flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[#eee8ff] text-[#5126c7]">
                    <Check className="size-3" />
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {point.text}
                    {point.status === "available" ? null : (
                      <span className="rounded-full bg-[#eee8ff] px-2 py-px text-[10px] font-semibold tracking-wide text-[#5126c7] uppercase ring-1 ring-[#6838ef]/20">{point.status === "coming_soon" ? "Coming soon" : "Planned"}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-6 text-sm text-muted-foreground">
              {id === "enterprise" ? (
                <>
                  Pricing is agreed individually.{" "}
                  <Link href={ENTERPRISE_CONSULTATION.href} className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
                    {ENTERPRISE_CONSULTATION.label}
                  </Link>
                </>
              ) : (
                <>Joining costs nothing and commits you to nothing. Already on Selestial? Join from Plan &amp; Usage in your workspace, where we fill in what we already know.</>
              )}
            </p>
          </div>
          <WaitlistForm plan={id} source={source} attribution={{ utm_source: one(query.utm_source), utm_medium: one(query.utm_medium), utm_campaign: one(query.utm_campaign), landingPage: `/waitlist/${id}` }} turnstile={turnstileWidget("waitlist")} />
        </div>
      </div>
    </PublicPage>
  );
}
