"use client";

/**
 * How the Buildings pages show an agent's work: who is on it, the steps so far with real people's faces, the one step that waits
 * for a person, and what happens after. Drawn over the plain white glass of Agreements and Clients. Every step comes from a
 * record (lib/app/building-words.ts, ./flow.tsx); the dots are still, and nothing moves to look busy
 * (docs/design-system/03-agentic-accessibility-qa.md).
 */
import Link from "next/link";
import { useContext, useId, useState, type ReactNode } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { BIG, FOCUS, IconTile, PRESS, TRACE, WHITE, Who } from "@/components/app/agreements/look";
import { ChatContextValue, type OpenChat } from "@/components/app/chat/chat-context";
import { portrait } from "@/components/app/clients/look";
import { OpenButton } from "@/components/app/open-button";
import { ArrowUp, Check, ChevronRight, Hand, Plus, X, type LucideIcon } from "@/components/icons";
import { AGENT_PROFILES } from "../../../../convex/lib/departments";
import type { Agent as AgentId } from "../../../../convex/lib/statuses";
import { initialsOf } from "@/lib/app/agreement-words";
import type { Line } from "@/lib/app/building-words";
import { cn } from "@/lib/utils";

export const NEED = "font-medium text-brand-700 dark:text-brand-300";
export const HAIR = "border-t border-[rgb(33_26_53/.07)] first:border-0 dark:border-white/10";
export type { AgentId };

const TINTS = ["bg-[linear-gradient(145deg,#8f6cf5,#5a2bdc)]", "bg-[linear-gradient(145deg,#6f8cf0,#3f55c9)]", "bg-[linear-gradient(145deg,#8e63e0,#6a37b8)]", "bg-[linear-gradient(145deg,#7d77b8,#4a4380)]", "bg-[linear-gradient(145deg,#a266e0,#7a34b0)]"];
const hash = (text: string) => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 11);
/** A building's own mark: a square, so it is never mistaken for a person. The same tint every time. */
export const Mark = ({ name, className }: { name: string; className?: string }) => (
  <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-[30%] text-[0.8rem] font-semibold text-white", TINTS[hash(name) % TINTS.length], className)}>
    {initialsOf(name)}
  </span>
);

/** An agent's face. The dot says whose turn it is, and the words beside it say the same. */
export function Agent({ agent = "dispatch", tone, className }: { agent?: AgentId; tone?: Line["tone"]; className?: string }) {
  return (
    <span aria-hidden className={cn("relative inline-flex size-9 shrink-0", className)}>
      <AgentAvatar agent={portrait(agent)} size="lg" className="size-full" />
      {tone ? <span className={cn("absolute -top-0.5 -right-0.5 z-[1] size-3 rounded-full border-2 border-white dark:border-[#1d1a2a]", tone === "you" ? "bg-brand-500" : tone === "wait" ? "bg-[#a78bfa]" : "bg-[#cfc6ea] dark:bg-[#6d6393]")} /> : null}
    </span>
  );
}

/** Who is on it, where they are with it, and what it is about. */
export function AgentLine({ agent = "dispatch", title, state, tone = "you", size = "size-11", as: Title = "p" }: { agent?: AgentId; title: ReactNode; state?: string; tone?: Line["tone"]; size?: string; as?: "p" | "h2" }) {
  return (
    <div className="flex min-w-0 items-center gap-3.5">
      <Agent agent={agent} tone={tone} className={size} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-brand-700 dark:text-brand-300">
          {AGENT_PROFILES[agent].name}
          {state ? <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", tone === "you" ? "bg-brand-500 text-white" : "bg-brand-500/10 text-brand-700 dark:bg-brand-500/25 dark:text-brand-200")}>{state}</span> : null}
        </p>
        <Title className="mt-0.5 text-lg leading-tight font-semibold tracking-[-0.03em] text-balance text-strong">{title}</Title>
      </div>
    </div>
  );
}

// ── The steps ────────────────────────────────────────────────────────────────────────────────────

export type Stop = { key: string; picture: (big?: boolean) => ReactNode; label: string; under?: string; at: "done" | "now" | "next" };
/** The work itself, left to right: what happened, the one step it is at, and what comes after. */
export function Flow({ stops, big, className, label = "What has happened, and what is next" }: { stops: readonly Stop[]; big?: boolean; className?: string; label?: string }) {
  if (!stops.length) return null;
  return (
    <ol aria-label={label} className={cn("grid", className)} style={{ gridTemplateColumns: `repeat(${stops.length}, minmax(0, 1fr))` }}>
      {stops.map((stop, i) => (
        <li key={stop.key} aria-current={stop.at === "now" ? "step" : undefined} className="relative grid content-start justify-items-center gap-2 text-center">
          {i > 0 ? <span aria-hidden className={cn("absolute right-1/2 h-0 w-full border-t-2", big ? "top-7 @2xl/main:top-8" : "top-5.5", stop.at === "next" ? "border-dotted border-[#c3b0fb] dark:border-brand-400/50" : "border-solid border-brand-500 dark:border-brand-400")} /> : null}
          <span className={cn("relative z-10 grid place-items-center", big ? "h-14 @2xl/main:h-16" : "h-11")}>{stop.picture(big)}</span>
          <span className={cn("px-0.5 leading-tight [overflow-wrap:anywhere]", big ? "text-[0.8rem] @2xl/main:text-[0.95rem]" : "text-[0.75rem] @2xl/main:text-[0.82rem]", stop.at === "now" ? "font-semibold text-brand-700 dark:text-brand-300" : stop.at === "next" ? "text-muted-foreground" : "font-medium text-strong")}>
            {stop.label}
            {stop.under ? <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{stop.under}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

const ring = "ring-4 ring-white dark:ring-[#17151f]";
const node = (big?: boolean) => (big ? "size-13 @2xl/main:size-15" : "size-10");
const plate = "bg-white dark:bg-[#17151f]";
const letters = (big?: boolean) => (big ? "text-lg" : "text-sm");
/** The pictures a step can wear. Each is only a picture: the step's own words say it. */
export const pic = {
  person: (name: string) => (big?: boolean) => (
    <span aria-hidden className={cn("rounded-full", plate, ring)}>
      <Who name={name} className={cn(node(big), letters(big))} />
    </span>
  ),
  /** Someone who dropped out, said no or never answered. */
  not: (name: string) => (big?: boolean) => (
    <span aria-hidden className={cn("relative rounded-full", plate, ring)}>
      <Who name={name} className={cn(node(big), letters(big), "opacity-45")} />
      <span className="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full bg-[#5b5470] text-white ring-2 ring-white dark:ring-[#17151f]">
        <X className="size-3" strokeWidth={3} />
      </span>
    </span>
  ),
  /** Someone who was asked and hasn't answered. */
  asked: (name: string) => (big?: boolean) => (
    <span aria-hidden className={cn("relative rounded-full", plate, ring)}>
      <Who name={name} className={cn(node(big), letters(big))} />
      <span className="absolute -inset-1 rounded-full border-2 border-dashed border-[#a78bfa]" />
    </span>
  ),
  agent: (agent: AgentId) => (big?: boolean) => (
    <span aria-hidden className={cn("rounded-full", plate, ring)}>
      <Agent agent={agent} className={node(big)} />
    </span>
  ),
  count: (words: string, lit?: boolean) => (big?: boolean) => <span aria-hidden className={cn("grid place-items-center rounded-full font-semibold tracking-[-0.03em] tabular-nums", lit ? "bg-brand-500 text-white" : "bg-[#ece6ff] text-[#4a20c8] dark:bg-[#33285c] dark:text-brand-100", ring, node(big), big ? "text-xl" : words.length > 3 ? "text-xs" : "text-base")}>{words}</span>,
  /** A time that is still ahead. */
  time: (words: string) => (big?: boolean) => <span aria-hidden className={cn("grid place-items-center rounded-full border-2 border-dotted border-[#a78bfa] font-semibold tracking-[-0.03em] text-[#4a20c8] tabular-nums dark:text-brand-200", plate, ring, node(big), big ? "text-base" : "text-xs")}>{words}</span>,
  yourYes: (big?: boolean) => (
    <span aria-hidden className={cn("grid place-items-center rounded-full bg-brand-500 text-white", node(big), "shadow-[0_0_0_7px_rgb(104_56_239/.14)] ring-2 ring-white dark:ring-[#17151f]")}>
      <Hand className={big ? "size-6" : "size-4.5"} />
    </span>
  ),
  done: (big?: boolean) => (
    <span aria-hidden className={cn("grid place-items-center rounded-full bg-brand-500 text-white", ring, node(big))}>
      <Check className={big ? "size-6" : "size-4.5"} strokeWidth={2.6} />
    </span>
  ),
  ahead: (big?: boolean) => (
    <span aria-hidden className={cn("grid place-items-center rounded-full border-2 border-dotted border-[#a78bfa] text-[#8f66fb]", plate, ring, node(big))}>
      <Check className={big ? "size-6" : "size-4.5"} strokeWidth={2.6} />
    </span>
  ),
};

export type TrailItem = { key: string; at?: string; text: string; detail?: string; state?: "now" | "next" };
/** The same steps as a list, each with its time. */
export function Trail({ items }: { items: readonly TrailItem[] }) {
  return (
    <ol className="grid" aria-label="Step by step">
      {items.map((item, i) => (
        <li key={item.key} aria-current={item.state === "now" ? "step" : undefined} className="relative grid grid-cols-[1.25rem_minmax(0,1fr)_auto] gap-x-3 pb-4 last:pb-0">
          {i < items.length - 1 ? <span aria-hidden className={cn("absolute top-4 bottom-0 left-[0.56rem] border-l-2", items[i + 1]!.state === "next" ? "border-dotted border-[#c3b0fb] dark:border-brand-400/50" : "border-solid border-brand-500/45")} /> : null}
          <span aria-hidden className={cn("relative z-10 mt-0.5 grid size-5 place-items-center rounded-full", item.state === "now" ? "bg-brand-500 text-white shadow-[0_0_0_4px_rgb(104_56_239/.16)]" : item.state === "next" ? "border-2 border-dotted border-[#a78bfa] bg-white dark:bg-[#1d1a2a]" : "bg-[#dcd0ff] text-[#4a20c8] dark:bg-brand-500/40 dark:text-white")}>
            {item.state === "now" ? <Hand className="size-3" /> : item.state === "next" ? null : <Check className="size-3" strokeWidth={3} />}
          </span>
          <span className="min-w-0">
            <span className={cn("block text-[0.95rem] leading-snug", item.state === "next" ? "text-muted-foreground" : "font-semibold tracking-[-0.015em] text-strong")}>{item.text}</span>
            {item.detail ? <span className="block text-sm leading-snug text-muted-foreground">{item.detail}</span> : null}
          </span>
          {item.at ? <span className="text-xs leading-6 text-muted-foreground tabular-nums">{item.at}</span> : null}
        </li>
      ))}
    </ol>
  );
}

// ── Who is on a shift ─────────────────────────────────────────────────────────────────────────────

export type Seat = { name: string; stage: string };
/** Who said yes, who was asked, and every place nobody has been asked to fill. */
export function Crew({ people, open, offersOut, size = "size-9", className }: { people: readonly Seat[]; open: number; offersOut: number; size?: string; className?: string }) {
  const yes = people.filter((row) => row.stage !== "offered");
  const asked = people.filter((row) => row.stage === "offered");
  const empty = Math.max(0, open - offersOut);
  if (!yes.length && !asked.length && !empty) return null;
  const names = (rows: readonly Seat[]) => rows.map((row) => row.name).join(", ");
  const words = [yes.length ? `${names(yes)} said yes` : null, asked.length ? `${names(asked)} asked, no answer yet` : null, empty ? `${empty} open` : null].filter(Boolean).join(". ");
  const shown = yes.slice(0, 4);
  return (
    <span role="img" aria-label={words} className={cn("flex shrink-0 items-center", className)}>
      {shown.map((row, i) => (
        <Who key={`${row.name}-${i}`} name={row.name} className={cn(size, "ring-2 ring-white dark:ring-[#1d1a2a]", i > 0 && "-ml-2")} />
      ))}
      {yes.length > shown.length ? <span className="ml-1 text-sm font-semibold text-muted-foreground">+{yes.length - shown.length}</span> : null}
      {asked.slice(0, 2).map((row, i) => (
        <span key={`asked-${i}`} className={cn("relative ml-1 shrink-0 rounded-full border-2 border-dotted border-[#a78bfa] p-0.5", size)}>
          <Who name={row.name} className="size-full opacity-55" />
        </span>
      ))}
      {Array.from({ length: Math.min(2, empty) }, (_, i) => (
        <span key={`open-${i}`} className={cn("grid shrink-0 place-items-center rounded-full border-2 border-dashed border-[#8f66fb] bg-[#f7f3ff] text-brand-500 dark:bg-brand-500/15 dark:text-brand-300", size, (i > 0 || people.length > 0) && "ml-1")}>
          <Plus className="size-[42%]" strokeWidth={2.5} />
        </span>
      ))}
      {asked.length > 2 || empty > 2 ? <span className="ml-1 text-sm font-semibold text-muted-foreground">+{Math.max(0, asked.length - 2) + Math.max(0, empty - 2)}</span> : null}
    </span>
  );
}

// ── Rows and presses ──────────────────────────────────────────────────────────────────────────────

/** One line on white glass: a picture, what it is, and where it goes. A link, a press, or neither. */
export function Row({ picture, icon, title, detail, right, href, onPress, trace, stack, className, label }: { /** On a phone the press at the end goes under the words. */ stack?: boolean; picture?: ReactNode; icon?: LucideIcon; title: ReactNode; detail?: ReactNode; right?: ReactNode; href?: string; onPress?: () => void; trace?: boolean; className?: string; label?: string }) {
  const body = (
    <>
      {picture ?? (icon ? <IconTile icon={icon} /> : null)}
      <span className={cn("min-w-0 flex-1", stack && "basis-52 @xl/main:basis-0")}>
        <span className="block text-base leading-tight font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{title}</span>
        {detail ? <span className="mt-0.5 block text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]">{detail}</span> : null}
      </span>
      {right ?? (href || onPress ? <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" /> : null)}
    </>
  );
  const look = cn("flex w-full min-w-0 items-center gap-3.5 rounded-2xl px-4 py-3 text-left", href || onPress ? PRESS : WHITE, onPress && "cursor-pointer", stack && "flex-wrap gap-y-3 @xl/main:flex-nowrap", trace && TRACE, className);
  if (href)
    return (
      <Link href={href} aria-label={label} className={look}>
        {body}
      </Link>
    );
  return onPress ? (
    <OpenButton onClick={onPress} aria-label={label} className={look}>
      {body}
    </OpenButton>
  ) : (
    <div className={look}>{body}</div>
  );
}

export const Headline = ({ children }: { children: ReactNode }) => <h1 className={cn(BIG, "min-w-0 flex-1 basis-52")}>{children}</h1>;

/**
 * Ask or tell an agent, from any page here. It opens Chat with the words in the box and this page's record beside them. Nothing
 * is sent by pressing it, and where there is no Chat (a Supervisor's workspace) it isn't drawn.
 */
export function Tell({ agent = "dispatch", chips, about }: { agent?: AgentId; chips: readonly string[]; about?: OpenChat["about"] }) {
  const chat = useContext(ChatContextValue);
  const [words, setWords] = useState("");
  const id = useId();
  if (!chat) return null;
  const name = AGENT_PROFILES[agent].name;
  const open = (text: string) => chat.openChat({ to: agent, ...(text.trim() ? { text: text.trim() } : {}), ...(about ? { about } : {}) });
  return (
    <form
      aria-label={`Ask or tell ${name}`}
      className="mt-2 grid gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        open(words);
      }}
    >
      <div className="flex gap-2 overflow-x-auto px-0.5 py-1 [scrollbar-width:none] @2xl/main:justify-center">
        {chips.map((chip) => (
          <button key={chip} type="button" onClick={() => open(chip)} className={cn("shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium text-strong pointer-coarse:min-h-11", PRESS)}>
            {chip}
          </button>
        ))}
      </div>
      <div className={cn("mx-auto flex h-14 w-full max-w-2xl items-center gap-3 rounded-full pr-2 pl-2.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-500", WHITE, "bg-white/95 dark:bg-[#1d1a2a]/95")}>
        <Agent agent={agent} />
        <label htmlFor={id} className="sr-only">
          Ask or tell {name}
        </label>
        <input id={id} value={words} onChange={(event) => setWords(event.target.value)} maxLength={1000} autoComplete="off" placeholder={`Ask or tell ${name}`} className="h-full min-w-0 flex-1 bg-transparent text-base text-strong outline-none placeholder:text-muted-foreground" />
        <button type="submit" aria-label={`Open Chat with ${name}`} title={`Opens Chat with ${name}. You send it there.`} className={cn("grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-brand-500 text-white pointer-coarse:size-11", FOCUS)}>
          <ArrowUp className="size-4.5" aria-hidden />
        </button>
      </div>
    </form>
  );
}
