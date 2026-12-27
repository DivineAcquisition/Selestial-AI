import Image from "next/image";
import Link from "next/link";

import { ArrowRight, Check, Hand } from "@/components/icons";
import { BookCallLine, EarlyAccessLink } from "@/components/marketing/chrome";
import { AGENT_PAGES, agentPagePath } from "@/lib/marketing/agent-pages";
import { PRIMARY_CTA } from "@/lib/marketing/content";
import { SERVICE_PAGE_IDS, SERVICE_PAGES, servicePagePath, servicePageSignup, type ServicePage } from "@/lib/marketing/service-pages";
import { marketingHeroTitle, marketingLead, marketingPageGutter, marketingSectionTitle } from "@/lib/marketing/ui";
import { resourcePath } from "@/lib/resources/content";
import { cn } from "@/lib/utils";

const shell = "mx-auto w-full max-w-6xl";
const link = "font-semibold text-[#5126c7] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";

/** The hero's picture: one job in two columns, as the crew or customer would meet it. */
function Example({ page }: { page: ServicePage }) {
  const { example } = page;
  return (
    <figure className="min-w-0 rounded-3xl bg-[#eee7ff] p-4 text-[#23104f] sm:p-6">
      <p className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">{example.title}</p>
      <p className="mt-1 text-[15px] leading-snug text-[#38206e]">{example.note}</p>
      <div className="mt-4 grid gap-3 min-[440px]:grid-cols-2">
        {example.columns.map((column) => (
          <div key={column.title} className="rounded-2xl bg-white p-4">
            <p className="text-sm font-semibold">{column.title}</p>
            <ul className="mt-2 grid gap-2">
              {column.rows.map((row) => (
                <li key={row} className="flex items-start gap-2 text-[15px] leading-snug">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#1c7a55]" aria-hidden />
                  {row}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <figcaption className="mt-4 text-sm leading-snug text-[#38206e]">{example.foot} An example, with made-up details.</figcaption>
    </figure>
  );
}

/** One kind of cleaning: what a job looks like, the steps Selestial takes, what stays with the owner, and the plan. */
export function ServicePageView({ page }: { page: ServicePage }) {
  const signup = servicePageSignup(page.id);
  return (
    <>
      <section className={cn(marketingPageGutter, "pt-10 pb-14 sm:pt-16 sm:pb-20")}>
        <div className={cn(shell, "grid items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]")}>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#5126c7]">{page.eyebrow}</p>
            <h1 className={cn(marketingHeroTitle, "mt-3 text-balance")}>{page.headline}</h1>
            <p className={cn(marketingLead, "mt-5 sm:text-lg")}>{page.lead}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-start">
              <div className="flex flex-col gap-1.5">
                <EarlyAccessLink position={`${page.id}-hero`} href={signup}>
                  {PRIMARY_CTA.label}
                </EarlyAccessLink>
                <p className="text-center text-xs text-muted-foreground sm:text-left">{PRIMARY_CTA.note}</p>
              </div>
              <Link href={resourcePath(page.secondary.resource)} className="inline-flex h-12 items-center justify-center gap-2 glass-button rounded-lg px-5 text-[15px] font-medium text-strong">
                {page.secondary.label}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </div>
          <Example page={page} />
        </div>
      </section>

      <section aria-labelledby="steps" className={cn(marketingPageGutter, "pb-14 sm:pb-20")}>
        <div className={shell}>
          <h2 id="steps" className={marketingSectionTitle}>
            How it goes
          </h2>
          <ol className="mt-8 grid gap-4 sm:grid-cols-2">
            {page.steps.map((step, i) => (
              <li key={step.title} className="glass-card flex gap-4 rounded-2xl p-5">
                <Image src={`/agents/${step.agent}.webp`} alt="" width={96} height={96} className="size-12 shrink-0 rounded-full object-cover ring-1 ring-border" />
                <div className="min-w-0">
                  <h3 className="font-heading text-lg tracking-tight text-strong">
                    <span className="sr-only">Step {i + 1}: </span>
                    {step.title}
                  </h3>
                  <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">{step.body}</p>
                  <Link href={agentPagePath(step.agent)} className={cn(link, "mt-2 inline-block text-sm")}>
                    Meet {AGENT_PAGES[step.agent].name}
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={cn(marketingPageGutter, "pb-16 sm:pb-24")}>
        <div className={cn(shell, "grid gap-5 lg:grid-cols-2")}>
          <div className="rounded-3xl bg-[#e4f8ec] p-6 text-[#0b3a2b] sm:p-9">
            <h2 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">You still decide</h2>
            <ul className="mt-5 grid gap-3">
              {page.yours.map((row) => (
                <li key={row} className="flex gap-3 text-base leading-snug sm:text-lg">
                  <Hand className="mt-0.5 size-5 shrink-0 text-[#1c7a55]" aria-hidden />
                  {row}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-3xl bg-[#f0edf6] p-6 text-[#2b2540] sm:p-9">
            <h2 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Before you start</h2>
            <p className="mt-5 text-base leading-snug sm:text-lg">{page.plan}</p>
            <p className="mt-3 text-base leading-snug sm:text-lg">{page.notYet}</p>
            <p className="mt-5 text-[15px]">
              Clean something else too? One account does all of it:{" "}
              {SERVICE_PAGE_IDS.filter((id) => id !== page.id).map((id, i) => (
                <span key={id}>
                  {i ? " and " : ""}
                  <Link href={servicePagePath(id)} className={link}>
                    {SERVICE_PAGES[id].name.toLowerCase()}
                  </Link>
                </span>
              ))}
              .
            </p>
            <div className="mt-6 grid gap-2">
              <EarlyAccessLink position={`${page.id}-end`} href={signup} className="w-full sm:w-fit">
                {PRIMARY_CTA.label}
              </EarlyAccessLink>
              <BookCallLine position={`${page.id}-end`} />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
