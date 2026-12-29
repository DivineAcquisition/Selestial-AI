"use client";

/**
 * The agents' shared work, under the answer it was for: in an agent's own chat and in Selestial AI's. Folded to one line of
 * where it stands, open to who was asked what and what they said. The one question for the person is always in the open.
 * It reads the same record as the Agent conversations page (convex/agentCollab.ts), live, for whoever may see it.
 */
import { useQuery } from "convex/react";
import { useState } from "react";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { StatusPill } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { ChevronDown, TriangleAlert } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AnswerQuestion, ConversationStatus, Faces, OpenConversation } from "./parts";
import { holderWords, requestLook } from "./words";

export function ConversationCard({ conversationId, showOutcome = false }: { conversationId: string; /** Selestial AI's answer was written before the agents replied, so the card says how it ended. */ showOutcome?: boolean }) {
  const { companyId } = useCompany();
  const card = useQuery(api.agentCollab.card, { companyId, conversationId: conversationId as Id<"agentConversations"> });
  const [open, setOpen] = useState(false);
  // Deleted, or no longer this person's: nothing is said, and nothing breaks.
  if (!card) return null;
  const list = `parts-${conversationId}`;
  return (
    <section aria-label="Agent conversation" className="grid gap-2.5 rounded-2xl border border-(--panel-border) bg-card p-3">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={list} className="flex min-h-8 w-full items-center gap-2.5 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-brand-500">
        <Faces agents={card.participants} size="xs" />
        <span className="min-w-0 flex-1 text-xs">
          <span className="font-medium text-strong">Agent conversation</span>
          <span className="text-muted-foreground"> · {holderWords(card)}</span>
        </span>
        <ConversationStatus row={card} className="shrink-0" />
        <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {card.waiting.map((waiting) => (
        <AnswerQuestion key={`${waiting.requestId}:${waiting.revision}`} conversationId={card.id} waiting={waiting} compact />
      ))}
      {showOutcome && card.outcome ? <p className="text-sm leading-relaxed whitespace-pre-line text-foreground">{card.outcome}</p> : null}
      <div id={list} hidden={!open} className={open ? "grid gap-3" : undefined}>
        <ul className="grid gap-3">
          {card.parts.map((part) => {
            const look = requestLook(part.state);
            return (
              <li key={part.id} className="flex gap-2.5 text-sm">
                <AgentAvatar agent={part.agent as AgentId} size="xs" className="mt-0.5" />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <p className="text-muted-foreground">
                    <span className="font-medium text-strong">{part.from}</span> asked <span className="font-medium text-strong">{part.name}</span>: {part.question}
                  </p>
                  {part.answer ? (
                    <p className={part.outdated ? "text-muted-foreground" : "text-foreground"}>
                      <span className="font-medium text-strong">{part.name}:</span> {part.answer}
                    </p>
                  ) : null}
                  <p className="flex flex-wrap items-center gap-1.5">
                    <StatusPill tone={look.tone} label={look.label} />
                    {part.answer ? <span className="text-xs text-muted-foreground">{part.checked ? "Checked against records" : "Not checked against a record"}</span> : null}
                    {part.why && !part.answer ? <span className="text-xs text-muted-foreground">{part.why}</span> : null}
                  </p>
                  {part.outdated ? (
                    <p className="flex items-center gap-1.5 text-xs text-strong">
                      <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning-foreground" /> This answer no longer holds.
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <OpenConversation id={conversationId} />
        {card.approvals ? <span className="text-xs text-muted-foreground">{card.approvals === 1 ? "1 action waits in Approvals" : `${card.approvals} actions wait in Approvals`}</span> : null}
      </div>
    </section>
  );
}
