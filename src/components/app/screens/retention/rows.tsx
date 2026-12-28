"use client";

/**
 * Retention's pages in small: one row a client, one small press, and the rest of what is known behind it. Every page of the
 * agent is made of these (docs/retention/02-pages.md). Nothing here is a banner or a card to choose from: a row says who and
 * what, a pill narrows the list, and a small link goes to another part.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { Mark } from "@/components/app/sales/look";
import { ChevronDown, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { BasisTag, Flag, plainDates, RETENTION_PATH, StatusPill, type CaseCard, type Signal } from "./shared";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
/** Under 640px a row's facts sit under its words; from there they line up at the right. */
const ACTIONS = "flex shrink-0 items-center gap-1";

/** The page's answer in a short sentence, at working size, with where the reader is above it. */
export function SmallHeadline({ over, title, actions, heading: Title = "h1" }: { over: ReactNode; title: ReactNode; actions?: ReactNode; /** h2 where another title already names the page. */ heading?: "h1" | "h2" }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-muted-foreground">{over}</p>
        <Title className="mt-0.5 font-heading text-[1.35rem] leading-tight font-semibold tracking-[-0.03em] text-balance text-strong @2xl/main:text-2xl">{title}</Title>
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-1.5">{actions}</div> : null}
    </header>
  );
}

export function Rows({ label, children, className }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <ul aria-label={label} className={cn("divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-(--elevation-xs)", className)}>
      {children}
    </ul>
  );
}

/** A part of a page: its name, how many, and its rows. */
export function Part({ title, count, note, children }: { title: string; count?: number; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label={title}>
      <h2 className="text-sm font-semibold text-strong">
        {title}
        {count !== undefined ? <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{count}</span> : null}
      </h2>
      {children}
      {note ? <p className="text-[13px] leading-snug text-muted-foreground">{note}</p> : null}
    </section>
  );
}

/** Nothing here, on one line: what would put something here. */
export function NoneYet({ title, detail, action }: { title: string; detail: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-dashed border-border bg-card px-3.5 py-3">
      <p className="min-w-0 flex-1 basis-64 text-[13px] leading-snug text-muted-foreground">
        <span className="block text-sm font-semibold text-strong">{title}</span>
        {detail}
      </p>
      {action}
    </div>
  );
}

export const isBusiness = (segment: string) => segment === "commercial" || segment === "office" || segment === "str" || segment === "multi_property";
export const ClientMark = ({ name, segment }: { name: string; segment?: string }) => <Mark name={name} segment={segment && isBusiness(segment) ? "commercial" : null} size="sm" className="size-8 text-2xs" />;

/** One client on one line. Pressing the words opens what is behind them; the buttons at the end act. */
export function ClientRow({
  name,
  segment,
  line,
  under,
  meta,
  small,
  late,
  actions,
  onOpen,
  href,
  openLabel,
  children,
}: {
  name: string;
  segment?: string;
  line: ReactNode;
  /** A second quiet line, for a list that needs it. */
  under?: ReactNode;
  /** When it is due, or where it stands. */
  meta?: ReactNode;
  /** What the phone shows in place of `meta`, when a row says less at the end there. */
  small?: ReactNode;
  late?: boolean;
  actions?: ReactNode;
  /** Opens the record. Leave it out where the row unfolds instead (`children`). */
  onOpen?: () => void;
  /** The record's own address: a plain press still opens it here, and the link can be copied or opened in a new tab. */
  href?: string;
  openLabel?: string;
  /** What the row unfolds to. */
  children?: ReactNode;
}) {
  const [unfolded, setUnfolded] = useState(false);
  const words = (
    <>
      <span className="block shrink-0 text-sm font-semibold text-strong">{name}</span>
      <span className="line-clamp-2 min-w-0 text-[13px] leading-snug text-muted-foreground @2xl/main:block @2xl/main:truncate">{line}</span>
      {(small ?? meta) ? <span className={cn("block text-xs @2xl/main:hidden", late ? "font-semibold text-destructive-foreground" : "text-muted-foreground")}>{small ?? meta}</span> : null}
    </>
  );
  const press = onOpen ?? (children ? () => setUnfolded((now) => !now) : undefined);
  const body = "min-w-0 flex-1 text-left @2xl/main:flex @2xl/main:items-baseline @2xl/main:gap-2.5";
  return (
    <li>
      <div className="flex items-center gap-3 px-3.5 py-2">
        <ClientMark name={name} segment={segment} />
        <span className="min-w-0 flex-1">
          {href && onOpen ? (
            <Link
              href={href}
              aria-label={openLabel}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onOpen();
              }}
              className={cn("block w-full rounded-md", body, FOCUS)}
            >
              {words}
            </Link>
          ) : press ? (
            <OpenButton onClick={press} aria-label={openLabel} aria-expanded={onOpen ? undefined : unfolded} className={cn("block w-full rounded-md", body, FOCUS)}>
              {words}
              {onOpen ? null : <ChevronDown aria-hidden className={cn("hidden size-3.5 shrink-0 self-center text-muted-foreground transition-transform motion-reduce:transition-none @2xl/main:block", unfolded && "rotate-180")} />}
            </OpenButton>
          ) : (
            <span className={cn("block", body)}>{words}</span>
          )}
          {under ? <span className="hidden text-xs leading-snug text-muted-foreground @2xl/main:block">{under}</span> : null}
        </span>
        {meta ? <span className={cn("hidden shrink-0 text-xs @2xl/main:block", late ? "font-semibold text-destructive-foreground" : "font-medium text-muted-foreground")}>{meta}</span> : null}
        {actions ? <span className={ACTIONS}>{actions}</span> : null}
      </div>
      {unfolded && children ? <div className="grid gap-2.5 border-t border-line-subtle bg-muted/40 px-3.5 py-3 @2xl/main:pl-14.5">{children}</div> : null}
    </li>
  );
}

/** When a case is due, in words: a guest's arrival first, then who has it, then its deadline. */
export function dueWords(card: Pick<CaseCard, "status" | "dueAt" | "overdue" | "closedAt">, now: number, timezone: string, checkInAt?: number | null): string {
  if (card.status === "closed") return card.closedAt ? `closed ${whenLabel(card.closedAt, now, timezone)}` : "closed";
  if (checkInAt) return `guest arrives ${whenLabel(checkInAt, now, timezone)}`;
  const due = until(card.dueAt, now).text;
  return card.overdue ? `overdue: ${due}` : `due ${due}`;
}

/** What a case says on its line: the customer's own words, else what needs a person, else what is happening or how it ended. */
export const caseLine = (card: Pick<CaseCard, "needs" | "doing" | "outcome"> & { said?: string | null }) => (card.said ? `“${card.said}”` : plainDates(card.needs ?? card.outcome?.words ?? card.doing));

/**
 * A case as a row. Its press is the one step it waits for: taking a serious concern, setting a correction's pay, or reading what
 * needs an approval. Every other case opens. `status` adds where it stands, for a list of more than what needs a person.
 */
export function CaseRow({ card, now, timezone, onOpen, checkInAt, status = false, lead = false }: { card: CaseCard; now: number; timezone: string; onOpen: (id: string) => void; checkInAt?: number | null; status?: boolean; /** The first of a list that waits on a person: its press is the lit one. */ lead?: boolean }) {
  const { companyId, role } = useCompany();
  const takeOver = useMutation(api.retentionAgent.takeOver);
  const { busy, error, run } = useRun();
  const open = () => onOpen(card.caseId);
  const due = dueWords(card, now, timezone, checkInAt);
  const can = card.press === "take" || (card.press === "set_pay" ? role === "owner" : card.press === "approve" && canManage(role));
  const variant = lead ? "primary" : "secondary";
  return (
    <>
      <ClientRow
        name={card.customer}
        segment={card.segment}
        line={caseLine(card)}
        under={status ? [card.kindWords, card.property].filter(Boolean).join(" · ") : null}
        meta={card.held && !status ? `a person has this, ${due}` : due}
        small={status ? `${card.statusWords}, ${due}` : undefined}
        late={card.overdue || Boolean(checkInAt)}
        onOpen={open}
        href={`${RETENTION_PATH}/recovery?case=${card.caseId}`}
        openLabel={`${card.customer}: open the case`}
        actions={
          <>
            {status ? <StatusPill status={card.status} words={card.statusWords} className="hidden @2xl/main:inline-flex" /> : null}
            {can && card.press === "take" ? (
              <Button size="xs" className="h-8" variant={variant} loading={busy} onClick={() => void run(async () => (await takeOver({ companyId, caseId: card.caseId as Id<"retentionCases"> }), open()))}>
                Take over
              </Button>
            ) : (
              <Button size="xs" className="h-8" variant={can ? variant : "secondary"} onClick={open}>
                {can && card.press === "set_pay" ? "Set pay" : can && card.press === "approve" ? "Review" : "Open"}
              </Button>
            )}
          </>
        }
      />
      {error ? (
        <li className="px-3.5 py-2">
          <FormError message={error} />
        </li>
      ) : null}
    </>
  );
}

/** What a record shows that nobody has picked up. The row says it; unfolded, it says where that comes from and what isn't known. */
export function SignalRow({ signal, now, timezone, onOpen }: { signal: Signal; now: number; timezone: string; onOpen: (id: string) => void }) {
  const { companyId, role } = useCompany();
  const toCase = useMutation(api.retentionAgent.caseFromSignal);
  const dismiss = useMutation(api.retentionAgent.dismissSignal);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const [dismissing, setDismissing] = useState(false);
  const id = signal.signalId as Id<"retentionSignals">;
  const manager = canManage(role);
  const nothing = (className?: string) =>
    signal.caseId || !manager ? null : (
      <Button size="xs" variant="ghost" className={cn("h-8", className)} disabled={busy} aria-expanded={dismissing} onClick={() => setDismissing((value) => !value)}>
        Nothing needed
      </Button>
    );
  return (
    <>
      <ClientRow
        name={signal.customer}
        line={signal.kindWords}
        meta={signal.deadlineAt ? `${signal.late ? "deadline passed" : "deadline"} ${whenLabel(signal.deadlineAt, now, timezone)}` : null}
        late={signal.late}
        openLabel={`${signal.customer}, ${signal.kindWords}: what the records show`}
        actions={
          signal.caseId ? (
            <Button size="xs" variant="secondary" className="h-8" onClick={() => onOpen(signal.caseId!)}>
              Open
            </Button>
          ) : manager ? (
            <>
              {nothing("hidden @2xl/main:inline-flex")}
              <Button size="xs" variant="secondary" className="h-8" loading={busy} onClick={() => void run(async () => onOpen((await toCase({ companyId, signalId: id })).caseId))}>
                Follow up
              </Button>
            </>
          ) : null
        }
      >
        <p className="text-sm leading-relaxed text-foreground">{plainDates(signal.what)}</p>
        <p className="flex flex-wrap items-center gap-1.5">
          {signal.priority === "high" ? <Flag tone="warn">High priority</Flag> : null}
          {signal.seen > 1 ? <Flag>Seen {signal.seen} times</Flag> : null}
          <BasisTag basis={signal.basis} />
          {signal.caseStatus ? <Flag>{signal.caseStatus}</Flag> : null}
        </p>
        <dl className="grid gap-x-3 gap-y-1 text-[13px] leading-snug @2xl/main:grid-cols-[8rem_minmax(0,1fr)] [&_dt]:text-muted-foreground [&_dd]:text-strong">
          <dt>Suggested</dt>
          <dd>{signal.suggestedAction}</dd>
          {signal.missing.length ? (
            <>
              <dt>Not known</dt>
              <dd>{signal.missing.join(" ")}</dd>
            </>
          ) : null}
          <dt>From</dt>
          <dd>
            {signal.source.label}, {whenLabel(signal.occurredAt, now, timezone)}. {signal.basisWords}.
          </dd>
          <dt>Affects</dt>
          <dd>
            {signal.affects} · {signal.segmentWords}
          </dd>
        </dl>
        {manager || signal.caseId ? <span className="-ml-2 @2xl/main:hidden">{nothing()}</span> : <p className="text-[13px] text-muted-foreground">An Owner or Manager decides what to do with this.</p>}
      </ClientRow>
      {dismissing || error ? (
        <li className="grid gap-2 px-3.5 py-2.5">
          {dismissing ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (reason.trim()) void run(() => dismiss({ companyId, signalId: id, reason }));
              }}
            >
              <TextInput aria-label={`Why nothing is needed for ${signal.customer}`} placeholder="Why nothing is needed" value={reason} onChange={(event) => setReason(event.target.value)} className="min-w-48 flex-1" />
              <Button type="submit" size="sm" variant="outline" disabled={busy || !reason.trim()}>
                Dismiss
              </Button>
            </form>
          ) : null}
          <FormError message={error} />
        </li>
      ) : null}
    </>
  );
}

export type Filter<T extends string> = { id: T; label: string; count: number };
/** Small pills that narrow one list. On a phone they are one line that scrolls sideways. */
export function Pills<T extends string>({ label, options, value, onChange }: { label: string; options: readonly Filter<T>[]; value: T; onChange: (next: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1.5 overflow-x-auto p-0.5 -m-0.5 [scrollbar-width:none] @2xl/main:flex-wrap @2xl/main:overflow-visible">
      {options.map((option) => (
        <OpenButton
          key={option.id}
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={cn(SMALL, value === option.id ? "border-brand-500 bg-brand-soft text-(--state-selected-ink)" : "border-border bg-card text-strong hover:border-brand-500/45")}
        >
          {option.label}
          <span className="font-medium tabular-nums opacity-75">{option.count}</span>
        </OpenButton>
      ))}
    </div>
  );
}
const SMALL = cn("relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:inset-x-0", FOCUS);

export type SmallLink = { icon: LucideIcon; label: string; note?: string | null; /** Something behind it needs a person. */ flag?: boolean; href?: string; onPress?: () => void; expanded?: boolean };
/** The ways to everything else, as small links on a line or two. Each says what is behind it right now. */
export function SmallLinks({ label, links }: { label: string; links: readonly SmallLink[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1.5">
      {links.map(({ icon: Icon, label: name, note, flag, href, onPress, expanded }) => {
        const className = cn(SMALL, "bg-card font-medium text-strong hover:border-brand-500/45", expanded ? "border-brand-500" : "border-border");
        const body = (
          <>
            <Icon aria-hidden className="size-3.5 text-brand-300" />
            {name}
            {note ? <span className={flag ? "font-semibold text-warning-foreground" : "font-normal text-muted-foreground"}>{note}</span> : null}
          </>
        );
        return href ? (
          <Link key={name} href={href} className={className}>
            {body}
          </Link>
        ) : (
          <OpenButton key={name} onClick={onPress} aria-expanded={expanded} className={className}>
            {body}
          </OpenButton>
        );
      })}
    </nav>
  );
}

/** A part that is closed until it is wanted: one line that says what it holds. */
export function Fold({ title, note, children, open = false }: { title: string; note?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group border-t border-border">
      <summary className={cn("flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-2 text-sm sm:px-6 [&::-webkit-details-marker]:hidden hover:bg-muted/50", FOCUS)}>
        <span className="font-semibold text-strong">{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-[13px] text-muted-foreground">{note}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="grid gap-3 px-5 pt-1 pb-4 sm:px-6">{children}</div>
    </details>
  );
}
