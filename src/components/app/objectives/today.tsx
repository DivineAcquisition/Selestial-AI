"use client";

/**
 * Today's objectives section: "What would you like your team to accomplish?" with the real Selestial AI composer
 * (the request opens in the chat panel for the person to read and send; nothing is sent for them), up to four
 * starters for the agents the plan includes, and the open objectives with exceptions first.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useId, useState } from "react";

import { AGENT_NAME, AgentAvatar, eyebrow, type AgentId } from "@/components/app/agent";
import { useChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, SendIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { ObjectiveRow } from "../../../../convex/lib/objectives/engine";
import { ago, dayLabel, HealthBadge, ProgressBar } from "./parts";

/** With `agent`, an agent home's version: only that agent's starters and the objectives it works on. */
export function ObjectivesToday({ agent }: { agent?: AgentId } = {}) {
  const { companyId } = useCompany();
  const data = useQuery(api.objectives.today, { companyId, ...(agent ? { agent } : {}) });
  const chat = useChat();
  const now = useNow();
  const [text, setText] = useState("");
  const inputId = useId();

  if (data === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  // Office staff and members without the right areas see nothing here: the query returns no starters and no rows.
  if (!data.starters.length && !data.rows.length) return null;

  return (
    <section aria-labelledby="objectives-title" className="grid gap-3">
      <div className="rounded-2xl border border-[#e7e3f5] bg-white p-4 sm:p-5 dark:border-white/10 dark:bg-card">
        <p className={eyebrow}>Objectives</p>
        <h2 id="objectives-title" className="mt-1 font-heading text-xl tracking-tight text-strong">
          {agent ? `What would you like ${AGENT_NAME[agent]} to accomplish?` : "What would you like your team to accomplish?"}
        </h2>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!text.trim()) return;
            chat.ask(text.trim());
            setText("");
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            Describe what you want accomplished
          </label>
          <input
            id={inputId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="I need three weekday cleaners ready within 21 days"
            className="min-h-10 min-w-0 flex-1 rounded-lg border border-border bg-[#f8f9fc] px-3 text-sm text-strong placeholder:text-muted-foreground/70 focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30 dark:bg-white/5"
          />
          <Button type="submit" variant="default" aria-label="Open in Selestial AI" disabled={!text.trim()}>
            <SendIcon aria-hidden />
            <span className="hidden sm:inline">Ask</span>
          </Button>
        </form>
        {data.starters.length ? (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="Suggestions">
            {data.starters.map((starter) => (
              <li key={starter.text}>
                <button
                  type="button"
                  onClick={() => setText(starter.text)}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-[#e7e3f5] bg-white py-1 pr-3 pl-1 text-left text-xs font-medium text-strong hover:border-[#6838ef]/40 hover:bg-[#eee8ff] focus-visible:outline-2 focus-visible:outline-[#6838ef] dark:border-white/10 dark:bg-transparent"
                >
                  <AgentAvatar agent={starter.agent} size="xs" />
                  {starter.text}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-2 text-xs text-muted-foreground">Selestial proposes a plan from your records. Nothing starts until you press Start.</p>
        {data.stopped ? <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">{data.stopped}</p> : null}
      </div>

      {data.rows.length ? (
        <div className="grid gap-2">
          <div className="flex items-end justify-between gap-2">
            <h3 className="text-sm font-semibold text-strong">Active objectives</h3>
            <Link href="/app/objectives" className="inline-flex min-h-6 items-center gap-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline">
              View all{data.more ? ` (${data.rows.length + data.more})` : ""} <ArrowRight className="size-3" aria-hidden />
            </Link>
          </div>
          <ul className="grid gap-2 @3xl/main:grid-cols-2">
            {data.rows.map((row) => (
              <li key={row.id}>
                <ObjectiveRowLink row={row} now={now} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export function ObjectiveRowLink({ row, now }: { row: ObjectiveRow; now: number }) {
  const due = dayLabel(row.deadlineDay, now);
  return (
    <Link href={`/app/objectives/${row.id}`} className="group grid h-full gap-2 rounded-xl border border-border bg-card p-3.5 hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
      <span className="flex items-start gap-2">
        <span className="flex -space-x-1.5" aria-hidden>
          {row.agents.slice(0, 3).map((agent) => (
            <AgentAvatar key={agent} agent={agent} size="xs" />
          ))}
        </span>
        <span className="min-w-0 flex-1 text-sm font-semibold text-strong">{row.title}</span>
        <HealthBadge health={row.health} words={row.healthWords} lifecycle={row.lifecycle} />
      </span>
      {row.lifecycle === "draft" ? (
        <span className="text-xs text-muted-foreground">Waiting for you to review and start it.</span>
      ) : (
        <>
          <ProgressBar gained={row.gained} needed={row.needed} label="" compact />
          <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
            <span className="font-medium text-strong">
              {row.gained} of {row.needed}
            </span>
            {due ? <span>by {due}</span> : null}
            <span>updated {ago(row.lastEvaluatedAt, now)}</span>
          </span>
        </>
      )}
      {row.blocker ? (
        <span className="text-xs font-medium text-[#5126c7] dark:text-[#cbbcff]">Needs you: {row.blocker.words}</span>
      ) : row.nextStep && row.lifecycle === "active" ? (
        <span className="text-xs text-muted-foreground">Next: {row.nextStep}</span>
      ) : null}
    </Link>
  );
}
