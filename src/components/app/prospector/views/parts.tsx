"use client";

/**
 * The parts of Prospector's five views (docs/prospector/08-five-views.md): one row, one bookmark, one way to say there is nothing, and the
 * one place a price is agreed to. Every view uses these, so a business reads the same wherever it is met.
 */
import { useMutation } from "convex/react";
import { useId, useState, type ReactNode } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { FormError, useRun } from "@/components/app/form";
import { mayManageWhole, useCompany } from "@/components/app/company";
import { Modal } from "@/components/app/modal";
import { OpenButton } from "@/components/app/open-button";
import { AlertTriangle, Bookmark, Check, ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { BuildingThumb } from "../look";

export const LIST = "divide-y divide-border overflow-hidden rounded-3xl white-box";

/** Whether this person may change Prospector's work: an Owner or manager of the whole company who does day-to-day work. Convex decides again. */
export function useManages(): boolean {
  return mayManageWhole(useCompany());
}

/** What kind of evidence there is, in words first: an open bid is the only green one, a day to check the only one that asks. */
export function Evidence({ tone = "signal", children }: { tone?: "bid" | "signal" | "check" | "quiet"; children: ReactNode }) {
  return (
    <span className={cn("inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-none font-medium", tone === "quiet" ? "bg-muted text-muted-foreground" : "bg-brand-soft text-state-selected-ink")}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone === "bid" ? "bg-success" : tone === "check" ? "bg-warning" : tone === "signal" ? "bg-brand-500" : "bg-muted-foreground/60")} />
      <span className="truncate">{children}</span>
    </span>
  );
}

/** The bookmark on a row or in the inspector. Free, and undone by pressing it again. */
export function SaveButton({ name, saved, busy, onPress, words }: { name: string; saved: boolean; busy?: boolean; onPress: () => void; /** Say it in words too, where there is room. */ words?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={saved ? `Saved: ${name}. Take the mark off` : `Save ${name} to Accounts. Free`}
      disabled={busy}
      onClick={onPress}
      className={cn("inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-default disabled:opacity-60", words ? "border border-control bg-card px-3.5 text-strong hover:bg-state-hover" : "min-w-11 text-muted-foreground hover:bg-state-hover hover:text-strong", saved && "text-brand-300")}
    >
      <Bookmark aria-hidden weight={saved ? "fill" : "regular"} className={cn("size-5", saved && "text-brand-500 dark:text-brand-300")} />
      {words ? (saved ? "Saved" : "Save, free") : null}
    </button>
  );
}

/** One line of a list. The whole line opens its record; what stands at its end is a press of its own. */
export function ListRow({ id, open, segment, title, detail, place, badge, end, onOpen }: { id: string; open: boolean; segment: string | null; title: ReactNode; detail?: ReactNode; place?: ReactNode; badge?: ReactNode; end?: ReactNode; onOpen: () => void }) {
  return (
    <li data-list-row className={cn("relative flex min-w-0 items-center", open && "bg-brand-500/[.06] dark:bg-brand-500/15")}>
      {open ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-brand-500" /> : null}
      <OpenButton data-record={id} aria-current={open || undefined} onClick={onOpen} className="group flex min-h-16 min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pr-2 pl-4 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:gap-4 sm:pl-5">
        <BuildingThumb target={segment} />
        <span className="grid min-w-0 flex-1 gap-x-4 gap-y-1 @2xl/list:grid-cols-[minmax(0,1.35fr)_minmax(0,.8fr)_minmax(0,.8fr)] @2xl/list:items-center">
          <span className="min-w-0">
            <span className="line-clamp-2 text-[0.95rem] leading-tight font-semibold tracking-[-0.015em] text-strong [overflow-wrap:anywhere]">{title}</span>
            {detail ? <span className="mt-0.5 block truncate text-sm text-muted-foreground">{detail}</span> : null}
          </span>
          <span className="block min-w-0 truncate text-sm text-muted-foreground @2xl/list:text-foreground">{place}</span>
          <span className="min-w-0 empty:hidden">{badge}</span>
        </span>
      </OpenButton>
      {end ? <span className="shrink-0 pr-2 sm:pr-3">{end}</span> : <ChevronRight aria-hidden className="mr-4 size-4 shrink-0 text-muted-foreground" />}
    </li>
  );
}

export function RowsWaiting({ label }: { label: string }) {
  return (
    <div aria-busy="true" aria-label={label} className={LIST}>
      {Array.from({ length: 7 }, (_, index) => (
        <div key={index} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="size-9 rounded-[0.7rem]" />
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="ml-auto h-4 w-1/5" />
        </div>
      ))}
    </div>
  );
}

/** Nothing here: why, and what to do about it. */
export function Nothing({ title, words, children }: { title: string; words: string; children?: ReactNode }) {
  return (
    <div data-testid="nothing-here">
      <EmptyState title={title} detail={words} action={children} className="rounded-3xl py-10" />
    </div>
  );
}

/** A label and what is known. What the source didn't say is said to be missing, never left out. */
export function Facts({ rows }: { rows: { label: string; value: ReactNode | null }[] }) {
  return (
    <dl className="divide-y divide-border text-sm">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
          <dd className={cn("min-w-0 text-right [overflow-wrap:anywhere]", row.value === null ? "text-muted-foreground" : "font-medium text-strong")}>{row.value ?? "Not stated"}</dd>
        </div>
      ))}
    </dl>
  );
}

export type Price = { credits: number; parts: { words: string; credits: number }[]; cap: number; left: string; together: boolean; starts: boolean; check: string | null };
export const upTo = (credits: number) => `up to ${credits} credit${credits === 1 ? "" : "s"}`;

/**
 * The one place a contact lookup is agreed to: who it is for, the most it can use, what is left after, and that finding nobody costs
 * nothing. The press names the price. One opening is one request, however often it is pressed.
 */
export function FindContact({ organizationId, name, price, label = "Find contact" }: { organizationId: Id<"prospectorOrganizations">; name: string; price: Price; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" size="lg" className="min-h-11 w-full justify-center" onClick={() => setOpen(true)}>
        {label}
        <span aria-hidden className="mx-1 h-4 w-px bg-white/40" />
        <span className="text-sm font-medium">{upTo(price.credits)}</span>
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Find a contact at ${name}`}>
        <Agree organizationId={organizationId} price={price} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

function Agree({ organizationId, price, onDone }: { organizationId: Id<"prospectorOrganizations">; price: Price; onDone: () => void }) {
  const { companyId } = useCompany();
  const find = useMutation(api.prospectorDiscover.findContact);
  const { busy, error, run } = useRun();
  // Kept for as long as this is open, so a press that is sent twice is still one lookup.
  const request = useId();
  const [requestId] = useState(() => `${request}:${crypto.randomUUID()}`);
  return (
    <div className="grid gap-4">
      <ul className="divide-y divide-border rounded-2xl white-box px-4 text-sm">
        {price.parts.map((part) => (
          <li key={part.words} className="flex justify-between gap-4 py-2.5">
            <span>{part.words}</span>
            <span className="tabular-nums">{upTo(part.credits)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-4 py-2.5 font-semibold text-strong">
          <span>At most</span>
          <span className="tabular-nums">{price.credits} credits</span>
        </li>
      </ul>
      <p className="text-sm text-muted-foreground">
        {price.left}. {price.together ? "If nobody is found, or their address is no good, nothing is charged." : "If nobody is found, or their address can’t be checked, that step isn’t charged."} Nobody is written to.
      </p>
      {price.check ? (
        <p className="flex items-start gap-2 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm text-strong">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-300" />
          <span>{price.check}</span>
        </p>
      ) : null}
      {price.starts ? (
        <p className="flex items-start gap-2 rounded-2xl bg-brand-500/[.07] px-4 py-3 text-sm text-strong dark:bg-brand-500/20">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
          <span>This is Prospector’s first paid step, so it also turns Prospector on with a limit of {price.cap.toLocaleString()} credits a month. You can change that in its Playbook.</span>
        </p>
      ) : null}
      <FormError message={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" className="min-h-11" onClick={onDone}>
          Not now
        </Button>
        <Button
          variant="primary"
          className="min-h-11"
          loading={busy}
          onClick={() =>
            void run(async () => {
              await find({ companyId, organizationId, credits: price.credits, requestId });
              onDone();
            })
          }
        >
          Find contact for {upTo(price.credits)}
        </Button>
      </div>
    </div>
  );
}
