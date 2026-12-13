"use client";

import Link from "next/link";
import { useState } from "react";

import { ChevronRight, X } from "@/components/icons";
import { ObjectiveCard } from "@/components/app/objectives/plan-card";
import { PlanCard, PlanWorkspace } from "@/components/app/plans/plan-workspace";
import { cn } from "@/lib/utils";

/** What a tool shows beside its result (convex/agents/runtime/tool.ts Display), with pictures as addresses. */
export type ShownItem =
  | { kind: "records"; title?: string; items: { title: string; subtitle?: string; badge?: string; href?: string }[] }
  | { kind: "stats"; title?: string; items: { label: string; value: string }[] }
  | { kind: "chart"; title: string; unit?: string; points: { label: string; value: number }[] }
  | { kind: "images"; title?: string; urls: string[] }
  | { kind: "plan"; planId: string }
  | { kind: "objective"; objectiveId: string; revision: number };

const caption = "mb-1.5 text-[11px] font-semibold tracking-[0.12em] text-muted-foreground uppercase";

function Records({ item }: { item: Extract<ShownItem, { kind: "records" }> }) {
  return (
    <div>
      {item.title ? <p className={caption}>{item.title}</p> : null}
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {item.items.map((row, index) => {
          const body = (
            <>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-500/15 text-xs font-semibold text-brand-300">{row.title.trim().charAt(0).toUpperCase() || "•"}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-strong">{row.title}</span>
                {row.subtitle ? <span className="block truncate text-xs text-muted-foreground">{row.subtitle}</span> : null}
              </span>
              {row.badge ? <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{row.badge}</span> : null}
              {row.href ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : null}
            </>
          );
          const look = "flex items-center gap-2.5 rounded-xl border border-border bg-background/40 px-2.5 py-2";
          return (
            <li key={index} className="live-enter" style={{ animationDelay: `${index * 40}ms` }}>
              {row.href ? (
                <Link href={row.href} className={cn(look, "transition-colors hover:border-brand-500/50 hover:bg-brand-500/5 focus-visible:outline-2 focus-visible:outline-brand-500")}>
                  {body}
                </Link>
              ) : (
                <div className={look}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Stats({ item }: { item: Extract<ShownItem, { kind: "stats" }> }) {
  return (
    <div>
      {item.title ? <p className={caption}>{item.title}</p> : null}
      <dl className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {item.items.map((row, index) => (
          <div key={index} className="rounded-xl border border-border bg-background/40 px-3 py-2">
            <dt className="text-[11px] text-muted-foreground">{row.label}</dt>
            <dd className="mt-0.5 font-heading text-lg tracking-tight text-strong tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A small bar chart: one series, labelled bars, the value on hover and in the accessible table. */
function Chart({ item }: { item: Extract<ShownItem, { kind: "chart" }> }) {
  const max = Math.max(1, ...item.points.map((point) => point.value));
  const unit = item.unit ? (item.unit === "%" ? "%" : ` ${item.unit}`) : "";
  return (
    <figure>
      <figcaption className={caption}>{item.title}</figcaption>
      <div className="rounded-xl border border-border bg-background/40 px-3 pt-3 pb-2" aria-hidden>
        <div className="flex h-28 items-end gap-1.5">
          {item.points.map((point, index) => (
            <div key={index} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <span className="text-[10px] text-muted-foreground tabular-nums opacity-0 transition-opacity group-hover:opacity-100">
                {point.value}
                {unit}
              </span>
              <span className="agent-bar w-full max-w-8 rounded-t-md bg-gradient-to-t from-brand-600 to-brand-300" style={{ height: `${Math.max(4, (point.value / max) * 100)}%`, animationDelay: `${index * 50}ms` }} />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-1.5 border-t border-border pt-1.5">
          {item.points.map((point, index) => (
            <span key={index} className="min-w-0 flex-1 truncate text-center text-[10px] text-muted-foreground">
              {point.label}
            </span>
          ))}
        </div>
      </div>
      <table className="sr-only">
        <tbody>
          {item.points.map((point, index) => (
            <tr key={index}>
              <th>{point.label}</th>
              <td>
                {point.value}
                {unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function Images({ item }: { item: Extract<ShownItem, { kind: "images" }> }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div>
      {item.title ? <p className={caption}>{item.title}</p> : null}
      <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
        {item.urls.map((url, index) => (
          <li key={url} className="live-enter" style={{ animationDelay: `${index * 40}ms` }}>
            <button type="button" onClick={() => setOpen(index)} className="block aspect-square w-full overflow-hidden rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`Open picture ${index + 1} of ${item.urls.length}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage address, not a static asset */}
              <img src={url} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 hover:scale-105" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null ? <Lightbox urls={item.urls} index={open} onIndex={setOpen} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

export function Lightbox({ urls, index, onIndex, onClose }: { urls: string[]; index: number; onIndex: (index: number) => void; onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Picture"
      tabIndex={-1}
      ref={(node) => node?.focus()}
      className="live-enter fixed inset-0 z-modal flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
        if (event.key === "ArrowRight") onIndex((index + 1) % urls.length);
        if (event.key === "ArrowLeft") onIndex((index - 1 + urls.length) % urls.length);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage address */}
      <img src={urls[index]} alt={`Picture ${index + 1} of ${urls.length}`} className="max-h-[85dvh] max-w-full rounded-xl object-contain shadow-2xl" onClick={(event) => event.stopPropagation()} />
      <button type="button" onClick={onClose} aria-label="Close" className="absolute top-4 right-4 inline-flex size-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20">
        <X className="size-5" aria-hidden />
      </button>
      {urls.length > 1 ? <p className="absolute bottom-4 text-xs text-white/70">{index + 1} / {urls.length} · arrow keys to move</p> : null}
    </div>
  );
}

/**
 * A configuration plan the agent prepared. It opens in a sheet over the right edge (the whole screen on a phone),
 * where the person reviews it and approves the steps they choose.
 */
function PlanItem({ planId }: { planId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PlanCard planId={planId} onOpen={() => setOpen(true)} />
      {open ? (
        <div
          className="fixed inset-0 z-modal flex sm:inset-y-0 sm:left-auto sm:w-[min(36rem,100vw)] sm:border-l sm:border-border sm:shadow-2xl"
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
          }}
        >
          <div className="flex min-h-0 w-full flex-col">
            <PlanWorkspace planId={planId} onClose={() => setOpen(false)} />
          </div>
        </div>
      ) : null}
    </>
  );
}

export function Shown({ items }: { items: ShownItem[] }) {
  if (!items.length) return null;
  return (
    <div className="grid gap-3">
      {items.map((item, index) => {
        if (item.kind === "records") return <Records key={index} item={item} />;
        if (item.kind === "stats") return <Stats key={index} item={item} />;
        if (item.kind === "chart") return <Chart key={index} item={item} />;
        if (item.kind === "plan") return <PlanItem key={index} planId={item.planId} />;
        if (item.kind === "objective") return <ObjectiveCard key={index} objectiveId={item.objectiveId} revision={item.revision} />;
        return <Images key={index} item={item} />;
      })}
    </div>
  );
}
