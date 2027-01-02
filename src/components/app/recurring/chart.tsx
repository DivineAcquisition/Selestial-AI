"use client";

/**
 * What came in and what is expected, drawn apart: a solid bar is money that arrived, a dashed one is an estimate. One scale, one
 * color, and every figure again in a table for whoever can't use the picture.
 */
import Link from "next/link";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useId, useRef, useState } from "react";

import { Figure, Small } from "@/components/app/clients/look";
import { usd, usdShort } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import type { api } from "../../../../convex/_generated/api";
import { textLink } from "./frame";

type Data = FunctionReturnType<typeof api.recurringMoney.series>;
const H = 190;
const PAD = { top: 10, right: 6, bottom: 24, left: 48 };
const short = (day: string, year = false) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", ...(year ? {} : { day: "numeric" }), timeZone: "UTC" });
const nice = (value: number) => {
  if (value <= 0) return 10_000;
  const exp = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * exp >= value / 4)! * exp;
  return Math.ceil(value / step) * step;
};

export function MoneyChart({ data, href }: { data: Data; timezone: string; href: string }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry!.contentRect.width))));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  const byMonth = data.past.length >= 11;
  // Two or three buckets ahead are enough to read a direction. The rest is in the figure beside it.
  const ahead = data.ahead.slice(0, Math.max(2, Math.round(data.past.length / 3)));
  const bars = [...data.past.map((row) => ({ from: row.from, to: row.to, cents: row.net, kind: "in" as const, known: row.known })), ...ahead.map((row) => ({ from: row.from, to: row.to, cents: row.expectedCents, kind: "expected" as const, known: true }))];
  const max = nice(Math.max(...bars.map((bar) => bar.cents), 0));
  const plot = { w: width - PAD.left - PAD.right, h: H - PAD.top - PAD.bottom };
  const band = plot.w / bars.length;
  const y = (cents: number) => PAD.top + plot.h - (Math.max(0, cents) / max) * plot.h;
  const every = Math.ceil(46 / band);
  const change = data.before.known && data.before.net > 0 ? Math.round(((data.total.net - data.before.net) / data.before.net) * 100) : null;
  const active = at === null ? null : bars[at];
  const names = (bar: { from: string; to: string }) => (byMonth ? short(bar.from, true) : bar.from === bar.to ? short(bar.from) : `${short(bar.from)} to ${short(bar.to)}`);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div>
          <Figure>{data.total.known ? usd(data.total.net) : "—"}</Figure>
          <Small>
            {data.total.known ? (
              <>
                received{data.total.refunded ? `, after ${usd(data.total.refunded)} given back` : ""}
                {change !== null ? `. ${change === 0 ? "The same as" : `${Math.abs(change)}% ${change > 0 ? "more" : "less"} than`} the time before` : ""}
              </>
            ) : (
              "Adding up the days. This takes a minute the first time."
            )}
          </Small>
        </div>
        <Small className="@md/main:ml-auto @md/main:text-right">
          <span className="font-semibold text-strong tabular-nums">{usd(data.expectedCents)}</span> expected next from plans running now
        </Small>
      </div>
      {data.total.known && !bars.some((bar) => bar.cents > 0) ? <Small>No payments from repeating clients yet. They show here as they come in.</Small> : null}
      <div ref={box} hidden={data.total.known && !bars.some((bar) => bar.cents > 0)} className="relative [--bar:var(--color-brand-500)] dark:[--bar:var(--color-brand-600)]">
        <svg viewBox={`0 0 ${width} ${H}`} className="h-auto w-full" role="img" aria-labelledby={id} onMouseLeave={() => setAt(null)}>
          <title id={id}>Money received from repeating clients, and what is expected next. The same figures are in the table below.</title>
          {[0, max / 2, max].map((tick) => (
            <g key={tick}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-border" />
              <text x={PAD.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-2xs tabular-nums">
                {usdShort(tick)}
              </text>
            </g>
          ))}
          {bars.map((bar, i) => {
            const w = Math.max(4, Math.min(30, band - 8));
            const x = PAD.left + band * i + (band - w) / 2;
            const top = Math.min(y(bar.cents), y(0) - (bar.cents > 0 ? 2 : 0));
            return (
              <g key={bar.from} onMouseEnter={() => setAt(i)}>
                <rect x={PAD.left + band * i} y={PAD.top} width={band} height={plot.h} fill="transparent" />
                {bar.cents > 0 ? <rect x={x} y={top} width={w} height={y(0) - top} rx={4} fill={bar.kind === "in" ? "var(--bar)" : "color-mix(in oklab, var(--bar) 12%, transparent)"} {...(bar.kind === "expected" ? { stroke: "var(--bar)", strokeDasharray: "4 3", strokeWidth: 1.5 } : {})} /> : null}
                {i % every === 0 ? (
                  <text x={PAD.left + band * i + band / 2} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-2xs">
                    {short(bar.from, byMonth)}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        {active ? (
          <div role="presentation" className="pointer-events-none absolute top-0 rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-lg" style={{ left: Math.min(Math.max(0, PAD.left + band * at! - 40), width - 190) }}>
            <span className="block text-muted-foreground">{names(active)}</span>
            <span className="font-semibold text-strong tabular-nums">{active.known ? usd(active.cents) : "Not added up yet"}</span> {active.kind === "in" ? "received" : "expected"}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-brand-500 dark:bg-brand-600" /> Received
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px] border-[1.5px] border-dashed border-brand-500 bg-brand-500/10 dark:border-brand-600 dark:bg-brand-600/10" /> Expected
        </span>
        <Link href={href} className={cn("ml-auto", textLink)}>
          See the payments
        </Link>
      </div>
      <details className="text-sm">
        <summary className={cn("w-fit cursor-pointer", textLink)}>Show as a table</summary>
        <table className="mt-2 w-full text-left tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">When</th>
              <th className="py-1 text-right font-medium">Received</th>
              <th className="py-1 text-right font-medium">Given back</th>
              <th className="py-1 text-right font-medium">Expected</th>
            </tr>
          </thead>
          <tbody>
            {data.past.map((row) => (
              <tr key={row.from} className="border-t border-border">
                <th scope="row" className="py-1 font-normal">
                  {names(row)}
                </th>
                <td className="text-right">{row.known ? usd(row.collected) : "—"}</td>
                <td className="text-right">{row.known ? usd(row.refunded) : "—"}</td>
                <td />
              </tr>
            ))}
            {ahead.map((row) => (
              <tr key={row.from} className="border-t border-border">
                <th scope="row" className="py-1 font-normal">
                  {names(row)}
                </th>
                <td />
                <td />
                <td className="text-right">{usd(row.expectedCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
