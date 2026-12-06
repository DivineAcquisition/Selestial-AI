/**
 * Agent explanations drawn from the code itself (convex/lib/docs/agents.ts): what an agent needs, what it does on its
 * own when a company starts, what waits for a person, and what it can't do at all. These are not examples: they read
 * the same permission catalog Agent permissions and the agents' own checks read.
 */
import Image from "next/image";

import { agentFacts, groupedActions, LEVEL_MEANING, LEVEL_NAMES, NEED_WORDS } from "../../../convex/lib/docs/agents";
import { LEVELS } from "../../../convex/lib/permissionCatalog";
import type { Agent } from "../../../convex/lib/statuses";

function Column({ title, tone, items, empty }: { title: string; tone: "you" | "agent" | "wait" | "done"; items: string[]; empty?: string }) {
  const styles = { you: "border-border bg-background", agent: "border-brand-500/30 bg-brand-950/50", wait: "border-amber-600/25 bg-amber-50/60", done: "border-border bg-background" }[tone];
  return (
    <div className={`rounded-xl border p-3 ${styles}`}>
      <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</p>
      {items.length ? (
        <ul className="mt-2 grid gap-1.5 text-sm text-strong">
          {items.map((item) => (
            <li key={item} className="leading-snug">
              {item}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

/** You provide → the agent does → waits for you → done when. */
export function AgentWorkflow({ agent }: { agent: Agent }) {
  const facts = agentFacts(agent);
  const groups = groupedActions(facts);
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-2xl border border-border bg-card">
      <figcaption className="flex items-center gap-3 border-b border-border bg-brand-950/60 px-4 py-2.5">
        <Image src={`/agents/${agent}.webp`} alt="" width={56} height={56} className="size-7 rounded-full object-cover ring-1 ring-border" />
        <span className="text-sm font-semibold text-strong">How {facts.name} works</span>
        <span className="ml-auto text-[11px] font-medium text-brand-300">From Selestial’s permission settings</span>
      </figcaption>
      <div className="grid gap-3 p-4 md:grid-cols-4">
        <Column title="You provide" tone="you" items={facts.needs.map((need) => NEED_WORDS[need])} empty="Nothing beyond your plan." />
        <Column title={`${facts.name} does on its own`} tone="agent" items={groups.onItsOwn.map((row) => row.label)} empty="Nothing until you allow it." />
        <Column title="Waits for you" tone="wait" items={[...groups.asksFirst, ...groups.startsOff].map((row) => row.label)} empty="Nothing by default." />
        <Column title="Done when" tone="done" items={[facts.completion]} />
      </div>
      <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">Where a new company starts. The Owner can change each level in Settings › Agent permissions, up to the most each action allows.</p>
    </figure>
  );
}

/** Every action, where it starts, how far it can go, and what it needs. */
export function PermissionTable({ agent }: { agent: Agent }) {
  const facts = agentFacts(agent);
  const groups = groupedActions(facts);
  return (
    <div className="not-prose my-4 grid gap-4">
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="sr-only">What {facts.name} may do, where a new company starts, and the most it can be allowed</caption>
          <thead className="bg-background text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Action</th>
              <th scope="col" className="px-3 py-2 font-medium">Starts at</th>
              <th scope="col" className="px-3 py-2 font-medium">Can be set up to</th>
            </tr>
          </thead>
          <tbody>
            {facts.actions
              .filter((row) => row.available)
              .map((row) => (
                <tr key={row.key} className="border-t border-border align-top">
                  <td className="px-3 py-2 text-strong">
                    {row.label}
                    {row.needs.length ? <span className="mt-0.5 block text-xs text-muted-foreground">Needs: {row.needs.map((need) => NEED_WORDS[need]).join("; ")}</span> : null}
                    {row.note ? <span className="mt-0.5 block text-xs text-muted-foreground">{row.note}</span> : null}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-strong">{LEVEL_NAMES[row.starts]}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{row.ceiling === "propose" ? "Always asks you" : LEVEL_NAMES[row.ceiling]}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {groups.notAvailable.length ? (
        <div className="rounded-xl border border-border bg-background p-3">
          <p className="text-sm font-medium text-strong">What {facts.name} doesn’t do</p>
          <ul className="mt-2 grid gap-1.5 text-sm text-muted-foreground">
            {groups.notAvailable.map((row) => (
              <li key={row.key}>
                <span className="text-strong">{row.label}.</span> {row.why}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="rounded-xl border border-border bg-background p-3">
        <p className="text-sm font-medium text-strong">Always a person, for every agent</p>
        <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
          {facts.personOnly.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The four permission levels. */
export function LevelsVisual() {
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-2xl border border-border bg-card">
      <figcaption className="border-b border-border bg-brand-950/60 px-4 py-2.5 text-sm font-semibold text-strong">The four permission levels</figcaption>
      <ol className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-4">
        {LEVELS.map((level, i) => (
          <li key={level} className="rounded-xl border border-border bg-background p-3">
            <div className="flex items-center gap-2">
              <span className="flex gap-0.5" aria-hidden>
                {LEVELS.map((_, j) => (
                  <span key={j} className={`h-1.5 w-3 rounded-full ${j <= i ? "bg-brand-500" : "bg-border"}`} />
                ))}
              </span>
              <span className="text-sm font-semibold text-strong">{LEVEL_NAMES[level]}</span>
            </div>
            <p className="mt-1.5 text-sm text-muted-foreground">{LEVEL_MEANING[level]}</p>
          </li>
        ))}
      </ol>
    </figure>
  );
}
