"use client";

/** Who a conversation can be with: Selestial AI and each agent this person may talk to now, and choosing between them. */
import { useQuery } from "convex/react";
import { useMemo, useRef, useState } from "react";

import { AgentAvatar, AGENT_NAME } from "@/components/app/agent";
import { SelestialOrb } from "@/components/app/agent-chat/orb";
import { isLocked, useEntitlements } from "@/components/app/billing/entitlements";
import { useCompany } from "@/components/app/company";
import { THREAD, THREAD_ORDER } from "@/components/art/threads";
import { Check, ChevronDown } from "@/components/icons";
import { Dialog, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from "@/components/ui/dialog";
import { SELESTIAL, type Recipient } from "@/lib/app/chat/links";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Agent } from "../../../../../convex/lib/statuses";

export const SELESTIAL_NAME = "Selestial AI";
export const SELESTIAL_LINE = "Answers from your business, does the work it can, and brings in the right agent.";
/** What each agent is for, in a line short enough to choose by. */
const LINES: Record<Agent, string> = {
  marketing: "Campaigns, posts and what they brought in.",
  prospector: "Finding commercial clients and first conversations.",
  sales: "Inquiries, quotes, follow-ups and bookings.",
  retention: "Keeping clients, renewals and winning people back.",
  dispatch: "Who is on each visit, and cover when plans change.",
  quality: "Finished visits, photos, standards and corrections.",
  "customer-care": "Client requests, complaints and promised updates.",
  recruiter: "Applicants, interviews and hiring.",
};
/** Selestial's own violet, beside each agent's line. */
export const VIOLET = "#6838ef";

export const nameOf = (who: Recipient) => (who === SELESTIAL ? SELESTIAL_NAME : AGENT_NAME[who]);
export const hueOf = (who: Recipient) => (who === SELESTIAL ? VIOLET : THREAD[who]);

export type Who = { id: Recipient; name: string; about: string; available: boolean; why: string | null; fix: "settings" | "plan" | null };

/** Everyone, Selestial AI first and the agents in their usual order. Undefined while it loads: nobody is offered on a guess. */
export function useRecipients(): Who[] | undefined {
  const { companyId, limited } = useCompany();
  const agents = useQuery(api.agentChat.agents, { companyId });
  const assistant = useQuery(api.chatHistory.assistant, { companyId });
  const entitlements = useEntitlements();
  return useMemo(() => {
    if (!agents || !assistant || !entitlements) return undefined;
    const team = THREAD_ORDER.flatMap((id): Who[] => {
      const row = agents.find((agent) => agent.agent === id);
      if (!row) return [];
      // Someone limited to some branches can't write to anyone here, and an agent outside the plan is never offered.
      const locked = isLocked(entitlements.agents.find((access) => access.agent === id));
      const why = limited ? assistant.why : locked ? (row.why ?? `${AGENT_NAME[id]} isn't part of your plan.`) : row.why;
      return [{ id, name: AGENT_NAME[id], about: LINES[id], available: row.available && !locked && !limited, why: why ?? null, fix: locked ? "plan" : row.fix }];
    });
    return [{ id: SELESTIAL, name: SELESTIAL_NAME, about: SELESTIAL_LINE, available: assistant.available, why: assistant.why, fix: assistant.fix }, ...team];
  }, [agents, assistant, entitlements, limited]);
}

/** The face beside a name. It never moves and never says how work is going; words beside it do. */
export function Face({ who, size = "sm", className }: { who: Recipient; size?: "sm" | "md" | "lg" | "xl"; className?: string }) {
  if (who === SELESTIAL) return <SelestialOrb size={size} className={className} />;
  return <AgentAvatar agent={who} size={size} className={className} />;
}

/** An agent's own colour, as a small mark. Its name is always written beside it. */
export function Hue({ who, className }: { who: Recipient; className?: string }) {
  return <span aria-hidden className={cn("inline-block h-2.5 w-1 shrink-0 rounded-full", className)} style={{ background: hueOf(who) }} />;
}

/**
 * Who the message is for, always beside the box, and the way to change it. On a desk the list opens as a dialog; on a phone
 * the same dialog fills the foot of the screen as a sheet. Choosing someone never sends anything.
 */
export function RecipientControl({ who, people, onPick, thread }: { who: Recipient; people: Who[] | undefined; onPick: (who: Recipient) => void; /** An existing conversation: someone else is a new one. */ thread?: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const picked = useRef(false);
  const able = people?.filter((person) => person.available) ?? [];
  const away = people?.filter((person) => !person.available) ?? [];
  const only = able.length <= 1 && away.length === 0;
  const face = (
    <>
      <Face who={who} size="sm" className="-ml-1.5 size-6" />
      <span className="min-w-0 truncate">
        <span className="text-muted-foreground max-sm:sr-only">To </span>
        {nameOf(who)}
      </span>
    </>
  );
  const look = "inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border border-(--glass-line) bg-card pr-2.5 pl-3 text-sm font-medium text-strong pointer-coarse:h-11";
  if (people && only) return <span className={look}>{face}</span>;
  return (
    <>
      <button ref={button} type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`Message is for ${nameOf(who)}. Change who it is for`} data-recipient={who} className={cn(look, "hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500")}>
        {face}
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup
          data-recipient-picker
          className="max-w-md max-sm:max-h-[85dvh]"
          finalFocus={() => {
            const chosen = picked.current;
            picked.current = false;
            // Someone chosen: the message box takes the keyboard. Nobody: back to the control.
            return chosen ? document.querySelector<HTMLElement>("[data-chat-composer] textarea") : button.current;
          }}
        >
          <DialogHeader>
            <DialogTitle>Who is this for?</DialogTitle>
            <DialogDescription>{thread ? "Someone else starts a new conversation. This one stays as it is, and nothing from it is passed on." : "You can change this until you send. Nothing is sent by choosing."}</DialogDescription>
          </DialogHeader>
          <ul className="grid min-h-0 gap-0.5 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))]" aria-label="People you can message">
            {!people ? <li className="px-3 py-3 text-sm text-muted-foreground">Loading…</li> : null}
            {able.map((person) => (
              <li key={person.id}>
                <button
                  type="button"
                  aria-current={person.id === who || undefined}
                  onClick={() => {
                    picked.current = true;
                    setOpen(false);
                    onPick(person.id);
                  }}
                  className={cn("flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500", person.id === who ? "glass-lens text-state-selected-ink" : "hover:bg-state-hover")}
                >
                  <Face who={person.id} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-strong">{person.name}</span>
                    <span className="block text-xs leading-snug text-muted-foreground">{person.about}</span>
                  </span>
                  {person.id === who ? <Check className="size-4 shrink-0" aria-label="Chosen" /> : null}
                </button>
              </li>
            ))}
            {away.length ? (
              <li className="mt-2 border-t border-line pt-3">
                <p className="px-3 pb-1 text-xs font-semibold text-muted-foreground">Not available now</p>
                <ul className="grid gap-0.5">
                  {away.map((person) => (
                    <li key={person.id} className="flex items-start gap-3 rounded-xl px-3 py-2">
                      <Face who={person.id} size="md" className="opacity-60 grayscale" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-strong">{person.name}</span>
                        <span className="block text-xs leading-snug text-muted-foreground">{person.why ?? "Not available to message now."}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ) : null}
          </ul>
        </DialogPopup>
      </Dialog>
    </>
  );
}
