"use client";

/**
 * How Prospector's pages look (docs/prospector/06-calls-and-visits.md): a drawn building for each kind of business, one
 * colour for each way of reaching it, a sketch of a trip's stops, and the street outside a door. The buildings are
 * drawings of a kind of place, never presented as a picture of the business itself.
 */
import type { ReactNode } from "react";

import { Footprints, Mail, Phone, type LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export type Kind = "office" | "dental" | "gym" | "law" | "care" | "shop" | "hotel" | "homes" | "warehouse";

const KIND: Record<string, Kind> = {
  office: "office",
  coworking: "office",
  property_management: "office",
  medical: "dental",
  dental: "dental",
  fitness: "gym",
  worship: "law",
  education: "care",
  childcare: "care",
  retail: "shop",
  restaurant: "shop",
  hospitality: "hotel",
  multifamily: "homes",
  vacation_rental: "homes",
  warehouse: "warehouse",
  industrial: "warehouse",
  dealership: "warehouse",
};
/** The drawing for a kind of business. One from the company's own list may have no kind: an office building stands in. */
export const kindOf = (target: string | null | undefined): Kind => KIND[target ?? ""] ?? "office";

const GROUND: Record<Kind, string> = {
  office: "bg-[#e6ddff] dark:bg-[#2c2153]",
  dental: "bg-[#d3f3e6] dark:bg-[#12392f]",
  gym: "bg-[#d8e9ff] dark:bg-[#182f52]",
  law: "bg-[#ffecc6] dark:bg-[#3e2f14]",
  care: "bg-[#ffdcea] dark:bg-[#451f33]",
  shop: "bg-[#ffdfd8] dark:bg-[#47231c]",
  hotel: "bg-[#d2f1f3] dark:bg-[#133a40]",
  homes: "bg-[#ffe5cc] dark:bg-[#43290f]",
  warehouse: "bg-[#dee3fb] dark:bg-[#222a52]",
};

export function Building({ target, className }: { target: string | null | undefined; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small drawing, sized by the box
    <img src={`/art/buildings/${kindOf(target)}.svg`} alt="" className={cn("block w-auto max-w-full object-contain object-bottom", className)} loading="lazy" />
  );
}

const THUMB = { sm: "size-11 rounded-xl", md: "size-14 rounded-2xl", lg: "size-16 rounded-[1.15rem] sm:size-[4.5rem]" } as const;
export function BuildingThumb({ target, size = "md", className }: { target: string | null | undefined; size?: keyof typeof THUMB; className?: string }) {
  return (
    <span aria-hidden className={cn("flex shrink-0 items-end justify-center overflow-hidden", GROUND[kindOf(target)], THUMB[size], className)}>
      <Building target={target} className="h-[88%]" />
    </span>
  );
}

/** The building on its own ground, for the top of a card. */
export function BuildingScene({ target, children, className }: { target: string | null | undefined; children?: ReactNode; className?: string }) {
  return (
    <span className={cn("relative flex items-end justify-center overflow-hidden", GROUND[kindOf(target)], className)}>
      <Building target={target} className="h-[84%]" />
      {children}
    </span>
  );
}

/** A few buildings side by side, for a group of businesses. */
export function BuildingRow({ targets, className }: { targets: readonly (string | null | undefined)[]; className?: string }) {
  const kinds = [...new Map(targets.map((target) => [kindOf(target), target])).values()].slice(0, 4);
  return (
    <span aria-hidden className={cn("flex shrink-0", className)}>
      {kinds.map((target, i) => (
        <BuildingThumb key={kindOf(target)} target={target} className={cn("ring-4 ring-card", i > 0 && "-ml-5", i > 1 && "max-sm:hidden")} />
      ))}
    </span>
  );
}

// ── The three ways ──────────────────────────────────────────────────────────────────────

export type Way = "email" | "call" | "visit";
/** Dark enough under the words for white; the bright colour sits behind the drawing. */
export const WAY: Record<Way, { label: string; icon: LucideIcon; paint: string; ink: string; solid: string; soft: string }> = {
  email: { label: "Email", icon: Mail, paint: "radial-gradient(62% 62% at 84% 80%, #a688ff, transparent 74%), linear-gradient(150deg,#6d42ee,#4419b4)", ink: "text-[#4a22be]", solid: "#6838ef", soft: "bg-brand-soft text-brand-300" },
  call: { label: "Call", icon: Phone, paint: "radial-gradient(62% 62% at 84% 78%, #3cc698, transparent 74%), linear-gradient(150deg,#147d5e,#0b6049)", ink: "text-[#0a6048]", solid: "#147d5e", soft: "bg-[#d3f3e6] text-[#0a6048] dark:bg-[#12392f] dark:text-[#8be8c8]" },
  visit: { label: "Visit", icon: Footprints, paint: "radial-gradient(62% 62% at 84% 80%, #7cc0ff, transparent 74%), linear-gradient(150deg,#2c6fd6,#17479b)", ink: "text-[#1b4d9f]", solid: "#2563c9", soft: "bg-[#d8e9ff] text-[#1b4d9f] dark:bg-[#182f52] dark:text-[#a9d0ff]" },
};

export function WayPanel({ way, children, className, label }: { way: Way; children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} data-way={way} className={cn("relative isolate overflow-hidden rounded-[1.75rem] text-white shadow-[0_28px_44px_-34px_rgb(20_10_60/.85)]", className)} style={{ background: WAY[way].paint }}>
      {children}
    </section>
  );
}

/** The white press on a coloured panel. */
export const onWay = (way: Way) => cn("inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-white px-5 text-base font-semibold transition-[transform,background-color] hover:bg-white/90 active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60 motion-reduce:transition-none", WAY[way].ink);
/** The one press in the way's own colour, on the page. */
export const wayPress = "inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-5 text-base font-semibold text-white transition-[transform,filter] hover:brightness-110 active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-60 motion-reduce:transition-none";
export const wayPaint = (way: Way) => ({ background: way === "email" ? "linear-gradient(150deg,#7347f0,#5023c8)" : way === "call" ? "linear-gradient(150deg,#168564,#0c6049)" : "linear-gradient(150deg,#2f74dc,#1b51aa)" });

// ── A trip, sketched ─────────────────────────────────────────────────────────────────────

const W = 640;
const H = 520;
const PAD = { x: 74, top: 108, bottom: 54 };

export type Pin = { id: string; point: { lat: number; lng: number } };

/** Places the stops as they lie from one another, north up. Pure, so it is tested. */
export function layOut(pins: readonly Pin[]): { id: string; x: number; y: number }[] {
  if (!pins.length) return [];
  const mid = pins.reduce((sum, pin) => sum + pin.point.lat, 0) / pins.length;
  const flat = pins.map((pin) => ({ id: pin.id, x: pin.point.lng * Math.cos((mid * Math.PI) / 180), y: -pin.point.lat }));
  const [minX, maxX] = [Math.min(...flat.map((p) => p.x)), Math.max(...flat.map((p) => p.x))];
  const [minY, maxY] = [Math.min(...flat.map((p) => p.y)), Math.max(...flat.map((p) => p.y))];
  const room = { w: W - PAD.x * 2, h: H - PAD.top - PAD.bottom };
  const scale = Math.min(maxX > minX ? room.w / (maxX - minX) : Infinity, maxY > minY ? room.h / (maxY - minY) : Infinity);
  const k = Number.isFinite(scale) ? scale : 0;
  const offX = PAD.x + (room.w - (maxX - minX) * k) / 2;
  const offY = PAD.top + (room.h - (maxY - minY) * k) / 2;
  return flat.map((p) => ({ id: p.id, x: Math.round(offX + (p.x - minX) * k), y: Math.round(offY + (p.y - minY) * k) }));
}

/** Streets for the sketch: one through every stop, and evenly between them. */
const streets = (at: number[], size: number) => {
  const own = [...new Set(at)];
  const even = Array.from({ length: Math.ceil(size / 78) + 1 }, (_, i) => i * 78 + 18).filter((line) => own.every((o) => Math.abs(o - line) > 34));
  return [...own.map((line) => ({ line, main: true })), ...even.map((line) => ({ line, main: false }))];
};

/**
 * The stops, in order, as they lie from one another. A sketch: the streets are drawn, and it says so. The real way there is the
 * Directions press. Nothing is asked of a map service to draw it.
 */
export function TripSketch({ stops, className }: { stops: readonly { id: string; name: string; point: { lat: number; lng: number } | null }[]; className?: string }) {
  const placed = stops.flatMap((stop, i) => (stop.point ? [{ id: stop.id, point: stop.point, n: i + 1 }] : []));
  const spots = layOut(placed);
  const path = spots.map((p, i) => (i === 0 ? `M${p.x} ${p.y}` : `H${p.x}V${p.y}`)).join("");
  return (
    <figure className={cn("relative overflow-hidden rounded-[1.75rem] bg-[#dcd2f8] dark:bg-[#2a2150]", className)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" className="block size-full" role="img" aria-label={`The ${placed.length === 1 ? "stop" : `${placed.length} stops`} in order: ${stops.filter((s) => s.point).map((s) => s.name).join(", ")}`}>
        <rect x="26" y="300" width="150" height="150" rx="26" className="fill-[#b5e6cf] dark:fill-[#1c4a3c]" />
        <rect x="470" y="40" width="120" height="120" rx="26" className="fill-[#b5e6cf] dark:fill-[#1c4a3c]" />
        <g className="stroke-[#fbf9ff] dark:stroke-[#3d316c]">
          {streets(spots.map((p) => p.x), W).map(({ line, main }) => (
            <path key={`x${line}`} d={`M${line} -10V${H + 10}`} strokeWidth={main ? 20 : 11} />
          ))}
          {streets(spots.map((p) => p.y), H).map(({ line, main }) => (
            <path key={`y${line}`} d={`M-10 ${line}H${W + 10}`} strokeWidth={main ? 20 : 11} />
          ))}
        </g>
        <path d={path} fill="none" stroke="#fff" strokeWidth="19" strokeLinecap="round" strokeLinejoin="round" />
        <path d={path} fill="none" stroke="#6838ef" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        {/* The first stop is drawn last, so it is never under another. */}
        {[...spots].reverse().map((p) => {
          const n = placed.find((pin) => pin.id === p.id)!.n;
          const first = p.id === spots[0]!.id;
          return (
            <g key={p.id} transform={`translate(${p.x} ${p.y}) scale(1.32)`}>
              <path d="M0 0c-9-13-27-25-27-45a27 27 0 0 1 54 0c0 20-18 32-27 45Z" fill={first ? "#5426cf" : "#fff"} stroke={first ? "#fff" : "#6838ef"} strokeWidth="4" />
              <text y="-36" textAnchor="middle" fontSize="25" fontWeight="700" className="font-heading" fill={first ? "#fff" : "#4f26c6"}>
                {n}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="absolute right-3 bottom-3 rounded-full bg-white/92 px-2.5 py-1 text-xs font-medium text-[#3b2a78]">A sketch, not a street map</figcaption>
    </figure>
  );
}

// ── The street outside ───────────────────────────────────────────────────────────────────

const Tree = ({ x, y, k, c }: { x: number; y: number; k: number; c: string }) => (
  <g transform={`translate(${x} ${y}) scale(${k})`}>
    <rect x="-6" y="-44" width="12" height="46" rx="5" fill="#4a2a63" />
    <path d="M0-158c32 0 48 25 42 50 25 12 25 50-3 63-13 17-65 17-78 0-28-13-28-51-3-63-6-25 10-50 42-50Z" fill={c} />
    <path d="M-20-128c-14 12-14 30-8 40" stroke="#fff" strokeWidth="7" strokeLinecap="round" fill="none" opacity=".35" />
  </g>
);

export function Street({ target, children, className }: { target: string | null; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("relative isolate flex flex-col overflow-hidden rounded-[1.75rem] bg-[linear-gradient(180deg,#8ec4ff,#d8ecff_74%)]", className)}>
      <span aria-hidden className="absolute top-[9%] right-[8%] -z-10 size-20 rounded-full bg-[#fff0b8] @3xl/main:size-24" />
      <span aria-hidden className="absolute inset-x-0 bottom-0 -z-10 h-[24%] bg-[#5a7cb6]" />
      <div className="relative z-10 p-5 text-[#0f2f63] sm:p-7">{children}</div>
      <div aria-hidden className="relative mt-auto h-56 @3xl/main:h-72">
        <svg viewBox="0 0 600 300" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 size-full">
          <Tree x={66} y={244} k={1.12} c="#2fae7e" />
          <Tree x={540} y={244} k={0.9} c="#62d3a6" />
        </svg>
        <span className="absolute inset-x-0 bottom-[17%] flex h-[82%] items-end justify-center">
          <Building target={target} className="h-full" />
        </span>
      </div>
    </div>
  );
}

// ── Small shared parts ────────────────────────────────────────────────────────────────────

/** How far through the day's list, as pieces: done, this one, and what is left. */
export function Through({ at, of, way }: { at: number; of: number; way: Way }) {
  if (of < 2) return null;
  const shown = Math.min(of, 10);
  return (
    <span role="img" aria-label={`${at} of ${of}`} className="flex gap-1.5">
      {Array.from({ length: shown }, (_, i) => (
        <span key={i} className={cn("h-2 rounded-full", i === Math.min(at, shown) - 1 ? "w-9" : "w-5", i < at ? "" : "bg-line-strong/70")} style={i < at ? { background: WAY[way].solid } : undefined} />
      ))}
    </span>
  );
}
