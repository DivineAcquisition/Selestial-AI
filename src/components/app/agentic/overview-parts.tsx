"use client";

/**
 * The four parts every agent overview answers, in the order Recruiter set: Needs you, Working on,
 * Completed (the last 7 days), and Ask. Setup blockers sit above Needs you; each card opens its record.
 */
import Link from "next/link";
import { useContext } from "react";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { Button } from "@/components/ui/button";

export const WEEK_MS = 7 * 86_400_000;

/** A part's heading: the question it answers, and one line on what is in it. */
export function QuestionHeading({ id, title, lead, action }: { id: string; title: string; lead: string; action?: React.ReactNode }) {
  return (
    <div className="-mb-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1 border-t border-border pt-4">
      <div className="min-w-0">
        <h2 id={id} className="font-heading text-xl tracking-tight text-strong">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{lead}</p>
      </div>
      {action}
    </div>
  );
}

/** One of the four parts: its heading, then its cards. */
export function OverviewPart({ id, title, lead, action, children }: { id: string; title: string; lead: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-5">
      <QuestionHeading id={id} title={title} lead={lead} action={action} />
      {children}
    </section>
  );
}

/**
 * A request the agent can really take. `href` opens a structured view; `prompt` puts the words in a new
 * chat for the person to read, change and send. A prompt is offered only where the chat is available,
 * and only for questions the agent's own chat tools answer.
 */
export type AskItem = { label: string; href?: string; prompt?: string };

export function AskList({ id, agent, items }: { id: string; agent: string; items: (AskItem | null | false | undefined)[] }) {
  const chat = useContext(ChatContextValue);
  const shown = items.filter((item): item is AskItem => Boolean(item) && Boolean(item && (item.href || (item.prompt && chat))));
  if (!shown.length) return null;
  return (
    <section aria-labelledby={id} className="grid gap-3">
      <QuestionHeading id={id} title={`Ask ${agent}`} lead="Start from a common request. You can change the words before anything is sent." />
      <ul className="grid gap-2 sm:grid-cols-2">
        {shown.map((item) => (
          <li key={item.label}>
            {item.href ? (
              <Button variant="outline" className="h-auto w-full justify-start py-2.5 text-left whitespace-normal" render={<Link href={item.href} />}>
                {item.label}
              </Button>
            ) : (
              <Button variant="outline" className="h-auto w-full justify-start py-2.5 text-left whitespace-normal" onClick={() => chat?.ask(item.prompt!)}>
                {item.label}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
