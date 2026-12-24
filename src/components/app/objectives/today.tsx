"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useState } from "react";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { canManage, useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";
import { useNow } from "@/components/app/use-now";

import { api } from "../../../../convex/_generated/api";
import { ObjectiveListRow, type ObjectiveRow } from "./parts";

const SHOWN = 4;

/**
 * Today's entry point: say what the team should accomplish, in the real Selestial AI composer (or Recruiter's own
 * chat on the Recruiter plan), and see the objectives under way, exceptions first. A starter only fills an editable
 * request; the person reads it and sends it themselves.
 */
/** `agent`: on an agent's own page, requests go to that agent's chat and the heading names the agent. */
export function TodayObjectives({ agent }: { agent?: "recruiter" } = {}) {
  const { companyId, role } = useCompany();
  const manager = canManage(role);
  const starters = useQuery(api.objectives.starters, manager ? { companyId } : "skip");
  const rows = useQuery(api.objectives.list, manager && starters?.available ? { companyId, limit: 20 } : "skip");
  const chat = useContext(ChatContextValue);
  const router = useRouter();
  const now = useNow();
  const [text, setText] = useState("");
  if (!manager || !starters?.available) return null;

  const send = (value: string) => {
    const words = value.trim();
    if (!words) return;
    if (!agent && starters.via === "chat" && chat) chat.ask(words);
    else router.push(`/app/agents/chat?agent=recruiter&draft=${encodeURIComponent(words)}`);
    setText("");
  };

  return (
    <section aria-labelledby="objectives-title" className="grid gap-3">
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h2 id="objectives-title" className="font-heading text-lg tracking-tight text-strong">
          {agent ? "What should Recruiter accomplish?" : "What would you like your team to accomplish?"}
        </h2>
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            send(text);
          }}
        >
          <label htmlFor="objective-request" className="sr-only">
            Describe what you want accomplished
          </label>
          <input
            id="objective-request"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={600}
            placeholder="For example: I need three weekday cleaners in Baltimore within 21 days"
            className="h-10 min-w-0 flex-1 rounded-lg border border-field bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          />
          <Button type="submit" variant="primary" disabled={!text.trim()}>
            {!agent && starters.via === "chat" ? "Plan it with Selestial AI" : "Plan it with Recruiter"}
          </Button>
        </form>
        {starters.firstRequest && text !== starters.firstRequest ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-[#eee8ff] px-3 py-2 text-sm text-[#211a35]">
            <span className="min-w-0 flex-1">
              <span className="font-medium">From your setup:</span> &ldquo;{starters.firstRequest}&rdquo;
            </span>
            <button type="button" onClick={() => setText(starters.firstRequest ?? "")} className="font-medium text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
              Use this
            </button>
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggestions">
          {starters.starters.map((starter) => (
            <button
              key={starter.label}
              type="button"
              onClick={() => setText(starter.text)}
              className="rounded-full border border-brand-500/25 bg-brand-500/5 px-3 py-1.5 text-sm text-brand-700 hover:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-brand-500 dark:text-brand-300"
            >
              {starter.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">You&apos;ll see a plan first. Nothing starts until you press Start objective.</p>
      </div>

      {rows && rows.length > 0 ? (
        <div className="rounded-2xl border border-border bg-card">
          <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
            <h3 className="font-heading text-base tracking-tight text-strong">Active objectives</h3>
            <Link href="/app/objectives" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
              View all
            </Link>
          </header>
          <ul className="grid p-1 sm:p-2">
            {(rows as ObjectiveRow[]).slice(0, SHOWN).map((row) => (
              <ObjectiveListRow key={row.id} row={row} now={now} />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
