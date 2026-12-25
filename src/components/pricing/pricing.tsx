/**
 * The pricing experience (the Owner's brief, sections 04–06): the hero, the three plan cards, Enterprise, the Recruiter
 * band and the plan comparison. Server components only: everything here reads without JavaScript, and the page's data
 * (src/lib/pricing/view.ts) holds no price the backend didn't send, so Expand's internal price can't reach a browser.
 */
import Link from "next/link";

import { ArrowRight, Building2, Check, MapPin, ShieldCheck, Sparkles, Users } from "@/components/icons";
import { AgentMark } from "@/components/marketing/agent-mark";
import { buttonVariants } from "@/components/ui/button-variants";
import { COMPARE_ID } from "@/lib/pricing/paths";
import type { PlanCard, PricingView } from "@/lib/pricing/view";
import { marketingLead, marketingSectionTitle } from "@/lib/marketing/ui";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";
import type { Cell, Highlight } from "../../../convex/lib/subscriptions/plans";

/** "Coming soon" and "Planned": small, plain, never a disabled look. */
function StatusPill({ status, tone = "light" }: { status: "coming_soon" | "planned"; tone?: "light" | "dark" }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-px text-[10px] font-semibold tracking-wide uppercase", tone === "dark" ? "bg-white/10 text-[#d9ceff] ring-1 ring-white/15" : "bg-[#eee8ff] text-[#5126c7] ring-1 ring-[#6838ef]/20")}>
      {status === "coming_soon" ? "Coming soon" : "Planned"}
    </span>
  );
}

/** The plan's agents as overlapping faces; an agent that is coming soon is shown softened, with its name said in words. */
function AgentStack({ agents, tone }: { agents: PlanCard["agents"]; tone: "light" | "dark" }) {
  const live = agents.filter((agent) => !agent.comingSoon);
  const soon = agents.filter((agent) => agent.comingSoon);
  return (
    <div>
      <div className="flex items-center" aria-hidden>
        {agents.map((agent, index) => (
          <span
            key={agent.id}
            className={cn("relative flex rounded-full p-[2px] ring-2", tone === "dark" ? "bg-[#211a35] ring-[#3a2f5c]" : "bg-card ring-[#e4dcff]", index > 0 && "-ml-2.5", agent.comingSoon && "opacity-55 grayscale")}
            style={{ zIndex: 20 - index }}
          >
            <AgentMark id={agent.id} size="md" />
          </span>
        ))}
      </div>
      <p className={cn("mt-2.5 text-[13px] leading-snug", tone === "dark" ? "text-[#cfc8e3]" : "text-muted-foreground")}>
        {live.map((agent) => agent.name).join(", ")}
        {soon.length ? <span>{` · ${soon.map((agent) => agent.name).join(", ")} coming soon`}</span> : null}
      </p>
    </div>
  );
}

function HighlightList({ items, tone }: { items: Highlight[]; tone: "light" | "dark" }) {
  return (
    <ul className="grid gap-2.5">
      {items.map((item) => (
        <li key={item.text} className={cn("flex items-start gap-2.5 text-[14px] leading-snug", tone === "dark" ? "text-white" : "text-strong")}>
          <span aria-hidden className={cn("mt-px inline-flex size-[18px] shrink-0 items-center justify-center rounded-full", tone === "dark" ? "bg-white/10 text-[#cdbfff]" : "bg-[#eee8ff] text-[#5126c7]")}>
            <Check className="size-3" />
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {item.text}
            {item.status === "available" ? null : <StatusPill status={item.status} tone={tone} />}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Operate's price: the early-user price inside the card when a new company can have it, never a counter or countdown. */
function OperatePrice({ card }: { card: PlanCard }) {
  const offer = card.offer;
  if (offer?.kind === "early") {
    return (
      <div>
        <p className="flex flex-wrap items-baseline gap-x-2.5 text-strong">
          <span className="text-xl text-muted-foreground line-through decoration-[#6838ef]/70 decoration-2">
            <span className="sr-only">Regular price </span>
            {offer.regular.text}
          </span>
          <span className="font-heading text-5xl tracking-tight">{offer.price.text}</span>
          <span className="text-sm text-muted-foreground">/month</span>
        </p>
        {/* The approved terms in full (src/lib/marketing/content.ts PRICING; tests/e2e/smoke.mjs): who, how much, how long, the price after. */}
        <p className="mt-1.5 text-[13px] font-medium text-strong">
          for your first {offer.months} months, then {offer.regular.text}/month.
        </p>
        <p className="mt-0.5 text-[12px] text-muted-foreground">
          {offer.trialDays ? `Starts with a ${offer.trialDays}-day free trial. ` : ""}Early-user pricing for the first {offer.places} companies. While places last.
        </p>
      </div>
    );
  }
  return (
    <div>
      <p className="flex items-baseline gap-1.5 text-strong">
        <span className="font-heading text-5xl tracking-tight">{card.price?.text}</span>
        <span className="text-sm text-muted-foreground">/month</span>
      </p>
      {offer?.kind === "trial" ? <p className="mt-1.5 text-[12px] text-muted-foreground">{offer.trialDays}-day free trial for new companies. Card required.</p> : <p className="mt-1.5 text-[12px] text-muted-foreground">Billed monthly. Cancel any time.</p>}
    </div>
  );
}

function PlanCardView({ card }: { card: PlanCard }) {
  const dark = card.emphasis === "premium";
  const featured = card.emphasis === "featured";
  return (
    <article
      aria-labelledby={`plan-${card.id}`}
      data-plan={card.id}
      className={cn(
        "relative flex flex-col overflow-hidden rounded-[24px] p-6 sm:p-7",
        dark && "bg-[#211a35] text-white shadow-[0_30px_80px_-40px_rgba(33,26,53,0.9)]",
        featured && "border-2 border-[#6838ef] bg-card shadow-[0_34px_90px_-42px_rgba(104,56,239,0.75)] lg:-mt-4 lg:pb-10",
        !dark && !featured && "border border-border bg-card shadow-[0_20px_50px_-40px_rgba(33,26,53,0.45)]",
      )}
    >
      {dark ? <div aria-hidden className="pointer-events-none absolute -top-24 -right-20 size-72 rounded-full bg-[radial-gradient(closest-side,rgba(104,56,239,0.55),transparent)] blur-2xl" /> : null}
      {featured ? <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#eee8ff] to-transparent" /> : null}
      <div className="relative flex items-center justify-between gap-3">
        <h3 id={`plan-${card.id}`} className={cn("font-heading text-2xl tracking-tight", dark ? "text-white" : "text-strong")}>
          {card.name}
        </h3>
        {card.badge ? (
          <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-[0.08em] uppercase", dark ? "bg-white/10 text-[#e3daff] ring-1 ring-white/20" : "bg-[#6838ef] text-white")}>
            {featured ? <Sparkles aria-hidden className="size-3" /> : null}
            {card.badge}
          </span>
        ) : null}
      </div>
      <p className={cn("relative mt-1 text-[15px] font-medium", dark ? "text-[#d9ceff]" : "text-[#5126c7]")}>{card.tagline}</p>

      <div className="relative mt-5 min-h-[92px]">
        {card.id === "operate" ? (
          <OperatePrice card={card} />
        ) : card.price ? (
          <div>
            <p className="flex items-baseline gap-1.5 text-strong">
              <span className="font-heading text-5xl tracking-tight">{card.price.text}</span>
              <span className="text-sm text-muted-foreground">/month</span>
            </p>
            <p className="mt-1.5 text-[12px] text-muted-foreground">{card.offer?.kind === "trial" ? `${card.offer.trialDays}-day free trial for new companies. Card required.` : "Billed monthly. Cancel any time."}</p>
          </div>
        ) : (
          <div>
            <p className="font-heading text-[28px] leading-tight tracking-tight text-white">Opening by invitation</p>
            <p className="mt-1.5 text-[13px] text-[#cfc8e3]">Join the waitlist to hear first when Expand opens for businesses at your scale.</p>
          </div>
        )}
      </div>

      <p className={cn("relative mt-4 text-[14px] leading-relaxed", dark ? "text-[#cfc8e3]" : "text-muted-foreground")}>{card.description}</p>

      <div className="relative mt-5">
        <AgentStack agents={card.agents} tone={dark ? "dark" : "light"} />
      </div>

      <div className="relative mt-6">
        <Link
          href={card.cta.href}
          data-cta-position={`pricing-${card.id}`}
          className={cn(
            "w-full justify-center",
            dark ? cn(buttonVariants({ variant: "outline", size: "lg" }), "border-white/25 bg-white text-[#211a35] hover:bg-[#eee8ff]") : featured ? buttonVariants({ variant: "gradient", size: "lg" }) : buttonVariants({ variant: "outline", size: "lg" }),
          )}
        >
          {card.cta.label}
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>

      <div className={cn("relative mt-6 border-t pt-5", dark ? "border-white/10" : "border-border")}>
        <HighlightList items={card.highlights} tone={dark ? "dark" : "light"} />
      </div>
    </article>
  );
}

export function PricingHero({ hero }: { hero: PricingView["hero"] }) {
  return (
    <div className="mx-auto max-w-3xl text-center">
      <p className={cn(sectionLabel, "justify-center")}>{hero.eyebrow}</p>
      <h1 className="mt-4 font-heading text-[2.3rem] leading-[1.06] tracking-tight text-strong sm:text-5xl md:text-[3.4rem]">{hero.headline}</h1>
      <p className="mx-auto mt-5 max-w-2xl text-[15px] leading-relaxed text-muted-foreground sm:text-lg">{hero.subheadline}</p>
    </div>
  );
}

export function PlanCards({ cards }: { cards: PlanCard[] }) {
  return (
    <div className={cn("grid items-start gap-6 lg:pt-4", cards.length === 3 ? "lg:grid-cols-3" : cards.length === 2 ? "mx-auto max-w-4xl md:grid-cols-2" : "mx-auto max-w-md")}>
      {cards.map((card) => (
        <PlanCardView key={card.id} card={card} />
      ))}
    </div>
  );
}

/** An illustration of one organization run from one place. Labelled as illustrative: no customer, place or figure is real. */
function OrganizationIllustration() {
  const sites = [
    { name: "North location", agents: ["sales", "dispatch", "customer-care"] as const, teams: "3 cleaning teams" },
    { name: "Downtown location", agents: ["recruiter", "dispatch", "quality"] as const, teams: "4 cleaning teams" },
    { name: "Commercial division", agents: ["sales", "retention", "marketing"] as const, teams: "2 cleaning teams" },
  ];
  return (
    <figure className="relative rounded-[20px] border border-[#6838ef]/15 bg-white/80 p-4 shadow-[0_24px_60px_-40px_rgba(104,56,239,0.6)] sm:p-5">
      <figcaption className="mb-3 flex justify-end">
        <span className="rounded-full bg-[#f8f9fc] px-2 py-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase ring-1 ring-border">Illustrative example</span>
      </figcaption>
      <div className="flex items-center gap-2.5 rounded-xl border border-[#6838ef]/25 bg-[#eee8ff]/60 px-3 py-2.5">
        <span className="grid size-8 place-items-center rounded-lg bg-[#6838ef] text-white">
          <Building2 aria-hidden className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-strong">Your organization</span>
          <span className="block text-[12px] text-muted-foreground">Centralized oversight of every location</span>
        </span>
      </div>
      <div aria-hidden className="mx-auto h-4 w-px bg-[#6838ef]/30" />
      <ul className="grid gap-2 sm:grid-cols-3">
        {sites.map((site) => (
          <li key={site.name} className="rounded-xl border border-border bg-card p-3">
            <p className="flex items-center gap-1.5 text-[12px] font-semibold text-strong">
              <MapPin aria-hidden className="size-3.5 text-[#5126c7]" />
              {site.name}
            </p>
            <div className="mt-2 flex items-center" aria-hidden>
              {site.agents.map((agent, index) => (
                <span key={agent} className={cn("rounded-full bg-card p-[1.5px] ring-1 ring-[#e4dcff]", index > 0 && "-ml-1.5")}>
                  <AgentMark id={agent} size="sm" />
                </span>
              ))}
            </div>
            <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
              <Users aria-hidden className="size-3" />
              {site.teams}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-xl bg-[#f8f9fc] px-3 py-2 ring-1 ring-border">
        <ShieldCheck aria-hidden className="size-3.5 text-[#5126c7]" />
        <span className="text-[11px] font-semibold text-strong">Organization-level controls</span>
        {["Approvals", "Roles and sign-on", "Data retention"].map((label) => (
          <span key={label} className="rounded-full bg-card px-2 py-0.5 text-[11px] text-muted-foreground ring-1 ring-border">
            {label}
          </span>
        ))}
      </div>
    </figure>
  );
}

export function EnterpriseBand({ enterprise }: { enterprise: PricingView["enterprise"] }) {
  if (!enterprise.shown) return null;
  return (
    <section aria-labelledby="enterprise-title" className="relative overflow-hidden rounded-[28px] border border-[#6838ef]/15 bg-gradient-to-br from-[#eee8ff] via-[#f8f9fc] to-white p-6 sm:p-10">
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -left-24 size-80 rounded-full bg-[radial-gradient(closest-side,rgba(104,56,239,0.18),transparent)] blur-2xl" />
      <div className="relative grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <p className={sectionLabel}>Enterprise</p>
          <h2 id="enterprise-title" className={cn(marketingSectionTitle, "mt-3")}>
            {enterprise.headline}
          </h2>
          <p className={cn(marketingLead, "mt-4")}>{enterprise.description}</p>
          <p className="mt-2 text-sm text-muted-foreground">{enterprise.positioning}</p>
          <div className="mt-6 grid gap-4">
            <ul className="grid gap-2">
              {enterprise.capabilities
                .filter((item) => item.status === "available")
                .map((item) => (
                  <li key={item.text} className="flex items-start gap-2 text-[13px] font-medium leading-snug text-strong">
                    <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[#5126c7]" />
                    {item.text}
                  </li>
                ))}
            </ul>
            <div>
              <p className="flex items-center gap-2 text-[12px] font-semibold text-strong">
                <StatusPill status="planned" />
                Being built with early Enterprise organizations
              </p>
              <ul className="mt-2.5 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                {enterprise.capabilities
                  .filter((item) => item.status === "planned")
                  .map((item) => (
                    <li key={item.text} className="flex items-start gap-2 text-[13px] leading-snug text-muted-foreground">
                      <span aria-hidden className="mt-[5px] size-2 shrink-0 rounded-full border border-[#6838ef]/50" />
                      {item.text}
                    </li>
                  ))}
              </ul>
            </div>
          </div>
          <p className="mt-4 text-[12px] text-muted-foreground">Pricing is agreed individually.</p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link href={enterprise.cta.href} data-cta-position="pricing-enterprise" className={buttonVariants({ variant: "gradient", size: "lg" })}>
              {enterprise.cta.label}
              <ArrowRight aria-hidden className="size-4" />
            </Link>
            <Link href={enterprise.consultation.href} data-cta-position="pricing-enterprise-call" className="rounded text-center text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
              {enterprise.consultation.label}
            </Link>
          </div>
        </div>
        <OrganizationIllustration />
      </div>
    </section>
  );
}

export function RecruiterBand({ recruiter }: { recruiter: PricingView["recruiter"] }) {
  return (
    <section aria-labelledby="recruiter-title" className="flex flex-col gap-4 rounded-[20px] border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="flex items-center gap-4">
        <AgentMark id="recruiter" size="lg" />
        <div>
          <h2 id="recruiter-title" className="font-heading text-lg tracking-tight text-strong">
            {recruiter.headline}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{recruiter.body}</p>
        </div>
      </div>
      <Link href={recruiter.link.href} data-cta-position="pricing-recruiter" className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
        {recruiter.link.label}
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </section>
  );
}

function CellView({ cell }: { cell: Cell }) {
  const note = cell.note ? <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{cell.note}</span> : null;
  if (cell.kind === "included")
    return (
      <>
        <span className="inline-flex size-5 items-center justify-center rounded-full bg-[#eee8ff] text-[#5126c7]">
          <Check aria-hidden className="size-3.5" />
          <span className="sr-only">Included</span>
        </span>
        {note}
      </>
    );
  if (cell.kind === "not_included")
    return (
      <>
        <span aria-hidden className="text-muted-foreground">—</span>
        <span className="sr-only">Not included</span>
        {note}
      </>
    );
  if (cell.kind === "coming_soon" || cell.kind === "planned")
    return (
      <>
        <StatusPill status={cell.kind} />
        {note}
      </>
    );
  return (
    <>
      <span className="text-[13px] font-medium text-strong">{"text" in cell ? cell.text : null}</span>
      {note}
    </>
  );
}

/** The comparison: each group collapsible, the first open; readable and usable without JavaScript. */
/** One column per plan on the page (written out in full so the styles are built). */
const COMPARISON_GRID: Record<number, string> = {
  1: "grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] items-start gap-x-3",
  2: "grid grid-cols-[minmax(0,1.5fr)_repeat(2,minmax(0,1fr))] items-start gap-x-3",
  3: "grid grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))] items-start gap-x-3",
};

export function PlanComparison({ comparison }: { comparison: PricingView["comparison"] }) {
  if (comparison.plans.length === 0) return null;
  const grid = COMPARISON_GRID[comparison.plans.length] ?? COMPARISON_GRID[3];
  return (
    <section id={COMPARE_ID} aria-labelledby="compare-title" className="scroll-mt-24">
      <p className={sectionLabel}>Compare plans</p>
      <h2 id="compare-title" className={cn(marketingSectionTitle, "mt-3")}>
        Everything in each plan.
      </h2>
      <p className={cn(marketingLead, "mt-3")}>Open a group to see what each plan includes. Coming soon means it joins the plan once it is released; planned means it is part of a plan that is not open yet.</p>
      <div className="mt-8 rounded-[20px] border border-border bg-card">
        <div className={cn(grid, "sticky top-16 z-10 rounded-t-[20px] border-b border-border bg-card/95 px-4 py-3 backdrop-blur sm:px-5")} aria-hidden>
          <span className="text-[12px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Plan</span>
          {comparison.plans.map((plan) => (
            <span key={plan.id} className={cn("text-[13px] font-semibold", plan.id === "operate" ? "text-[#5126c7]" : "text-strong")}>
              {plan.name}
            </span>
          ))}
        </div>
        {comparison.groups.map((group, index) => (
          <details key={group.id} open={index === 0} className="group border-b border-border last:border-b-0">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-[15px] font-semibold text-strong focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#6838ef] sm:px-5 [&::-webkit-details-marker]:hidden">
              {group.label}
              <span aria-hidden className="text-lg leading-none text-muted-foreground transition-transform group-open:rotate-45 motion-reduce:transition-none">
                +
              </span>
            </summary>
            <table className="w-full border-collapse">
              <caption className="sr-only">{group.label}</caption>
              <thead className="sr-only">
                <tr>
                  <th scope="col">Feature</th>
                  {comparison.plans.map((plan) => (
                    <th key={plan.id} scope="col">
                      {plan.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <tr key={row.id} className={cn(grid, "border-t border-border/70 px-4 py-3 sm:px-5")}>
                    <th scope="row" className="text-left font-normal">
                      <span className="block text-[13px] font-medium text-strong">{row.label}</span>
                      {row.hint ? <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">{row.hint}</span> : null}
                    </th>
                    {comparison.plans.map((plan) => (
                      <td key={plan.id} className="min-w-0 text-left">
                        <CellView cell={row.cells[plan.id]} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ))}
      </div>
    </section>
  );
}

/**
 * The homepage's compact pricing: Enterprise and the Recruiter-only offer as two quiet rows under the plan cards, so
 * they stay easy to find without competing with the plans. Same words, links and analytics positions as the bands
 * on /pricing; headings sit one level under the homepage's pricing heading.
 */
function SecondaryOffers({ enterprise, recruiter }: { enterprise: PricingView["enterprise"]; recruiter: PricingView["recruiter"] }) {
  const link = "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded text-sm font-semibold text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
  return (
    <ul className="grid divide-y divide-border rounded-[20px] border border-border bg-card">
      {enterprise.shown ? (
        <li className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="min-w-0">
            <p className={sectionLabel}>Enterprise</p>
            <h3 className="mt-1 font-heading text-lg tracking-tight text-strong">{enterprise.headline}</h3>
            <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{enterprise.description} Pricing is agreed individually.</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-x-5">
            <Link href={enterprise.cta.href} data-cta-position="pricing-enterprise" className={link}>
              {enterprise.cta.label}
              <ArrowRight aria-hidden className="size-4" />
            </Link>
            <Link href={enterprise.consultation.href} data-cta-position="pricing-enterprise-call" className={link}>
              {enterprise.consultation.label}
            </Link>
          </div>
        </li>
      ) : null}
      <li className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-center gap-4">
          <AgentMark id="recruiter" size="lg" />
          <div>
            <h3 className="font-heading text-lg tracking-tight text-strong">{recruiter.headline}</h3>
            <p className="mt-0.5 text-sm text-muted-foreground">{recruiter.body}</p>
          </div>
        </div>
        <Link href={recruiter.link.href} data-cta-position="pricing-recruiter" className={link}>
          {recruiter.link.label}
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </li>
    </ul>
  );
}

/** The whole experience, in order. `compact` (the homepage) leaves out the hero and the comparison. */
export function PricingExperience({ view, compact = false }: { view: PricingView; compact?: boolean }) {
  return (
    <div className="grid gap-10 sm:gap-14">
      {compact ? null : <PricingHero hero={view.hero} />}
      <PlanCards cards={view.cards} />
      {compact ? (
        <SecondaryOffers enterprise={view.enterprise} recruiter={view.recruiter} />
      ) : (
        <>
          <EnterpriseBand enterprise={view.enterprise} />
          <RecruiterBand recruiter={view.recruiter} />
        </>
      )}
      {compact ? (
        <p className="text-center">
          <Link href={`/pricing#${COMPARE_ID}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#5126c7] underline-offset-4 hover:underline">
            Compare every plan
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </p>
      ) : (
        <PlanComparison comparison={view.comparison} />
      )}
    </div>
  );
}
