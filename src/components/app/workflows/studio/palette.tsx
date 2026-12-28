"use client";

/** The Add step drawer: everything a workflow can do, searched, with why something can't be used for this record. */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { Split, CheckCircle2, Clock, Lock, MessageSquareText, Search, Sparkles, User } from "@/components/icons";
import { PALETTE_GROUPS, searchPalette, type PaletteItem } from "@/lib/app/studio/palette";
import { cn } from "@/lib/utils";

import { STEP_DRAG } from "./drag";

const ICON = { message: MessageSquareText, wait: Clock, branch: Split, person: User, agent: Sparkles, dispatch: Sparkles, end: CheckCircle2 } as const;

export function StepPalette({ items, onPick, place, focus = false, draggable = false }: { items: readonly PaletteItem[]; onPick: (item: PaletteItem) => void; /** Where the step will go, in words. */ place: string; focus?: boolean; draggable?: boolean }) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) search.current?.focus();
  }, [focus, place]);
  const found = useMemo(() => searchPalette(items, query), [items, query]);
  const groups = PALETTE_GROUPS.map((group) => ({ group, rows: found.filter((item) => item.group === group) })).filter((row) => row.rows.length);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid gap-2 px-3 pt-1 pb-3">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {place}
        </p>
        <label className="relative block">
          <span className="sr-only">Search steps</span>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input ref={search} type="search" value={query} maxLength={60} onChange={(event) => setQuery(event.target.value)} placeholder="Search steps" className="h-9 w-full rounded-lg border border-field bg-(--field-bg) pr-3 pl-9 text-base text-strong placeholder:text-placeholder focus-visible:border-brand-500 focus-visible:ring-[3px] focus-visible:ring-brand-500/20 focus-visible:outline-none sm:text-sm" />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
        {groups.length ? (
          groups.map(({ group, rows }) => (
            <section key={group} aria-label={group} className="mb-3 grid gap-1">
              <h3 className="px-1 text-xs font-medium text-muted-foreground">{group}</h3>
              <ul className="grid gap-1">
                {rows.map((item) => (
                  <Row key={item.key} item={item} onPick={onPick} draggable={draggable} />
                ))}
              </ul>
            </section>
          ))
        ) : (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">No step matches “{query}”.</p>
        )}
      </div>
    </div>
  );
}

function Row({ item, onPick, draggable }: { item: PaletteItem; onPick: (item: PaletteItem) => void; draggable: boolean }) {
  const Icon = item.blocked ? Lock : ICON[item.icon];
  const inside = (
    <>
      <span aria-hidden className={cn("mt-px grid size-7 shrink-0 place-items-center rounded-md", item.blocked ? "bg-muted text-muted-foreground" : "bg-brand-subtle text-brand-500 dark:text-brand-300")}>
        <Icon className="size-3.5" />
      </span>
      <span className="grid min-w-0 gap-px">
        <span className={cn("text-[13px] leading-5 font-medium", item.blocked ? "text-muted-foreground" : "text-strong")}>
          {item.label}
          {item.by ? <span className="font-normal text-muted-foreground"> · {item.by}</span> : null}
        </span>
        <span className="text-xs leading-4 text-muted-foreground">{item.blocked ?? item.detail}</span>
        {item.note ? <span className="text-xs leading-4 text-warning-foreground">{item.note}</span> : null}
      </span>
    </>
  );
  if (item.blocked) {
    return (
      <li className="flex gap-2 rounded-lg px-1.5 py-1.5">
        {inside}
      </li>
    );
  }
  return (
    <li className="grid">
      <button
        type="button"
        draggable={draggable}
        onDragStart={(event) => {
          event.dataTransfer.setData(STEP_DRAG, item.key);
          event.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => onPick(item)}
        className={cn("flex cursor-pointer gap-2 rounded-lg border border-transparent px-1.5 py-1.5 text-left transition-colors hover:border-brand-soft hover:bg-brand-subtle focus-visible:outline-2 focus-visible:outline-brand-500", draggable && "active:cursor-grabbing")}
      >
        {inside}
      </button>
      {item.note && item.href ? (
        <Link href={item.href} className="ms-10 pb-1 text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
          See to it
        </Link>
      ) : null}
    </li>
  );
}
