import Link from "next/link";

import { ArrowRight } from "@/components/icons";
import { EarlyAccessLink } from "@/components/marketing/chrome";
import { ShinyLabel } from "@/components/marketing/saas-frame";
import { PRIMARY_CTA } from "@/lib/marketing/content";
import { COMPARE_DISCLOSURE, COMPARE_HUB, COMPARE_IDS, COMPARE_PATH, COMPETITORS, SELESTIAL, compareFaq, comparePath, moving, type Competitor } from "@/lib/marketing/compare";
import { INTEGRATIONS_PATH } from "@/lib/marketing/integrations-page";
import { marketingBody, marketingCardTitle, marketingLead, marketingPageGutter, marketingSectionTitle, marketingShell } from "@/lib/marketing/ui";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

const linkClass = "font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";

const reviewedWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

function Disclosure() {
  return <p className="text-xs leading-relaxed text-muted-foreground">{COMPARE_DISCLOSURE}</p>;
}

function Hero({ eyebrow, title, lead }: { eyebrow: string; title: string; lead: string }) {
  return (
    <section className={cn(marketingPageGutter, "relative overflow-hidden pt-10 pb-12 sm:pt-16 sm:pb-16")}>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[480px] bg-[radial-gradient(60%_60%_at_70%_0%,color-mix(in_oklab,var(--color-brand-500)_14%,transparent),transparent)]" />
      <div className={marketingShell}>
        <ShinyLabel>{eyebrow}</ShinyLabel>
        <h1 className="max-w-4xl font-heading text-[2.4rem] leading-[1.06] tracking-tight text-strong sm:text-5xl md:text-[3.25rem] md:leading-[1.05]">{title}</h1>
        <p className={cn(marketingLead, "mt-5")}>{lead}</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <EarlyAccessLink position="compare-hero">{PRIMARY_CTA.label}</EarlyAccessLink>
        </div>
      </div>
    </section>
  );
}

/** /compare: every comparison, each with what the other product is and a link to the full page. */
export function CompareHubView() {
  return (
    <>
      <Hero eyebrow={COMPARE_HUB.title} title={COMPARE_HUB.headline} lead={COMPARE_HUB.lead} />
      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-10")}>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-5">
              <h2 className={marketingCardTitle}>Selestial</h2>
              <p className="mt-1 text-sm font-medium text-strong">{SELESTIAL.kind}</p>
              <p className={cn(marketingBody, "mt-3")}>{SELESTIAL.work}</p>
              <p className={cn(marketingBody, "mt-2")}>{SELESTIAL.agents}</p>
            </div>
            <div className="rounded-xl border border-dashed border-border bg-card/60 p-5">
              <h2 className={marketingCardTitle}>The software you may use today</h2>
              <p className={cn(marketingBody, "mt-3")}>
                Field service, booking and scheduling software keeps your records and gives your team the screens to do the work: quotes, bookings, schedules, invoices. Some now add AI that answers calls or suggests next steps. Selestial&apos;s agents do the work itself, from your records, and bring you the decisions you&apos;ve kept for yourself.
              </p>
            </div>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {COMPARE_IDS.map((id) => {
              const c = COMPETITORS[id];
              return (
                <li key={id} className="min-w-0">
                  <Link href={comparePath(id)} className="group flex h-full flex-col gap-3 rounded-xl border border-border bg-card p-5 transition-colors hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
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
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">Selestial and {c.name} compared</caption>
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="w-[18%] px-4 py-3 font-medium">
              &nbsp;
            </th>
            <th scope="col" className="w-[41%] px-4 py-3 font-medium text-strong">
              {c.name}
            </th>
            <th scope="col" className="w-[41%] px-4 py-3 font-medium text-strong">
              Selestial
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
          <tr className="border-t border-border align-top">
            <th scope="row" className="px-4 py-3 font-medium text-strong">
              Price
            </th>
            <td className="px-4 py-3 leading-relaxed text-muted-foreground">See {c.name}&apos;s own pricing page; plans and add-ons change.</td>
            <td className="px-4 py-3 leading-relaxed text-muted-foreground">{SELESTIAL.price}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** /compare/<product>: one product beside Selestial, where it may suit you better, and moving over. */
export function CompareDetailView({ c }: { c: Competitor }) {
  const move = moving(c.id);
  const faq = compareFaq(c.id);
  return (
    <>
      <Hero eyebrow="Compare" title={`Selestial vs ${c.name}`} lead={`${c.summary} Selestial gives cleaning companies AI agents that carry the daily work forward from their own records, within the permissions the owner sets.`} />

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-6")}>
          <p className={sectionLabel}>Side by side</p>
          <h2 className={marketingSectionTitle}>How they differ</h2>
          {c.ai ? <p className={cn(marketingLead)}>{c.ai}</p> : null}
          <Table c={c} />
        </div>
      </section>

      <section className={cn(marketingPageGutter, "border-t border-border py-14 sm:py-20")}>
        <div className={cn(marketingShell, "grid gap-8 lg:grid-cols-2")}>
          <div className="min-w-0">
            <p className={cn(sectionLabel, "mb-3")}>Honestly</p>
            <h2 className={marketingSectionTitle}>When {c.name} may suit you better</h2>
            <ul className="mt-6 grid gap-3">
              {c.fitsBetter.map((line) => (
                <li key={line} className="rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-strong">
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
                <li key={line} className="rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-strong">
                  {line}
                </li>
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
            <div className="rounded-xl border border-border bg-card p-4">
              <dt className="text-xs font-medium text-muted-foreground">Export steps checked against {c.name}&apos;s help{move.reviewed ? ` (${reviewedWords(move.reviewed)})` : ""}</dt>
              <dd className="mt-1 text-strong">{move.documented.length ? move.documented.join(", ") : "None yet: general CSV steps"}</dd>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <dt className="text-xs font-medium text-muted-foreground">Steps not yet confirmed</dt>
              <dd className="mt-1 text-strong">{move.unconfirmed.length ? move.unconfirmed.join(", ") : "None"}</dd>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <dt className="text-xs font-medium text-muted-foreground">No export documented</dt>
              <dd className="mt-1 text-strong">{move.noExport.length ? `${move.noExport.join(", ")}: use Selestial's template` : "None"}</dd>
            </div>
          </dl>
          <ul className="grid gap-3 sm:grid-cols-2">
            {move.imports.map((item) => (
              <li key={item.label} className="rounded-xl border border-border bg-card p-4">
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
              <div key={item.q} className="rounded-xl border border-border bg-card p-5">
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
