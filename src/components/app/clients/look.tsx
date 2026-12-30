"use client";

/**
 * The pieces every Clients page is drawn with, over the plain white glass Agreements set (../agreements/look.tsx): a day off a
 * wall calendar, a face for each cleaner who said yes, whose page this is and how to reach them, and the doors to its parts.
 */
import Link from "next/link";
import { useContext, type ReactNode } from "react";

import { ChatContextValue } from "@/components/app/chat/chat-context";
import { BIG, FOCUS, PRESS, TRACE, WHITE, Who } from "@/components/app/agreements/look";
import { AgentAvatar } from "@/components/app/agent";
import { OpenButton } from "@/components/app/open-button";
import { CalendarIcon, ChatIcon, ChevronLeft, CircleDollarSign, FilesIcon, HomeLineIcon, IdCardIcon, Mail, MoreHorizontal, Phone, Plus, RepeatIcon, Sparkles, type LucideIcon } from "@/components/icons";
import { clientPath, propertyPath, type TabId } from "@/lib/app/clients";
import { dayParts, phoneWords } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { ActionMenu, type MenuAction } from "./menu";
import type { Profile } from "./profile";

/** The violet a figure is written in. */
export const FIGURE = "text-[#4a20c8] dark:text-brand-200";
const HAIR = "border-[rgb(33_26_53/.08)] dark:border-white/10";
export const DIVIDE = "divide-y divide-[rgb(33_26_53/.08)] dark:divide-white/10";
export const linkText = cn("min-h-9 text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300 pointer-coarse:min-h-11", FOCUS);

export function Box({ children, className, trace, label, id }: { children: ReactNode; className?: string; trace?: boolean; label?: string; id?: string }) {
  return (
    <section id={id} aria-label={label} className={cn("min-w-0 rounded-3xl p-5 @2xl/main:p-6", WHITE, trace && TRACE, className)}>
      {children}
    </section>
  );
}
export const Small = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn("text-sm leading-relaxed text-muted-foreground", className)}>{children}</p>;
export const H2 = ({ children, className }: { children: ReactNode; className?: string }) => <h2 className={cn("text-lg leading-tight font-semibold tracking-[-0.03em] text-strong", className)}>{children}</h2>;
/** A box with its own name, and a press beside it. */
export function Named({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Box label={title} className={cn("grid content-start gap-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <H2>{title}</H2>
        {action}
      </div>
      {children}
    </Box>
  );
}
export const Figure = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn("block text-[1.75rem] leading-none font-semibold tracking-[-0.055em] tabular-nums", FIGURE, className)}>{children}</span>;

/** A day, as it reads on a wall calendar. */
export function Day({ at, timezone, lit }: { at: number; timezone: string; lit?: boolean }) {
  const { top, day, under } = dayParts(at, timezone);
  return (
    <span className={cn("grid w-15 shrink-0 justify-items-center rounded-2xl py-2 text-center", lit ? "bg-brand-500 text-white" : "bg-brand-500/[.07] dark:bg-brand-500/20")}>
      <span className={cn("text-xs font-semibold", lit ? "text-white/90" : "text-muted-foreground")}>{top}</span>
      <span className={cn("text-[1.6rem] leading-none font-semibold tracking-[-0.05em]", lit ? "text-white" : FIGURE)}>{day}</span>
      <span className={cn("mt-0.5 text-xs", lit ? "text-white/90" : "text-muted-foreground")}>{under}</span>
    </span>
  );
}

/** Who is coming: a face for each yes, a dashed one still to fill. The words beside it say the same. */
export function CrewFaces({ names, open, className }: { names: readonly string[]; open: number; className?: string }) {
  if (!names.length && !open) return null;
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  return (
    <span className={cn("flex shrink-0 items-center", className)} role="img" aria-label={[names.length ? `${names.join(", ")} said yes` : null, open ? `${open} still to find` : null].filter(Boolean).join(". ")}>
      {shown.map((name, i) => (
        <Who key={`${name}-${i}`} name={name} className={cn("size-9 ring-2 ring-white dark:ring-[#1d1a2a] @2xl/main:size-10", i > 0 && "-ml-2")} />
      ))}
      {more > 0 ? <span className="ml-1 text-sm font-semibold text-muted-foreground">+{more}</span> : null}
      {Array.from({ length: Math.min(open, 2) }, (_, i) => (
        <span key={i} className={cn("grid size-9 shrink-0 place-items-center rounded-full border-2 border-dashed border-[#a78bfa] bg-[#f7f3ff] text-brand-500 @2xl/main:size-10 dark:bg-brand-500/15 dark:text-brand-300", (i > 0 || names.length > 0) && "ml-1")}>
          <Plus className="size-3.5" />
        </span>
      ))}
      {open > 2 ? <span className="ml-1 text-sm font-semibold text-muted-foreground">+{open - 2}</span> : null}
    </span>
  );
}

/** One line, whole width, in a list on one box. */
export const listBox = cn("overflow-hidden rounded-3xl", WHITE);
export const listRow = cn("border-t first:border-0", HAIR);

export type PillItem<T extends string> = { id: T; label: string; count?: string | number; hint?: string };
/** A few ways to look at the same list. On a phone they slide sideways. */
export function Pills<T extends string>({ label, items, at, onPick, className }: { label: string; items: readonly PillItem<T>[]; at: T | null; onPick: (id: T) => void; className?: string }) {
  return (
    <div role="tablist" aria-label={label} className={cn("flex w-fit max-w-full gap-1 overflow-x-auto rounded-full bg-[#ece9f6] p-1 [scrollbar-width:none] dark:bg-white/8", className)}>
      {items.map((item) => (
        <OpenButton
          key={item.id}
          role="tab"
          aria-selected={item.id === at}
          title={item.hint}
          onClick={() => onPick(item.id)}
          className={cn("inline-flex min-h-8.5 shrink-0 cursor-pointer items-center rounded-full px-3.5 text-sm font-medium tracking-[-0.01em] pointer-coarse:min-h-10", FOCUS, "focus-visible:-outline-offset-2", item.id === at ? "bg-white text-strong shadow-[0_1px_3px_rgb(33_26_53/.18)] dark:bg-white/18" : "text-[#5b5470] hover:text-strong dark:text-muted-foreground")}
        >
          {item.label}
          {item.count !== undefined ? <span className="ml-1.5 text-xs font-normal tabular-nums">{item.count}</span> : null}
        </OpenButton>
      ))}
    </div>
  );
}

const ROUND = cn("grid size-10 shrink-0 place-items-center rounded-full text-brand-300 pointer-coarse:size-11", PRESS);
/** The rest of what can be done, behind three dots. */
export const MoreMenu = ({ label, actions }: { label: string; actions: MenuAction[] }) => <ActionMenu label={label} actions={actions} className={cn(ROUND, "px-0 hover:text-brand-300 data-[popup-open]:bg-white data-[popup-open]:text-brand-300 dark:data-[popup-open]:bg-white/10")} trigger={<MoreHorizontal aria-hidden className="size-4.5" />} />;

const mainContact = (profile: Profile) => profile.contacts.find((row) => row.roles.includes("primary")) ?? null;
/** Call, text and email, each only when there is a number or an address for it. */
export function Reach({ profile, email = true }: { profile: Profile; email?: boolean }) {
  const primary = mainContact(profile);
  const phone = primary?.phone ?? profile.phone;
  const address = primary?.email ?? profile.email;
  const write = (channel: "sms" | "email") => `${clientPath(profile.id, "conversations")}?channel=${channel}`;
  const say = (verb: string, to: string) => `${verb} ${primary?.name ?? profile.name}, ${to}`;
  return (
    <>
      {phone ? (
        <a href={`tel:${phone}`} aria-label={say("Call", phoneWords(phone))} title={phoneWords(phone)} className={ROUND}>
          <Phone className="size-4.5" aria-hidden />
        </a>
      ) : null}
      {phone ? (
        <Link href={write("sms")} aria-label={say("Text", phoneWords(phone))} title={`Text ${phoneWords(phone)}`} className={ROUND}>
          <ChatIcon className="size-4.5" aria-hidden />
        </Link>
      ) : null}
      {address ? (
        <Link href={write("email")} aria-label={say("Email", address)} title={`Email ${address}`} className={cn(ROUND, email ? "hidden @xl/main:grid" : "", !phone && "grid")}>
          <Mail className="size-4.5" aria-hidden />
        </Link>
      ) : null}
    </>
  );
}

export const placeLine = (profile: Profile): string => {
  const open = profile.properties.filter((row) => row.status === "active");
  if (!open.length) return "No address yet";
  if (open.length > 1) return `${open.length} places`;
  const { name, address } = open[0];
  return name === address.line1 ? `${address.line1}, ${address.city}` : `${name}, ${address.city}`;
};

/** Whose page this is, the way back, and the ways to reach them. On a phone `press` is the first thing behind the three dots. */
export function ClientHead({ profile, back, backLabel, actions, press }: { profile: Profile; back: string; backLabel: string; actions: MenuAction[]; press?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
        <Link href={back} aria-label={backLabel} title={backLabel} className={cn(ROUND, "text-strong")}>
          <ChevronLeft className="size-4.5" aria-hidden />
        </Link>
        <Who name={profile.name} className="hidden size-11 text-[0.95rem] @xl/main:grid" />
        <div className="min-w-0">
          <p className="truncate text-[1.05rem] leading-tight font-semibold tracking-[-0.025em] text-strong">{profile.name}</p>
          <p className="truncate text-sm text-muted-foreground">{placeLine(profile)}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Reach profile={profile} />
        <MoreMenu label="More actions" actions={actions} />
        {press ? <span className="hidden @xl/main:block">{press}</span> : null}
      </div>
    </div>
  );
}

export type DoorId = "visits" | "plan" | "messages" | "papers" | "money" | "home" | "details";
/** Everything else about this client, one press each. */
export function Doors({ profile, at, waiting = 0, narrow, className }: { profile: Profile; at?: DoorId; /** Their messages nobody has answered. */ waiting?: number; /** In the panel beside the list: two rows of four. */ narrow?: boolean; className?: string }) {
  const chat = useContext(ChatContextValue);
  const places = profile.properties.filter((row) => row.status === "active");
  const to = (tab: TabId, query = "") => `${clientPath(profile.id, tab)}${query}`;
  const doors: { id: DoorId | "ask"; label: string; icon: LucideIcon; href?: string }[] = [
    { id: "visits", label: "Visits", icon: CalendarIcon, href: to("services") },
    { id: "plan", label: "Plan", icon: RepeatIcon, href: to("services", "?view=plans") },
    { id: "messages", label: "Messages", icon: ChatIcon, href: to("conversations") },
    { id: "papers", label: "Papers", icon: FilesIcon, href: to("documents") },
    ...(profile.canSeeBilling ? [{ id: "money" as const, label: "Money", icon: CircleDollarSign, href: to("billing") }] : []),
    { id: "home", label: places.length > 1 ? "Places" : places.length === 1 && places[0].kind !== "home" ? "Place" : "Home", icon: HomeLineIcon, href: places.length === 1 ? propertyPath(profile.id, places[0].id) : to("properties") },
    { id: "details", label: "Details", icon: IdCardIcon, href: to("details") },
    ...(chat ? [{ id: "ask" as const, label: "Ask", icon: Sparkles }] : []),
  ];
  const look = (on: boolean) => cn("relative flex min-h-15 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2 text-center text-[0.8rem] leading-tight font-semibold tracking-[-0.01em] text-strong", PRESS, on && "bg-[#ebe3ff] text-[#4a20c8] hover:bg-[#ebe3ff] dark:bg-brand-500/30 dark:text-brand-200 dark:hover:bg-brand-500/30");
  return (
    <nav aria-label="Client sections" style={{ "--doors": doors.length } as React.CSSProperties} className={cn("grid grid-cols-4 gap-2", !narrow && "@2xl/main:[grid-template-columns:repeat(var(--doors),minmax(0,1fr))]", className)}>
      {doors.map(({ id, label, icon: Icon, href }) => {
        const body = (
          <>
            <Icon className="size-5 text-brand-300" aria-hidden />
            {label}
            {id === "messages" && waiting ? (
              <span className="absolute top-1.5 right-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-brand-500 px-1 text-[0.7rem] leading-none font-bold text-white">
                {waiting}
                <span className="sr-only"> to answer</span>
              </span>
            ) : null}
          </>
        );
        return href ? (
          <Link key={id} href={href} aria-current={at === id ? "page" : undefined} className={look(at === id)}>
            {body}
          </Link>
        ) : (
          <OpenButton key={id} onClick={() => chat?.openChat()} title="Opens Chat about this client, with your own permissions." className={look(false)}>
            {body}
          </OpenButton>
        );
      })}
    </nav>
  );
}

/** A page's headline with its presses. */
export function Heading({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className={cn(BIG, "min-w-0 flex-1 basis-52")}>{children}</h1>
      {actions ? <div className="flex max-w-full flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

type Agent = Parameters<typeof AgentAvatar>[0]["agent"];
/** An agent's name as the records keep it, as the portraits are named. */
export const portrait = (agent: string): Agent => (agent === "customer_care" ? "customer-care" : agent) as Agent;
export const AgentFace = ({ agent, size = "md" }: { agent: string; size?: "sm" | "md" }) => <AgentAvatar agent={portrait(agent)} size={size} />;
