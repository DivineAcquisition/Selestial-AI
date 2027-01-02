import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { LogoMark } from "@/components/brand/logo";
import { ArrowRight, BotIcon, Check, CircleDashed, DesktopIcon, ListChecks, Minus, TableIcon, UserCheckIcon, Users } from "@/components/icons";
import { EarlyAccessLink } from "@/components/marketing/chrome";
import { ShinyLabel } from "@/components/marketing/saas-frame";
import { AGENT_PAGES, AGENT_PAGE_IDS, agentPagePath } from "@/lib/marketing/agent-pages";
import { listNames, type Sale } from "@/lib/marketing/catalog";
import {
  AT_A_GLANCE,
  CHECKED_ON_WORDS,
  COMPARE_DISCLOSURE,
  COMPARE_HUB,
  COMPARE_IDS,
  COMPARE_PATH,
  COMPETITORS,
  GLANCE_COLUMNS,
  GLANCE_MOVING,
  OWNER_QUESTIONS,
  SELESTIAL,
  SELESTIAL_LIMITS,
  SELESTIAL_WORK,
  compareFaq,
  comparePath,
  moving,
  selestialPrice,
  type CompareId,
  type Competitor,
  type GlanceCell,
  type GlanceColumn,
} from "@/lib/marketing/compare";
import { APP_NAME } from "@/lib/constants";
import { PRIMARY_CTA } from "@/lib/marketing/content";
import { INTEGRATIONS_PATH } from "@/lib/marketing/integrations-page";
import { marketingBody, marketingCardTitle, marketingLead, marketingPageGutter, marketingSectionTitle, marketingShell } from "@/lib/marketing/ui";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

const linkClass = "font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";

const reviewedWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

function Disclosure() {
  return <p className="text-xs leading-relaxed text-muted-foreground">{COMPARE_DISCLOSURE}</p>;
}

/**
 * A product's tile: Selestial's app icon, or the other product's own site icon (see Competitor.icon).
 * Decorative: the product's name is always written beside the tile.
 */
function ProductTile({ id, size = "md" }: { id: GlanceColumn; size?: "sm" | "md" | "lg" }) {
  const box = { sm: "size-7 rounded-[8px]", md: "size-10 rounded-[10px]", lg: "size-14 rounded-[14px]" }[size];
  const inset = { sm: "p-1", md: "p-1.5", lg: "p-2" }[size];
  const pixels = { sm: 56, md: 80, lg: 112 }[size];
  if (id === "selestial") return <LogoMark className={cn("shrink-0", box)} />;
  const { icon } = COMPETITORS[id];
  return (
    <span aria-hidden className={cn("box-border inline-flex shrink-0 items-center justify-center overflow-hidden border border-border", icon.padded ? cn("bg-white", inset) : "bg-card", box)}>
      <Image src={icon.src} alt="" width={pixels} height={pixels} className="size-full object-contain" />
    </span>
  );
}

const columnName = (id: GlanceColumn) => (id === "selestial" ? APP_NAME : COMPETITORS[id].name);

const releasedAgents = AGENT_PAGE_IDS.filter((id) => AGENT_PAGES[id].status === "live");

/** The released agents' faces in a row. Decorative: the count and names are written beside them. */
function AgentFaces({ max = 5 }: { max?: number }) {
  const shown = releasedAgents.slice(0, max);
  const more = releasedAgents.length - shown.length;
  return (
    <span className="flex items-center" aria-hidden>
      {shown.map((id, index) => (
        <Image key={id} src={`/agents/${id}.webp`} alt="" width={56} height={56} className={cn("size-7 rounded-full ring-2 ring-card", index > 0 && "-ml-2")} />
      ))}
      {more > 0 ? <span className="-ml-2 inline-flex size-7 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-card">+{more}</span> : null}
    </span>
  );
}

function Hero({ eyebrow, title, lead, visual }: { eyebrow: string; title: string; lead: string; visual?: ReactNode }) {
  return (
    <section className={cn(marketingPageGutter, "relative overflow-hidden pt-10 pb-12 sm:pt-16 sm:pb-16")}>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[480px] bg-[radial-gradient(60%_60%_at_70%_0%,color-mix(in_oklab,var(--color-brand-500)_14%,transparent),transparent)]" />
      <div className={cn(marketingShell, visual && "grid items-center gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]")}>
        <div className="min-w-0">
          <ShinyLabel>{eyebrow}</ShinyLabel>
          <h1 className="max-w-4xl font-heading text-[2.4rem] leading-[1.06] tracking-tight text-strong sm:text-5xl md:text-[3.25rem] md:leading-[1.05]">{title}</h1>
          <p className={cn(marketingLead, "mt-5")}>{lead}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <EarlyAccessLink position="compare-hero">{PRIMARY_CTA.label}</EarlyAccessLink>
          </div>
        </div>
        {visual ? <div className="min-w-0">{visual}</div> : null}
      </div>
    </section>
  );
}

/** The hub's hero picture: Selestial at the top, the three products it's compared with below, each a link. */
function HubLockup() {
  return (
    <div className="glass-card rounded-2xl p-5 sm:p-6">
      <div className="flex items-center gap-3">
        <ProductTile id="selestial" size="lg" />
        <div className="min-w-0">
          <p className="font-heading text-lg text-strong">{APP_NAME}</p>
          <p className="text-sm text-muted-foreground">{SELESTIAL.kind}</p>
        </div>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <AgentFaces />
        <p className="text-xs text-muted-foreground">{releasedAgents.length} released agents</p>
      </div>
      <p className="my-5 flex items-center gap-3 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
        <span className="h-px flex-1 bg-border" aria-hidden />
        Compared with
        <span className="h-px flex-1 bg-border" aria-hidden />
      </p>
      <ul className="grid gap-2">
        {COMPARE_IDS.map((id) => (
          <li key={id}>
            <Link href={comparePath(id)} className="group flex items-center gap-3 rounded-xl border border-transparent p-2 transition-colors hover:border-border hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
              <ProductTile id={id} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-strong">{COMPETITORS[id].name}</span>
                <span className="block truncate text-xs text-muted-foreground">{COMPETITORS[id].kind}</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A comparison page's hero picture: the two products side by side. */
function DetailLockup({ c }: { c: Competitor }) {
  return (
    <div className="relative grid grid-cols-2 gap-3 glass-card rounded-2xl p-4 sm:p-6">
      {(["selestial", c.id] as const).map((id) => (
        <div key={id} className={cn("flex min-w-0 flex-col items-center gap-2 rounded-xl p-4 text-center", id === "selestial" ? "bg-brand-500/5" : "bg-muted/40")}>
          <ProductTile id={id} size="lg" />
          <p className="font-heading text-base text-strong">{columnName(id)}</p>
          <p className="text-xs leading-snug text-muted-foreground">{id === "selestial" ? SELESTIAL.kind : c.kind}</p>
        </div>
      ))}
      <span aria-hidden className="absolute top-1/2 left-1/2 inline-flex size-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-xs font-semibold text-muted-foreground">
        vs
      </span>
    </div>
  );
}

/** Two ways the work gets done, drawn as steps: software a team operates, or agents that do the work. */
function WaysOfWorking() {
  const ways = [
    {
      title: "Software you operate",
      note: "Field service, booking and scheduling software keeps your records and gives your team the screens. Some now add AI that answers calls or suggests next steps.",
      steps: [
        { icon: Users, label: "Your team" },
        { icon: DesktopIcon, label: "Works the screens" },
        { icon: ListChecks, label: "The day gets done" },
      ],
      selestial: false,
    },
    {
      title: APP_NAME,
      note: SELESTIAL.work,
      steps: [
        { icon: TableIcon, label: "Your own records" },
        { icon: BotIcon, label: "Agents do the work" },
        { icon: UserCheckIcon, label: "You make the calls you kept" },
      ],
      selestial: true,
    },
  ];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {ways.map((way) => (
        <div key={way.title} className={cn("rounded-xl border p-5", way.selestial ? "border-brand-500/30 bg-brand-500/5" : "border-dashed border-border bg-card/60")}>
          <h2 className={marketingCardTitle}>{way.title}</h2>
          <ol className="mt-4 flex items-start gap-1.5 sm:gap-2">
            {way.steps.map((step, index) => (
              <li key={step.label} className="flex min-w-0 flex-1 items-start gap-1.5 sm:gap-2">
                <span className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
                  <span className={cn("inline-flex size-10 items-center justify-center rounded-full", way.selestial ? "bg-brand-500/15 text-brand-600" : "bg-muted text-muted-foreground")}>
                    <step.icon className="size-5" aria-hidden />
                  </span>
                  <span className="text-xs leading-snug text-strong">{step.label}</span>
                </span>
                {index < way.steps.length - 1 ? <ArrowRight className="mt-3 size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
              </li>
            ))}
          </ol>
          <p className={cn(marketingBody, "mt-4")}>{way.note}</p>
          {way.selestial ? (
            <div className="mt-4 flex items-center gap-2">
              <AgentFaces max={8} />
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

const MARK_WORDS = { yes: "Yes", no: "No", not_described: "Not described" } as const;

function GlanceValue({ cell }: { cell: GlanceCell }) {
  const icon =
    cell.mark === "yes" ? (
      <Check className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
    ) : cell.mark === "no" ? (
      <Minus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
    ) : cell.mark === "not_described" ? (
      <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground/70" aria-hidden />
    ) : null;
  return (
    <span className="flex items-start gap-1.5">
      {icon}
      <span>
        {cell.mark && cell.mark !== "not_described" ? <span className="sr-only">{MARK_WORDS[cell.mark]}: </span> : null}
        {cell.text}
      </span>
    </span>
  );
}

/**
 * Selestial and the three products in one short table. On a comparison page, that product's column is
 * highlighted beside Selestial's.
 */
export function CompareAtAGlance({ highlight }: { highlight?: CompareId }) {
  return (
    <div className="grid gap-3">
      <div className="overflow-x-auto glass-card rounded-xl">
        <table className="w-full min-w-[760px] table-fixed text-left text-sm">
          <caption className="sr-only">{APP_NAME}, Jobber, Housecall Pro and BookingKoala at a glance</caption>
          <colgroup>
            <col className="w-[18%]" />
            {GLANCE_COLUMNS.map((id) => (
              <col key={id} />
            ))}
          </colgroup>
          <thead>
            <tr className="align-bottom">
              <th scope="col" className="px-4 py-4">
                <span className="sr-only">Topic</span>
              </th>
              {GLANCE_COLUMNS.map((id) => (
                <th key={id} scope="col" className={cn("px-4 py-4", id === "selestial" && "bg-brand-500/5", id === highlight && "bg-muted/50")}>
                  <span className="flex flex-col items-start gap-2">
                    <ProductTile id={id} size="sm" />
                    {id === "selestial" || id === highlight ? (
                      <span className="text-sm font-semibold text-strong">{columnName(id)}</span>
                    ) : (
                      <Link href={comparePath(id)} className={cn(linkClass, "text-sm")}>
                        {columnName(id)}
                      </Link>
                    )}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {AT_A_GLANCE.map((row) => (
              <tr key={row.topic} className="border-t border-border align-top">
                <th scope="row" className="px-4 py-3 text-xs font-medium text-strong">
                  {row.topic}
                </th>
                {GLANCE_COLUMNS.map((id) => (
                  <td key={id} className={cn("px-4 py-3 leading-snug", id === "selestial" ? "bg-brand-500/5 text-strong" : "text-muted-foreground", id === highlight && "bg-muted/50")}>
                    <GlanceValue cell={row.cells[id]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {GLANCE_MOVING} From each maker&apos;s own pages as they read on {CHECKED_ON_WORDS}; the full comparisons link them.
      </p>
    </div>
  );
}

/** /compare: every comparison, each with what the other product is and a link to the full page. */
export function CompareHubView() {
  return (
    <>
      <Hero eyebrow={COMPARE_HUB.title} title={COMPARE_HUB.headline} lead={COMPARE_HUB.lead} visual={<HubLockup />} />
      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-6")}>
          <p className={sectionLabel}>At a glance</p>
          <h2 className={marketingSectionTitle}>Selestial beside Jobber, Housecall Pro and BookingKoala</h2>
          <CompareAtAGlance />
        </div>
      </section>
      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-10")}>
          <div className="grid gap-6">
            <p className={sectionLabel}>Two ways to run the day</p>
            <WaysOfWorking />
            <p className={marketingBody}>{SELESTIAL.agents}</p>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {COMPARE_IDS.map((id) => {
              const c = COMPETITORS[id];
              return (
                <li key={id} className="min-w-0">
                  <Link href={comparePath(id)} className="group flex h-full flex-col gap-3 glass-card rounded-xl p-5 transition-colors hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                    <span className="flex items-center gap-2">
                      <ProductTile id="selestial" size="sm" />
                      <span className="text-[11px] font-semibold text-muted-foreground" aria-hidden>
                        vs
                      </span>
                      <ProductTile id={id} size="sm" />
                    </span>
                    <h3 className={marketingCardTitle}>Selestial vs {c.name}</h3>
                    <p className="text-xs font-medium text-muted-foreground">{c.kind}</p>
                    <p className="text-sm leading-relaxed text-muted-foreground">{c.summary}</p>
                    <span className="mt-auto inline-flex items-center gap-1.5 text-sm font-medium text-[#5126c7]">
                      Read the comparison
                      <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Disclosure />
        </div>
      </section>
    </>
  );
}

function Table({ c }: { c: Competitor }) {
  return (
    <div className="overflow-x-auto glass-card rounded-xl">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">Selestial and {c.name} compared</caption>
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="w-[18%] px-4 py-3 font-medium">
              &nbsp;
            </th>
            <th scope="col" className="w-[41%] px-4 py-3 font-medium text-strong">
              <span className="flex items-center gap-2">
                <ProductTile id={c.id} size="sm" />
                {c.name}
              </span>
            </th>
            <th scope="col" className="w-[41%] px-4 py-3 font-medium text-strong">
              <span className="flex items-center gap-2">
                <ProductTile id="selestial" size="sm" />
                Selestial
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {c.rows.map((row) => (
            <tr key={row.topic} className="border-t border-border align-top">
              <th scope="row" className="px-4 py-3 font-medium text-strong">
                {row.topic}
              </th>
              <td className="px-4 py-3 leading-relaxed text-muted-foreground">{row.them}</td>
              <td className="px-4 py-3 leading-relaxed text-muted-foreground">{row.selestial}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Hiring, coverage and cost, question by question. Two columns side by side on a wide screen, one after the other on a phone. */
function OwnerQuestions({ c, sale }: { c: Competitor; sale?: Sale }) {
  return (
    <div className="grid gap-4">
      {c.work.map((item) => (
        <section key={item.id} aria-labelledby={`q-${item.id}`} className="glass-card rounded-xl p-5 sm:p-6">
          <h3 id={`q-${item.id}`} className={marketingCardTitle}>
            {OWNER_QUESTIONS[item.id]}
          </h3>
          <dl className="mt-4 grid gap-5 md:grid-cols-2 md:gap-8">
            <div>
              <dt className="flex items-center gap-2 text-sm font-semibold text-strong">
                <ProductTile id={c.id} size="sm" />
                {c.name}
              </dt>
              <dd className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                {item.them}
                <span className="mt-2 block text-sm">
                  From:{" "}
                  {item.sources.map((source, index) => (
                    <span key={source.url}>
                      {index ? ", " : ""}
                      <a href={source.url} rel="noopener nofollow" className={linkClass}>
                        {source.label}
                      </a>
                    </span>
                  ))}
                </span>
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-2 text-sm font-semibold text-strong">
                <ProductTile id="selestial" size="sm" />
                {APP_NAME}
              </dt>
              <dd className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{item.id === "cost" ? `${selestialPrice(sale)} Texts and other outside services are charged separately.` : SELESTIAL_WORK[item.id]}</dd>
            </div>
          </dl>
        </section>
      ))}
    </div>
  );
}

/** /compare/<product>: one product beside Selestial, where it may suit you better, and moving over. */
export function CompareDetailView({ c, sale }: { c: Competitor; sale?: Sale }) {
  const move = moving(c.id);
  const faq = compareFaq(c.id, sale);
  // Launch is named in the setup answer only while it is on sale.
  const plans = sale?.map((plan) => plan.name) ?? [];
  return (
    <>
      <Hero
        eyebrow="Compare"
        title={`Selestial vs ${c.name}`}
        lead={`${c.summary} Selestial gives cleaning companies AI agents that carry the daily work forward from their own records, within the permissions the owner sets.`}
        visual={<DetailLockup c={c} />}
      />

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-6")}>
          <p className={sectionLabel}>At a glance</p>
          <h2 className={marketingSectionTitle}>All three, beside Selestial</h2>
          <CompareAtAGlance highlight={c.id} />
        </div>
      </section>

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-6")}>
          <p className={sectionLabel}>Side by side</p>
          <h2 className={marketingSectionTitle}>How they differ</h2>
          {c.ai ? <p className={cn(marketingLead)}>{c.ai}</p> : null}
          <Table c={c} />
        </div>
      </section>

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-6")}>
          <p className={sectionLabel}>Hiring, coverage and cost</p>
          <h2 className={marketingSectionTitle}>What owners ask before they switch</h2>
          <p className={marketingLead}>
            {c.name}&apos;s answers are from its own pages as they read on {CHECKED_ON_WORDS}. Selestial&apos;s are what{" "}
            <Link href={agentPagePath("recruiter")} className={linkClass}>
              Recruiter
            </Link>{" "}
            and{" "}
            <Link href={agentPagePath("dispatch")} className={linkClass}>
              Dispatch
            </Link>{" "}
            do today{plans.length > 1 ? `, on ${listNames(plans)}` : ""}.
          </p>
          <OwnerQuestions c={c} sale={sale} />
        </div>
      </section>

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-8 lg:grid-cols-2")}>
          <div className="min-w-0">
            <p className={cn(sectionLabel, "mb-3")}>Honestly</p>
            <h2 className={marketingSectionTitle}>When {c.name} may suit you better</h2>
            <ul className="mt-6 grid gap-3">
              {c.fitsBetter.map((line) => (
                <li key={line} className="glass-card rounded-xl p-4 text-sm leading-relaxed text-strong">
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <div className="min-w-0">
            <p className={cn(sectionLabel, "mb-3")}>Choosing Selestial</p>
            <h2 className={marketingSectionTitle}>When Selestial fits</h2>
            <ul className="mt-6 grid gap-3">
              {[
                "You run a cleaning company and want the daily work carried forward, not another set of screens to operate.",
                "You want to decide what agents may do on their own and what always comes back to you.",
                SELESTIAL.workspace,
              ].map((line) => (
                <li key={line} className="glass-card rounded-xl p-4 text-sm leading-relaxed text-strong">
                  {line}
                </li>
              ))}
            </ul>
            <h3 className="mt-8 font-heading text-lg tracking-tight text-strong">What Selestial doesn&apos;t do</h3>
            <ul className="mt-3 grid list-disc gap-2 pl-5 text-sm leading-relaxed text-muted-foreground">
              {SELESTIAL_LIMITS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-6")}>
          <p className={sectionLabel}>Moving over</p>
          <h2 className={marketingSectionTitle}>Moving from {c.name} to Selestial</h2>
          <p className={marketingLead}>
            There&apos;s no live connection to {c.name}. You export your records from {c.name} as CSV files and upload them to Selestial&apos;s guided migration, which only reads them: nothing changes in {c.name}. {move.noPasswords}
          </p>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="glass-card rounded-xl p-4">
              <dt className="text-xs font-medium text-muted-foreground">Export steps checked against {c.name}&apos;s help{move.reviewed ? ` (${reviewedWords(move.reviewed)})` : ""}</dt>
              <dd className="mt-1 text-strong">{move.documented.length ? move.documented.join(", ") : "None yet: general CSV steps"}</dd>
            </div>
            <div className="glass-card rounded-xl p-4">
              <dt className="text-xs font-medium text-muted-foreground">Steps not yet confirmed</dt>
              <dd className="mt-1 text-strong">{move.unconfirmed.length ? move.unconfirmed.join(", ") : "None"}</dd>
            </div>
            <div className="glass-card rounded-xl p-4">
              <dt className="text-xs font-medium text-muted-foreground">No export documented</dt>
              <dd className="mt-1 text-strong">{move.noExport.length ? `${move.noExport.join(", ")}: use Selestial's template` : "None"}</dd>
            </div>
          </dl>
          <ul className="grid gap-3 sm:grid-cols-2">
            {move.imports.map((item) => (
              <li key={item.label} className="glass-card rounded-xl p-4">
                <p className="text-sm font-medium text-strong">{item.label}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{item.does}</p>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">
            Selestial&apos;s connections to other tools are listed on{" "}
            <Link href={INTEGRATIONS_PATH} className={linkClass}>
              Integrations
            </Link>
            .
          </p>
        </div>
      </section>

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-6")}>
          <h2 className={marketingSectionTitle}>Questions</h2>
          <dl className="grid gap-4">
            {faq.map((item) => (
              <div key={item.q} className="glass-card rounded-xl p-5">
                <dt className="font-heading text-base text-strong">{item.q}</dt>
                <dd className={cn(marketingBody, "mt-2")}>{item.a}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-2">
            <p className="text-sm font-medium text-strong">Where the {c.name} facts on this page come from</p>
            <ul className="grid gap-1 text-sm">
              {c.sources.map((source) => (
                <li key={source.url}>
                  <a href={source.url} rel="noopener nofollow" className={linkClass}>
                    {source.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <Disclosure />
          <p className="text-sm">
            <Link href={COMPARE_PATH} className={linkClass}>
              All comparisons
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}
