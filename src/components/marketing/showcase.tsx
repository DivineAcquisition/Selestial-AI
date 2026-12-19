/**
 * The homepage's product illustrations, drawn the way the ads draw the app: a white card with an Example badge,
 * rows separated by fine dividers, and an agent's small portrait beside its role where an agent acted. Each one is
 * used once, where it answers the owner's question: Sales and Dispatch inside the walkthrough (fed the demo's step
 * cursor), the weekly summary after the work, and setup beside onboarding. Every record is fictional.
 *
 * They draw what they are given and call nothing (scenario-demo.test.tsx checks this file with the demo's).
 * Colour never carries meaning alone: every status is a word in a chip.
 */
import Image from "next/image";
import type { ReactNode } from "react";

import { agentPortrait } from "@/components/app/agent";
import { CalendarIcon, CheckCircle2, Hand, Mail, Phone, TableIcon, TriangleAlert, Users } from "@/components/icons";
import { agentName } from "@/lib/marketing/agents";
import type { AgentId } from "@/lib/marketing/catalog";
import { EXAMPLE_LABEL, SETUP, WEEKLY } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

export type Tone = "done" | "needs" | "offered" | "waiting";
const TONE: Record<Tone, string> = {
  done: "border-emerald-200 bg-emerald-50 text-emerald-800",
  needs: "border-amber-300 bg-amber-50 text-amber-900",
  offered: "border-[#7B57FA]/30 bg-[#F3EFFF] text-[#4B2BC9]",
  waiting: "border-[#E4E0EE] bg-[#F7F6FA] text-[#4d4862]",
};

export function Chip({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap", TONE[tone], className)}>{children}</span>;
}

/** One card from the app: an optional icon, a title, the Example badge, then its body. */
export function ExampleCard({ icon: Icon, title, aside, children, className, label = EXAMPLE_LABEL }: { icon?: React.ComponentType<{ className?: string }>; title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; label?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl bg-white text-left shadow-[0_24px_50px_-34px_rgba(36,22,104,0.5)] ring-1 ring-[#100D1C]/[0.07]", className)}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-[#EEEAF7] px-4 py-3">
        {Icon ? <Icon className="size-4 shrink-0 text-[#5E5872]" aria-hidden /> : null}
        <p className="min-w-[12rem] flex-1 text-[15px] font-semibold text-[#100D1C]">{title}</p>
        {aside}
        <span className="rounded-md border border-[#E4E0EE] px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.1em] text-[#6b6580] uppercase">{label}</span>
      </div>
      {children}
    </div>
  );
}

/** A record row. Rows inside a card are separated by a hairline, not boxed. */
export function Row({ lead, title, detail, chip, className }: { lead?: ReactNode; title: ReactNode; detail?: ReactNode; chip?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3 px-4 py-3", className)}>
      {lead}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[#100D1C]">{title}</p>
        {detail ? <p className="text-[13px] leading-snug text-[#5E5872]">{detail}</p> : null}
      </div>
      {chip}
    </div>
  );
}

export function IconTile({ icon: Icon, tone = "violet" }: { icon: React.ComponentType<{ className?: string }>; tone?: "violet" | "amber" }) {
  return (
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", tone === "amber" ? "bg-amber-50 text-amber-700" : "bg-[#F3EFFF] text-[#5B2FE0]")} aria-hidden>
      <Icon className="size-4" />
    </span>
  );
}

/** An agent's small portrait with its role beside it: who took this action. */
export function Face({ agent, size = "md" }: { agent: AgentId; size?: "sm" | "md" }) {
  return <Image src={agentPortrait(agent)} alt="" width={72} height={72} className={cn("shrink-0 rounded-full object-cover ring-1 ring-[#100D1C]/10", size === "sm" ? "size-7" : "size-9")} />;
}

export function Who({ agent }: { agent: AgentId }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4d4862]">
      <Face agent={agent} size="sm" />
      {agentName(agent)}
    </span>
  );
}

/** A person (customer or cleaner) in an example: an initial, never a photo. */
export function Person({ name }: { name: string }) {
  return (
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[#F1EFF6] text-sm font-semibold text-[#100D1C]">
      {name.charAt(0)}
    </span>
  );
}

/* ---------- Dispatch, in the walkthrough: eligibility, offer order, acceptance, and the alert if nobody accepts ---------- */

type Candidate = { name: string; detail: string; state: string };

/**
 * The Oak Street call-out as Dispatch's board. `cursor` is the demo's finished-step count for the "cancellation"
 * scenario: 0 released Jo, 1 ranked the cleaners, 2 texted Priya, 3 waiting, 4 Priya accepted.
 */
export function DispatchBoard({ visit, address, candidates, cursor }: { visit: string; address: string; candidates: readonly Candidate[]; cursor: number }) {
  const ranked = cursor >= 2;
  const offered = cursor >= 3;
  const covered = cursor >= 5;
  return (
    <ExampleCard icon={CalendarIcon} title={`${address} · ${visit.split(" · ")[1] ?? visit}`} aside={<Chip tone={covered ? "done" : offered ? "offered" : "needs"}>{covered ? "Covered" : offered ? "Offer sent" : "Uncovered"}</Chip>}>
      <div className="divide-y divide-[#EEEAF7]">
        <Row lead={<Person name="Jo" />} title="Jo called out" detail={`${visit.split(" · ")[0]} · released from the visit`} chip={<Chip tone="waiting">Released</Chip>} />
        <div className="px-4 pt-3 pb-1">
          <p className="flex items-center gap-2 text-xs font-semibold text-[#4d4862]">
            <Users className="size-3.5" aria-hidden />
            Offer order · who can take it
          </p>
        </div>
        {candidates.map((candidate, index) => {
          const first = index === 0;
          const out = candidate.state === "Ruled out";
          const state = first && covered ? "Accepted" : first && offered ? "Offered" : !ranked ? "Checking" : candidate.state;
          const tone: Tone = state === "Accepted" ? "done" : state === "Offered" ? "offered" : "waiting";
          return (
            <Row
              key={candidate.name}
              className={cn(first && covered && "bg-emerald-50/50")}
              lead={<span className={cn("grid size-9 shrink-0 place-items-center rounded-lg text-sm font-semibold", out ? "bg-[#F7F6FA] text-[#6b6580]" : "bg-[#F1EFF6] text-[#100D1C]")}>{out ? "–" : index + 1}</span>}
              title={candidate.name}
              detail={candidate.detail}
              chip={<Chip tone={tone}>{state}</Chip>}
            />
          );
        })}
        <Row
          lead={<IconTile icon={covered ? CheckCircle2 : Phone} />}
          title={covered ? "Priya accepted by text" : "Priya answers from her text link"}
          detail={covered ? "The customer keeps Thursday at 9 AM." : "One tap to accept or decline."}
        />
        <Row lead={<IconTile icon={TriangleAlert} tone="amber" />} title="If nobody accepts in time" detail="Dispatch alerts you with who was asked and what they said." chip={<Chip tone="needs">Comes to you</Chip>} />
      </div>
    </ExampleCard>
  );
}

/* ---------- Sales, in the walkthrough: the customer's question, the price, the customer's pick, then booked ---------- */

/**
 * The Friday quote as a text thread. `cursor` is the demo's finished-step count for the "inquiry" scenario:
 * 2 matched the price, 3 replied with times, 4 Erin picked 9 AM, 5 booked.
 */
export function SalesThread({ ask, from, cursor }: { ask: string; from: string; cursor: number }) {
  const replied = cursor >= 3;
  const picked = cursor >= 4;
  const booked = cursor >= 5;
  return (
    <ExampleCard
      title={
        <span className="flex items-center gap-2">
          <Face agent="sales" size="sm" />
          Sales · {from}
        </span>
      }
    >
      <div className="grid gap-2.5 p-4">
        <p className="max-w-[88%] rounded-2xl rounded-tl-md bg-[#F1EFF6] px-4 py-2.5 text-sm leading-relaxed text-[#100D1C]">{ask}</p>
        <p className={cn("ml-auto max-w-[88%] rounded-2xl rounded-tr-md bg-[#5B2FE0] px-4 py-2.5 text-sm leading-relaxed text-white transition-opacity duration-300 motion-reduce:transition-none", !replied && "opacity-0")} aria-hidden={!replied}>
          A standard clean would be $185. We have Friday at 9 AM or 1 PM. Would either work for you?
        </p>
        <p className={cn("max-w-[88%] rounded-2xl rounded-tl-md bg-[#F1EFF6] px-4 py-2.5 text-sm leading-relaxed text-[#100D1C] transition-opacity duration-300 motion-reduce:transition-none", !picked && "opacity-0")} aria-hidden={!picked}>
          9 AM works!
        </p>
        <div className="flex min-h-7 flex-wrap items-center gap-2 pt-1">
          {booked ? <Chip tone="done">Booked · Friday, 9 AM</Chip> : replied ? <Chip tone="offered">Quote sent · waiting on Erin</Chip> : <Chip tone="waiting">Pricing from your rates</Chip>}
          {booked ? <span className="text-xs text-[#5E5872]">Handed to Dispatch to staff</span> : null}
        </div>
      </div>
    </ExampleCard>
  );
}

/* ---------- Results: the weekly summary, built from the events above ---------- */

const GROUP_ICON = { needs: Hand, done: CheckCircle2, waiting: Mail } as const;

export function WeeklySummary() {
  return (
    <ExampleCard icon={Mail} title={WEEKLY.title} label={WEEKLY.label}>
      {WEEKLY.groups.map((group) => {
        const Icon = GROUP_ICON[group.id as keyof typeof GROUP_ICON];
        return (
          <section key={group.id} aria-label={group.title} className="border-b border-[#EEEAF7] last:border-b-0">
            <h3 className={cn("flex items-center gap-2 px-4 pt-3.5 pb-1 text-xs font-semibold tracking-[0.08em] uppercase", group.tone === "needs" ? "text-amber-800" : "text-[#4d4862]")}>
              <Icon className="size-3.5" aria-hidden />
              {group.title}
            </h3>
            <ul className="divide-y divide-[#EEEAF7]">
              {group.rows.map((row) => (
                <li key={row.kind + row.text} className={cn(group.tone === "needs" && "bg-amber-50/60")}>
                  <Row
                    lead={<Face agent={row.agent as AgentId} />}
                    title={
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        {row.kind}
                        <span className="text-xs font-medium text-[#6b6580]">{agentName(row.agent as AgentId)}</span>
                      </span>
                    }
                    detail={"href" in row ? <a href={row.href} className="rounded underline decoration-[#6838ef]/50 underline-offset-2 hover:text-[#100D1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">{row.text}</a> : row.text}
                    chip={<Chip tone={group.tone as Tone}>{row.chip}</Chip>}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </ExampleCard>
  );
}

/* ---------- Setup: the first task, beside onboarding ---------- */

export function SetupCard() {
  return (
    <ExampleCard icon={TableIcon} title={SETUP.preview.title}>
      <ol className="divide-y divide-[#EEEAF7]">
        {SETUP.first.map((step, index) => (
          <li key={step.stage}>
            <Row
              lead={<span className="grid size-9 shrink-0 place-items-center rounded-full border border-[#6838ef]/30 text-sm font-semibold text-[#5126c7] tabular-nums">{index + 1}</span>}
              title={step.title}
              detail={step.body}
            />
          </li>
        ))}
      </ol>
      <div className="border-t border-[#EEEAF7] bg-[#FBFAFE] px-4 py-3">
        <p className="text-xs font-semibold text-[#4d4862]">What Sales would quote from</p>
        <ul className="mt-2 grid gap-1.5">
          {SETUP.preview.rows.map((row) => (
            <li key={row.label} className="flex items-center justify-between gap-3 text-[13px]">
              <span className="min-w-0">
                <span className="font-medium text-[#100D1C]">{row.label}</span> <span className="text-[#5E5872]">· {row.value}</span>
              </span>
              <Chip tone={row.state === "Confirmed" ? "done" : "offered"}>{row.state}</Chip>
            </li>
          ))}
        </ul>
      </div>
    </ExampleCard>
  );
}
