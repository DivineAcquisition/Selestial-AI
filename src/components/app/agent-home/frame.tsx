"use client";

/**
 * One Home for every agent (docs/design-system/12-agent-pages.md), always in this order:
 *
 *  1. its face, its name and how it stands, then what is waiting on you, in one sentence; one button and the "More" menu
 *  2. one notice at most: what stops it, with the press that fixes it
 *  3. where its work is, as a line of counts from the records
 *  4. the two things to see to first, and how many more there are
 *  5. the box that writes to it, with what people often ask
 *  6. four presses, the last two always the same: what it did, and how it works
 *
 * An agent brings its own facts (its page is in this folder or in screens/recruiter/home.tsx) and never its own layout. What
 * it knows beyond these is at Operations.
 */
import { createContext, useContext, useId, useState, type ReactNode } from "react";
import Link from "next/link";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { MoreMenu, type MoreItem } from "@/components/app/agent-operations/layout";
import { BIG, Choice, Glass, IconTile, Line, Notice, Who } from "@/components/app/agreements/look";
import { Loading } from "@/components/app/load-problem";
import { CheckCircle2, ChevronRight, ListChecks, Settings2, Sparkles, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { Door, StopLine, type Stop } from "./line";

/** What every agent's Home gets from the page around it (agent-workspace/workspace.tsx). */
export type Frame = {
  agent: string;
  name: string;
  root: string;
  /** How it stands, in a word. */
  state: ReactNode;
  /** What it is for, said only while it has nothing to show. */
  responsibility: string;
  /** Something that stops it, or that what is shown may be old. */
  notice?: ReactNode;
  /** Its own pages, then Operations, Workflows, earlier chats and Controls. */
  tools: { label: string; href: string }[];
  composer: ReactNode;
  ask: (prompt: string) => void;
  /** It wrote something nobody has read: where that is. */
  unread?: string | null;
  operations: string;
};
export const AgentFrame = createContext<Frame | null>(null);

export type Need = {
  key: string;
  /** Who or what it is about: their face. */
  name: string;
  /** Shown in place of a face when it is not about someone: an ad, a campaign, a question. */
  icon?: LucideIcon;
  title: ReactNode;
  detail?: ReactNode;
  /** Past its time: said in red before the detail. */
  late?: string | null;
  /** The press: its word, and where it goes. */
  press?: string;
  href?: string;
  /** A press that does something, in place of a link. `lead` is the one to press first. */
  action?: (lead: boolean) => ReactNode;
  /** What the press opens, right under the two. */
  body?: ReactNode;
};
export type Way = { icon: LucideIcon; title: string; detail?: string; href: string };
export type Start = { icon: LucideIcon; title: string; detail?: string; href?: string; onPress?: () => void };
export type Suggestion = { label: string; prompt?: string; href?: string };

function NeedCard({ need, lead, open, onToggle, controls }: { need: Need; lead: boolean; open: boolean; onToggle: () => void; controls: string }) {
  const variant = lead ? "primary" : "outline";
  const label = `${need.press}: ${need.name}`;
  return (
    <Line picture={need.icon ? <IconTile icon={need.icon} className="size-12 rounded-full" /> : <Who name={need.name} className="size-12 text-base" />} trace={lead} title={<span className="text-base @2xl/main:text-[1.05rem]">{need.title}</span>} detail={<span className="line-clamp-3 [overflow-wrap:anywhere]">{need.late ? <strong className="font-semibold text-destructive-foreground">{need.late} </strong> : null}{need.detail}</span>} className="h-full rounded-3xl py-4">
      {need.action ? (
        need.action(lead)
      ) : need.body ? (
        <Button variant={variant} className="min-h-11" aria-label={label} aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle}>
          {need.press}
        </Button>
      ) : (
        <Button variant={variant} className="min-h-11" render={<Link href={need.href!} aria-label={label} />}>
          {need.press}
        </Button>
      )}
    </Line>
  );
}

function Needs({ needs, more, name }: { needs: readonly Need[]; more?: { count: number; href: string }; name: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();
  const shown = needs.slice(0, 2);
  const opened = shown.find((need) => need.key === open && need.body);
  if (!shown.length) return null;
  return (
    <section aria-label={`What ${name} needs from you`} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <ul aria-label="Who to see to first" className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", shown.length > 1 && "@3xl/main:grid-cols-2")}>
        {shown.map((need, index) => (
          <li key={need.key} className="min-w-0">
            <NeedCard need={need} lead={index === 0} open={open === need.key} onToggle={() => setOpen(open === need.key ? null : need.key)} controls={id} />
          </li>
        ))}
      </ul>
      {opened ? (
        <div id={id}>
          <Glass label={opened.name} className="p-4 sm:p-5">
            {opened.body}
          </Glass>
        </div>
      ) : null}
      {more && more.count > 0 ? <Choice icon={ListChecks} title={`${more.count.toLocaleString("en-US")} more need${more.count === 1 ? "s" : ""} you`} href={more.href} /> : null}
    </section>
  );
}

export function AgentHome({
  title,
  primary,
  items = [],
  notice,
  lead,
  stops,
  caption,
  joined,
  started = true,
  start = [],
  needs,
  more,
  suggestions = [],
  ways,
  playbook,
  testId,
  children,
}: {
  title: string;
  /** The one thing this agent's page is often opened to do. */
  primary?: ReactNode;
  /** Presses of its own for the menu. */
  items?: MoreItem[];
  notice?: ReactNode;
  /** A box of its own above the line, when it has something to put first. */
  lead?: ReactNode;
  stops: readonly Stop[];
  /** Which time the line is about. */
  caption: string;
  joined?: boolean;
  /** False until there is anything to count: the page says how to begin instead of five zeros. */
  started?: boolean;
  start?: readonly Start[];
  needs: readonly Need[];
  more?: { count: number; href: string };
  suggestions?: readonly Suggestion[];
  /** Two of its own. What it did and how it works follow. */
  ways: readonly [Way, Way];
  /** Where its settings are. */
  playbook?: string;
  testId?: string;
  children?: ReactNode;
}) {
  const frame = useContext(AgentFrame);
  if (!frame) throw new Error("AgentHome is drawn inside an agent's page");
  const { name, root } = frame;
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-5" data-agent-home={frame.agent} data-testid={testId}>
      {/* On a phone the presses always take their own row, so they are in one place whatever the sentence. */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-muted-foreground">
            <AgentAvatar agent={frame.agent as AgentId} size="sm" />
            {name} {frame.state}
          </p>
          <h1 className={cn("mt-1.5", BIG)}>{title}</h1>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {primary}
          <MoreMenu name={name} items={items} tools={frame.tools} className="h-control-lg rounded-xl px-3.5 sm:h-control-lg" />
        </div>
      </header>
      {frame.notice}
      {notice}
      {children}
      {lead}
      {started ? (
        <Glass className="grid gap-4 px-4 py-4 @2xl/main:gap-6 @2xl/main:px-5 @2xl/main:pt-5 @2xl/main:pb-8">
          <p className="text-sm font-medium text-muted-foreground">{caption}</p>
          <StopLine stops={stops} label={`Where ${name}’s work is`} joined={joined} />
        </Glass>
      ) : (
        <div className="grid gap-3">
          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">{frame.responsibility}</p>
          {start.length ? (
            <div className={cn("grid gap-3", start.length === 2 ? "@3xl/main:grid-cols-2" : start.length > 2 && "@3xl/main:grid-cols-3")}>
              {start.map((way, index) => (
                <Choice key={way.title} icon={way.icon} trace={index === 0 && !needs.length && !lead} title={way.title} detail={way.detail} href={way.href} onPress={way.onPress} />
              ))}
            </div>
          ) : null}
        </div>
      )}
      <Needs needs={needs} more={more} name={name} />
      <section aria-label={`Ask ${name}`} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
        {frame.unread ? <Choice icon={Sparkles} title={`${name} wrote to you`} detail="Read what’s new" href={frame.unread} /> : null}
        {frame.composer}
        {suggestions.length ? (
          <div className="flex flex-wrap gap-2">
            {suggestions.map((row) =>
              row.href ? (
                <Button key={row.label} size="sm" variant="outline" className="rounded-full max-sm:h-11" render={<Link href={row.href} />}>
                  {row.label} <ChevronRight aria-hidden />
                </Button>
              ) : (
                <Button key={row.label} size="sm" variant="outline" className="rounded-full max-sm:h-11" onClick={() => frame.ask(row.prompt!)}>
                  <Sparkles aria-hidden /> {row.label}
                </Button>
              ),
            )}
          </div>
        ) : null}
      </section>
      <nav aria-label={`More from ${name}`} className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
        {ways.map((way) => (
          <Door key={way.title} {...way} />
        ))}
        <Door icon={CheckCircle2} title={`What ${name} did`} href={`${root}?view=activity`} />
        <Door icon={Settings2} title="How it works" href={playbook ?? `${root}/playbook`} />
      </nav>
    </div>
  );
}

/** One line for what stops an agent, and the press that fixes it. */
export function HomeNotice({ children, href, press, bad }: { children: ReactNode; href?: string; press?: string; bad?: boolean }) {
  return (
    <Notice tone={bad ? "error" : "warning"}>
      {children}
      {href && press ? (
        <>
          {" "}
          <Link className="font-semibold underline underline-offset-4" href={href}>
            {press}
          </Link>
        </>
      ) : null}
    </Notice>
  );
}

export function HomeWaiting({ name }: { name: string }) {
  return (
    <Loading title={`${name} didn’t load.`}>
      <div aria-busy aria-label={`Loading ${name}`} className="mx-auto grid w-full max-w-6xl gap-5">
        <Skeleton className="h-12 w-60 rounded-xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    </Loading>
  );
}

/** "3 visits are waiting on you." The same words for every agent. */
export const waitingOnYou = (count: number, one: string, many: string, atLeast = false) => `${count.toLocaleString("en-US")}${atLeast ? "+" : ""} ${count === 1 ? one : many} ${count === 1 ? "is" : "are"} waiting on you.`;

/** "texting, email and 2 more", inside a sentence. AI keeps its capitals. */
export function missing(labels: readonly string[]) {
  const said = labels.map((label) => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1)));
  return said.length > 3 ? `${said.slice(0, 2).join(", ")} and ${said.length - 2} more` : said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : (said[0] ?? "");
}
