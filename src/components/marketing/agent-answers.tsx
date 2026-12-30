/**
 * The questions an agent's page answers in full (src/lib/marketing/agent-answers.ts): one example told to both of its
 * endings or the work step by step, then the rules, who decides, and where to read more. Drawn on the server as ordinary
 * lists and links, so it reads the same without JavaScript and to anything that reads the page's HTML.
 */
import Link from "next/link";

import { ArrowRight, CheckCircle2, Hand } from "@/components/icons";
import type { Answers, Ending, Step } from "@/lib/marketing/agent-answers";
import { AGENT_PAGES, agentPagePath, type AgentPageId } from "@/lib/marketing/agent-pages";
import { planLine, type Sale } from "@/lib/marketing/catalog";
import { marketingLead, marketingPageGutter, marketingSectionTitle } from "@/lib/marketing/ui";
import { cn } from "@/lib/utils";

const shell = "mx-auto w-full max-w-6xl";
const textLink = "font-semibold text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";

function Steps({ steps, start = 1 }: { steps: Step[]; start?: number }) {
  return (
    <ol start={start} className="grid gap-4">
      {steps.map((step, index) => (
        <li key={step.text} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 text-base leading-relaxed text-strong">
          <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-[#ece6fd] text-sm font-semibold text-[#5126c7] tabular-nums">
            {start + index}
          </span>
          <span>
            {step.when ? <span className="block text-sm font-semibold text-[#5126c7]">{step.when}</span> : null}
            {step.text}
          </span>
        </li>
      ))}
    </ol>
  );
}

function EndingCard({ ending, start }: { ending: Ending; start: number }) {
  const Icon = ending.good ? CheckCircle2 : Hand;
  return (
    <section aria-labelledby={`ending-${ending.id}`} className="glass-card rounded-2xl p-5 sm:p-7">
      <p className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold", ending.good ? "bg-[#e4f8ec] text-[#0b3a2b]" : "bg-[#ffefc4] text-[#3a2300]")}>
        <Icon className="size-4" aria-hidden />
        {ending.label}
      </p>
      <h3 id={`ending-${ending.id}`} className="mt-3 mb-5 font-heading text-2xl tracking-tight text-strong">
        {ending.title}
      </h3>
      <Steps steps={ending.steps} start={start} />
    </section>
  );
}

export function AgentAnswers({ agent, answers, sale }: { agent: AgentPageId; answers: Answers; sale?: Sale }) {
  const other = AGENT_PAGES[answers.together.agent];
  return (
    <section id={answers.id} aria-labelledby={`${answers.id}-title`} className={cn(marketingPageGutter, "scroll-mt-24 border-t border-border py-14 sm:py-20")}>
      <div className={shell}>
        <h2 id={`${answers.id}-title`} className={marketingSectionTitle}>
          {answers.title}
        </h2>
        <p className={cn(marketingLead, "mt-3 sm:text-lg")}>{answers.lead}</p>

        {answers.example ? (
          <div className="mt-8 grid gap-5">
            <div className="glass-card rounded-2xl p-5 sm:p-7">
              <p className="mb-5 text-sm text-muted-foreground">{answers.example.label}</p>
              <Steps steps={answers.example.start} />
            </div>
            <div className="grid items-start gap-5 lg:grid-cols-2">
              {answers.example.endings.map((ending) => (
                <EndingCard key={ending.id} ending={ending} start={answers.example!.start.length + 1} />
              ))}
            </div>
          </div>
        ) : null}

        {answers.path ? (
          <ol className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {answers.path.map((step, index) => (
              <li key={step.title} className="glass-card rounded-2xl p-5 sm:p-6">
                <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-[#ece6fd] text-sm font-semibold text-[#5126c7] tabular-nums">
                  {index + 1}
                </span>
                <h3 className="mt-3 font-heading text-xl tracking-tight text-strong">{step.title}</h3>
                <p className="mt-2 text-base leading-relaxed text-[#4d4862]">{step.body}</p>
              </li>
            ))}
          </ol>
        ) : null}

        <div className="mt-12 grid gap-x-12 gap-y-10 lg:grid-cols-2">
          {answers.facts.map((group) => (
            <div key={group.title}>
              <h3 className="border-b border-border pb-3 font-heading text-xl tracking-tight text-strong">{group.title}</h3>
              <dl className="mt-5 grid gap-5">
                {group.items.map((item) => (
                  <div key={item.term}>
                    <dt className="text-base font-semibold text-strong">{item.term}</dt>
                    <dd className="mt-1 text-base leading-relaxed text-[#4d4862]">{item.detail}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>

        <div className="mt-12 rounded-2xl bg-[#ece6fd] p-6 sm:p-8">
          <h3 className="max-w-3xl font-heading text-2xl tracking-tight text-strong">{answers.together.title}</h3>
          <p className="mt-2 max-w-3xl text-base leading-relaxed text-[#3b3553]">{answers.together.body}</p>
          <p className="mt-4 text-base text-strong">
            {AGENT_PAGES[agent].name}: {planLine(agent, sale)} {other.name}: {planLine(other.id, sale)}{" "}
            <Link href={agentPagePath(other.id)} className={textLink}>
              See how {other.name} works
            </Link>
          </p>
        </div>

        <ul className="mt-8 grid gap-4 md:grid-cols-3">
          {answers.links.map((link) => {
            const words = (
              <>
                <span className="flex items-center justify-between gap-3 text-base font-semibold text-strong">
                  {link.label}
                  <ArrowRight className="size-4 shrink-0 text-[#5126c7] transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
                </span>
                <span className="mt-1 block text-[15px] leading-relaxed text-muted-foreground">{link.note}</span>
              </>
            );
            const card = "group block h-full rounded-2xl border border-border bg-card p-5 hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
            return (
              <li key={link.href}>
                {/* A docs page is on the docs host: a plain link follows the redirect there. */}
                {link.href.startsWith("/using-selestial") ? (
                  <a href={link.href} className={card}>{words}</a>
                ) : (
                  <Link href={link.href} className={card}>{words}</Link>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
