"use client";

/** What an agent or a person has in hand for a client, and what happened, as short lines that open their own records. */
import { useState } from "react";

import { Who } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { OpenButton } from "@/components/app/open-button";
import { useNow } from "@/components/app/use-now";
import { plural, visitWhen } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { AgentFace, DIVIDE, linkText, Small } from "./look";
import type { Summary } from "./parts";

/** One end to a sentence, whether or not the record's own words had one. */
const stop = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** One piece of work: what happened, what is next, and what it waits on. */
export function Work({ row }: { row: Summary["handling"][number] }) {
  const { timezone } = useCompany();
  const now = useNow();
  const open = useDetail();
  return (
    <li className="flex flex-wrap items-start gap-3.5 py-3 text-sm first:pt-0 last:pb-0">
      <AgentFace agent={row.agent} />
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-[0.95rem] font-semibold tracking-[-0.015em] text-strong">{row.title}</p>
        <Small className="leading-snug">
          {row.owner}. {row.state}. Due {now ? visitWhen(row.dueAt, now, timezone) : ""}.
        </Small>
        {row.trigger ? <Small className="leading-snug">What happened: {stop(row.trigger)}</Small> : null}
        {row.next ? <p className="text-strong">Next: {stop(row.next)}</p> : null}
        {row.blocker ? <p className="font-medium text-brand-700 dark:text-brand-300">{stop(row.blocker)}</p> : null}
      </div>
      <OpenButton onClick={() => open({ kind: row.approvalId ? "approval" : "task", id: row.approvalId ?? row.id } as never)} aria-label={`${row.approvalId ? "Say yes or no" : "Open"}: ${row.title}`} className={cn(linkText, "cursor-pointer")}>
        {row.approvalId ? "Say yes or no" : "Open"}
      </OpenButton>
    </li>
  );
}

/** What happened, newest first. A change the record has no words for is counted, and shown when asked for. */
export function Happened({ items, most = 8, faces = true }: { items: Summary["activity"]; most?: number; faces?: boolean }) {
  const { timezone } = useCompany();
  const now = useNow();
  const [all, setAll] = useState(false);
  const told = items.filter((row) => row.described);
  const shown = all ? items : told.slice(0, most);
  const rest = items.length - shown.length;
  if (!items.length) return <Small>Nothing yet.</Small>;
  return (
    <div className="grid gap-2">
      {shown.length ? (
        <ol className={DIVIDE}>
          {shown.map((row) => (
            <li key={row.id} className="flex items-center gap-3 py-2.5 text-sm first:pt-0">
              {faces ? <Who name={row.actor} className="size-8 text-[0.7rem]" /> : null}
              <span className="min-w-0 flex-1 text-strong">
                <span className="font-semibold">{row.actor}</span> {row.text}
              </span>
              <span className="shrink-0 text-right text-muted-foreground">{now ? visitWhen(row.at, now, timezone).replace(/, [^,]*$/, "") : ""}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {rest > 0 || all ? (
        <OpenButton onClick={() => setAll(!all)} aria-expanded={all} className={cn(linkText, "cursor-pointer justify-self-start")}>
          {all ? "Show fewer" : `${plural(rest, "smaller change")}`}
        </OpenButton>
      ) : null}
    </div>
  );
}
