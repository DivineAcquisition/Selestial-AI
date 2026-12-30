import Image from "next/image";
import Link from "next/link";

import { AgentScene } from "@/components/agents/scene";
import { AgentJourney, AgentLoop, EightSignatures } from "@/components/art/marketing";
import { ArrowRight, CheckCircle2, Hand, Sparkles } from "@/components/icons";
import { AgentPreview, BigScreens } from "@/components/marketing/agent-preview";
import { BookCallLine, EarlyAccessLink } from "@/components/marketing/chrome";
import { AgentAnswers } from "@/components/marketing/agent-answers";
import { Disclosure } from "@/components/marketing/disclosure";
import { RelatedCard } from "@/components/resources/related-card";
import { ANSWERS } from "@/lib/marketing/agent-answers";
import { AGENT_PAGE_IDS, AGENT_PAGES, agentHeading, agentPagePath, type AgentPage, type AgentPageId } from "@/lib/marketing/agent-pages";
import { PREVIEW_EXAMPLE, PREVIEWS } from "@/lib/marketing/agent-previews";
import { availabilityOf, DEPARTMENT_VIEWS, includesLine, planLine, type Sale } from "@/lib/marketing/catalog";
import { AGENT_CARDS, BOOK_CALL_PATH, PRIMARY_CTA } from "@/lib/marketing/content";
import { marketingDisplayTitle, marketingHeroTitle, marketingLead, marketingPageGutter, marketingSectionTitle } from "@/lib/marketing/ui";
import { resourcesForAgent } from "@/lib/resources/content";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

const shell = "mx-auto w-full max-w-6xl";

/** Whether a company gets the agent today, from the plans on sale: included, early-user bonus, or not yet. */
export function StatusPill({ id, sale }: { id: AgentPageId; sale?: Sale }) {
  const availability = availabilityOf(id, sale);
  if (availability.kind === "included")
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success/5 px-2.5 py-0.5 text-xs font-medium text-success-foreground">
        <span className="size-1.5 rounded-full bg-success" aria-hidden />
        {availability.label}
      </span>
    );
  if (availability.kind === "early_bonus")
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#6838ef]/35 bg-card px-2.5 py-0.5 text-xs font-medium text-[#5126c7]">
        <Sparkles className="size-3" aria-hidden />
        {availability.label}
      </span>
    );
  return <span className="inline-flex items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">{availability.label}</span>;
}

export function Portrait({ id, size }: { id: AgentPageId; size: number }) {
  return <Image src={`/agents/${id}.webp`} alt="" width={size * 2} height={size * 2} style={{ width: size, height: size }} className="shrink-0 rounded-full object-cover ring-1 ring-border" />;
}

const previewTitle = "mx-auto max-w-[20ch] text-center font-heading text-[2.1rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance text-strong sm:text-[3.4rem]";

/** A working agent: its work to try, then a real screen for each thing it handles, with the full words one press away. */
function Previews({ agent }: { agent: AgentPage }) {
  const preview = PREVIEWS[agent.id];
  return (
    <div className="home-page">
      <section id="watch" className={cn(marketingPageGutter, "scroll-mt-24 pb-16 sm:pb-24")}>
        <div className={shell}>
          <h2 className={previewTitle}>{preview.title}</h2>
          <p className="mx-auto mt-3 mb-7 text-center text-[17px] text-[#4d4862] sm:mb-10 sm:text-xl">{preview.sub}</p>
          <AgentPreview agent={agent.id} name={agent.name} />
          <p className="mx-auto mt-4 max-w-3xl text-center text-[15px] text-[#4d4862]">
            {PREVIEW_EXAMPLE} {"note" in preview ? preview.note : null}
          </p>
        </div>
      </section>
      <section className={cn(marketingPageGutter, "pb-16 sm:pb-24")}>
        <div className={shell}>
          <h2 className={cn(previewTitle, "mb-7 sm:mb-10")}>Everything {agent.name} takes on.</h2>
          <BigScreens agent={agent.id} />
          <Disclosure summary="What each one covers, in full" className="mt-8">
            <dl className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
              {agent.capabilities.map((capability) => (
                <div key={capability.title}>
                  <dt className="text-base font-semibold text-strong">{capability.title}</dt>
                  <dd className="mt-1 text-base leading-relaxed text-[#4d4862]">{capability.detail}</dd>
                </div>
              ))}
            </dl>
          </Disclosure>
        </div>
      </section>
    </div>
  );
}

/** An agent that isn't released: what it will do, in plain cards. */
function Planned({ agent }: { agent: AgentPage }) {
  return (
    <section id="watch" className={cn(marketingPageGutter, "scroll-mt-24 pb-16 sm:pb-24")}>
      <div className={shell}>
        <h2 className={marketingSectionTitle}>What {agent.name} will do</h2>
        <div className="mt-8">
          <AgentScene agent={agent} footer="It will work within the limits you set, like every Selestial agent." />
        </div>
        <ul className="mt-6 grid gap-4 sm:grid-cols-2">
          {agent.capabilities.map((capability) => (
            <li key={capability.title} className="glass-card rounded-2xl p-5">
              <p className="font-heading text-base tracking-tight text-strong">{capability.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{capability.detail}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * One agent's public page: what it does, the questions it answers in full, watching it work, what it handles, what stays
 * with you, and who it works with. `sale` is the plans on sale now (src/lib/pricing/load.ts loadSale).
 */
export function AgentPageView({ agent, sale }: { agent: AgentPage; sale?: Sale }) {
  const live = agent.status === "live";
  const answers = ANSWERS[agent.id];
  const free = resourcesForAgent(agent.id);
  return (
    <>
      {/* A page with a heading of its own is tighter on a phone: the first button stays above the cookie choice. */}
      <section className={cn(marketingPageGutter, "relative overflow-hidden pb-14 sm:pt-16 sm:pb-20", agent.heading ? "pt-6" : "pt-10")}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[560px] bg-[radial-gradient(55%_60%_at_100%_0%,rgba(156,125,255,0.28),transparent_70%),radial-gradient(35%_40%_at_0%_100%,rgba(201,184,255,0.2),transparent_75%)]" />
        <div className={cn(shell, "grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_38%] lg:gap-0")}>
          <div className="min-w-0 lg:pr-12 lg:pb-10">
            <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
              <Link href="/agents" className="hover:text-strong">
                Agents
              </Link>
              <span aria-hidden> / </span>
              <span className="text-strong">{agent.name}</span>
            </nav>
            <div className={cn("flex flex-wrap items-center gap-2 sm:mt-5", agent.heading ? "mt-3" : "mt-5")}>
              <StatusPill id={agent.id} sale={sale} />
              <span className="text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">{agent.heading ? agent.name : agent.department}</span>
            </div>
            {agent.heading ? (
              <h1 className={cn(marketingHeroTitle, "mt-3 text-balance max-sm:text-[2rem] sm:mt-4")}>{agentHeading(agent)}</h1>
            ) : (
              <>
                <h1 className={cn(marketingDisplayTitle, "mt-4")}>{agentHeading(agent)}</h1>
                <p className="mt-3 font-heading text-xl tracking-tight text-strong sm:text-2xl">{agent.headline}</p>
              </>
            )}
            <p className={cn(marketingLead, "mt-4")}>{agent.intro ?? agent.pitch}</p>
            <div className={cn("flex flex-col gap-3 sm:mt-8 sm:flex-row sm:items-start", agent.heading ? "mt-6" : "mt-8")}>
              <div className="flex flex-col gap-1.5">
                <EarlyAccessLink position={`agent-${agent.id}`} href={live ? undefined : BOOK_CALL_PATH}>{live ? PRIMARY_CTA.label : `Ask about ${agent.name}`}</EarlyAccessLink>
                <p className="text-center text-xs text-muted-foreground sm:text-left">{live ? PRIMARY_CTA.note : "Book a call with our team."}</p>
              </div>
              <a href="#watch" className="inline-flex h-12 items-center justify-center gap-2 glass-button rounded-lg px-5 text-[15px] font-medium text-strong">
                Watch it work
                <ArrowRight className="size-4" aria-hidden />
              </a>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">{planLine(agent.id, sale)}</p>
          </div>
          <div className="relative lg:self-end">
            <AgentLoop agent={agent.id} />
          </div>
        </div>
        {/* Its line comes in from the left, through one piece of its work, and up round its portrait. */}
        <div className={cn(shell, "mt-8 lg:mt-0")}>
          <AgentJourney agent={agent} />
          <p className="mt-6 text-xs text-muted-foreground lg:pl-5">An example, with made-up details. {AGENT_CARDS.levels}</p>
        </div>
      </section>

      {answers ? <AgentAnswers agent={agent.id} answers={answers} sale={sale} /> : null}
      {live ? <Previews agent={agent} /> : <Planned agent={agent} />}

      <section className={cn(marketingPageGutter, "border-t border-border py-16 sm:py-24")}>
        <div className={cn(shell, "grid gap-6 lg:grid-cols-2")}>
          <div className="glass-card rounded-2xl p-6 sm:p-8">
            <p className="flex items-center gap-2 text-sm font-semibold text-strong">
              <Hand className="size-4 text-[#5126c7]" aria-hidden />
              {live ? "Always brought back to you" : "Will always bring back to you"}
            </p>
            <ul className="mt-4 grid gap-3">
              {agent.bringsToYou.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-[15px] text-strong">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#5126c7]" aria-hidden />
                  {item}
                </li>
              ))}
            </ul>
            <p className="mt-5 text-sm text-muted-foreground">You decide how much it does on its own. Every action is recorded, and you can step in at any point.</p>
          </div>
          <div className="glass-card rounded-2xl p-6 sm:p-8">
            <p className="text-sm font-semibold text-strong">Works with</p>
            <ul className="mt-4 grid gap-3">
              {agent.handoffs.map((handoff) => {
                const other = AGENT_PAGES[handoff.agent];
                return (
                  <li key={handoff.agent}>
                    <Link href={agentPagePath(other.id)} className="group flex items-center gap-3 rounded-xl border border-border bg-background px-4 py-3 hover:border-brand-500/40">
                      <Portrait id={other.id} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-strong">{other.name}</span>
                        <span className="block text-sm text-muted-foreground">{handoff.what}</span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-[#5126c7] transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </section>

      <section className={cn(marketingPageGutter, "border-t border-border py-16 sm:py-24")}>
        <div className={shell}>
          {free.length > 0 ? (
            <div className="mb-14">
              <p className={cn(sectionLabel, "mb-3")}>Free to use</p>
              <div className={cn("grid gap-4", free.length > 1 ? "sm:grid-cols-2 lg:grid-cols-3" : "max-w-2xl")}>
                {free.map((resource) => (
                  <RelatedCard key={resource.id} resource={resource} />
                ))}
              </div>
            </div>
          ) : null}
          <p className={cn(sectionLabel, "mb-3")}>The rest of the team</p>
          <AgentStrip except={agent.id} sale={sale} />
          <div className="mt-14 grid justify-items-center gap-4 glass-card rounded-2xl px-6 py-12 text-center">
            <h2 className={cn(marketingSectionTitle, "max-w-2xl")}>Find out what your cleaning business can delegate.</h2>
            <p className={cn(marketingLead, "mx-auto")}>Try {agent.name} and the rest of the team your plan includes with your own jobs and customers.</p>
            <EarlyAccessLink position={`agent-${agent.id}-footer`}>{PRIMARY_CTA.label}</EarlyAccessLink>
            <p className="text-xs text-muted-foreground">{PRIMARY_CTA.note}</p>
            <BookCallLine position={`agent-${agent.id}-call`} />
          </div>
        </div>
      </section>
    </>
  );
}

/** Every agent as a small card, linking to its page. */
export function AgentStrip({ except, sale }: { except?: AgentPageId; sale?: Sale }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {AGENT_PAGE_IDS.filter((id) => id !== except).map((id) => {
        const agent = AGENT_PAGES[id];
        return (
          <li key={id}>
            <Link href={agentPagePath(id)} className="group flex h-full items-center gap-3 glass-card rounded-xl px-4 py-3 hover:border-brand-500/40">
              <Portrait id={id} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-strong">{agent.name}</span>
                <span className="block text-xs text-muted-foreground">{availabilityOf(id, sale).label}</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-[#5126c7] transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** /agents: every agent by department, each with whether a company gets it today. */
export function AgentsIndex({ sale }: { sale?: Sale }) {
  return (
    <section className={cn(marketingPageGutter, "pt-10 pb-20 sm:pt-16 sm:pb-28")}>
      <div className={shell}>
        <div className="mx-auto max-w-4xl text-center">
          <p className={cn(sectionLabel, "mb-3")}>The agents</p>
          <h1 className={marketingHeroTitle}>Agents organized the way your business already is.</h1>
          <p className={cn(marketingLead, "mx-auto mt-4")}>Each agent owns one part of the business, works within the permissions you set, and hands work to the agent that owns the next step. Open any of them to watch it work.</p>
          <p className="mt-3 text-sm text-muted-foreground">{includesLine(sale)}</p>
        </div>
        <EightSignatures className="mt-12 mb-20" />
        {DEPARTMENT_VIEWS.map((department) => (
          <div key={department.id} className="mt-14">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
              <h2 className="font-heading text-2xl tracking-tight text-strong">{department.name}</h2>
              <p className="text-sm text-muted-foreground">{department.purpose}</p>
            </div>
            <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {department.agents.map(({ id }) => {
                const agent = AGENT_PAGES[id];
                return (
                  <li key={id}>
                    <Link href={agentPagePath(id)} className="group flex h-full flex-col glass-card rounded-2xl p-5 transition-colors hover:border-[#6838ef]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Portrait id={id} size={56} />
                        <StatusPill id={id} sale={sale} />
                      </div>
                      <p className="mt-4 font-heading text-xl tracking-tight text-strong">{agent.name}</p>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{agent.headline}</p>
                      <p className="mt-3 text-xs text-muted-foreground">{planLine(id, sale)}</p>
                      <span className="mt-auto inline-flex items-center gap-1.5 pt-5 text-sm font-medium text-[#5126c7]">
                        {agent.status === "live" ? "Watch it work" : "See what\u2019s coming"}
                        <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
