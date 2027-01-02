"use client";

/**
 * The ribbons on the Pay run: money leaving the panel and reaching each person's card, as thick as their pay
 * (lib/app/pay-flow.ts works out where). They are drawn under the cards from where the page put them, and say nothing the
 * cards don't also say in words, so they are hidden from a screen reader.
 */
import { useId, useLayoutEffect, useRef, useState } from "react";

import { fallingRibbons, trunkRibbons, type Box, type FlowItem, type Ribbon } from "@/lib/app/pay-flow";
import { cn } from "@/lib/utils";

/** solid: this pay can go, or is going. waiting: nothing has moved, or can't yet. back: it did not arrive. rest: what stays. */
export type RibbonLook = "solid" | "waiting" | "back" | "rest";
export type RibbonFor = { id: string; cents: number; look: RibbonLook };

const HUE = [["#c3adff", "#7a50f5"], ["#b4bfff", "#6574f0"], ["#9b7bff", "#4a1fc4"], ["#e2bfff", "#a66ae9"], ["#cfc2ff", "#8a6cf2"]] as const;
const hueOf = (look: RibbonLook, i: number) => (look === "rest" ? "#b9a2ff" : HUE[i % HUE.length][1]);

/** Below this the cards are one column and the ribbons one trunk beside them. */
export const NARROW = 640;
/** The room the trunk takes to the left of the cards. */
export const GUTTER = 64;

type Measured = { w: number; h: number; box: Record<string, Box> };

/** Where each named card is, kept up to date as the page changes size or its cards change. */
export function useCardBoxes(shown: string) {
  const wrap = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLElement>());
  const [at, setAt] = useState<Measured>({ w: 0, h: 0, box: {} });
  useLayoutEffect(() => {
    const root = wrap.current;
    if (!root) return;
    const read = () => {
      const origin = root.getBoundingClientRect();
      const box: Record<string, Box> = {};
      cards.current.forEach((el, id) => {
        const r = el.getBoundingClientRect();
        box[id] = { x: Math.round(r.left - origin.left), y: Math.round(r.top - origin.top), w: Math.round(r.width), h: Math.round(r.height) };
      });
      const now = { w: Math.round(origin.width), h: Math.round(origin.height), box };
      setAt((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now));
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(root);
    cards.current.forEach((el) => watch.observe(el));
    return () => watch.disconnect();
  }, [shown]);
  const [refs] = useState(() => new Map<string, (el: HTMLElement | null) => void>());
  const card = (id: string) => {
    if (!refs.has(id)) refs.set(id, (el) => void (el ? cards.current.set(id, el) : cards.current.delete(id)));
    return refs.get(id)!;
  };
  return { wrap, at, card };
}

const layer = "pointer-events-none absolute inset-0 overflow-visible";

export function Ribbons({ at, from, flows, falling }: { at: Measured; from: string; flows: readonly RibbonFor[]; /** Always from the panel down, however narrow: the cards sit side by side even on a phone. */ falling?: boolean }) {
  const id = useId().replace(/\W/g, "");
  const panel = at.box[from];
  if (!at.w || !panel) return null;
  const items: FlowItem[] = flows.flatMap((f) => (at.box[f.id] && f.cents > 0 ? [{ id: f.id, cents: f.cents, box: at.box[f.id] }] : []));
  const look = new Map(flows.map((f, i) => [f.id, { look: f.look, hue: hueOf(f.look, i), i }]));
  if (at.w < NARROW && !falling) {
    const trunk = trunkRibbons(panel, items.filter((i) => look.get(i.id)!.look !== "rest"), GUTTER);
    return (
      <>
        <svg aria-hidden focusable="false" width={at.w} height={at.h} className={cn(layer, "z-0")}>
          {trunk.map((r) => {
            const l = look.get(r.id)!, bend = 14, waiting = l.look === "waiting";
            return <path key={r.id} d={`M${r.x} ${r.from}V${r.y - bend}Q${r.x} ${r.y} ${r.x + bend} ${r.y}H${r.to + 6}`} fill="none" stroke={waiting ? "#8f6bff" : l.hue} strokeWidth={waiting ? 1.6 : Math.max(1, r.size - 0.8)} strokeDasharray={waiting ? "3 6" : undefined} opacity={waiting ? 0.6 : l.look === "back" ? 0.35 : 0.95} />;
          })}
        </svg>
        <Ports at={at} spots={trunk.map((r) => ({ id: r.id, x: r.to, y: r.y, hue: look.get(r.id)!.hue }))} />
      </>
    );
  }
  const ribbons = fallingRibbons(panel, items);
  return (
    <>
      <svg aria-hidden focusable="false" width={at.w} height={at.h} className={cn(layer, "z-0")}>
        <defs>
          {HUE.map(([light, deep], i) => (
            <linearGradient key={deep} id={`${id}${i}`} x2="0" y2="1"><stop stopColor="#5a2bdc" /><stop offset=".45" stopColor={light} /><stop offset="1" stopColor={deep} /></linearGradient>
          ))}
          <linearGradient id={`${id}r`} x2="0" y2="1"><stop stopColor="#5a2bdc" stopOpacity=".42" /><stop offset="1" stopColor="#8f6bff" stopOpacity=".16" /></linearGradient>
          <filter id={`${id}b`} x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="12" /></filter>
        </defs>
        <g filter={`url(#${id}b)`} opacity=".3">
          {ribbons.map((r) => (look.get(r.id)!.look === "solid" ? <path key={r.id} d={band(r, 0)} fill={look.get(r.id)!.hue} transform="translate(0 8)" /> : null))}
        </g>
        {ribbons.map((r) => {
          const l = look.get(r.id)!;
          const waiting = l.look === "waiting";
          return (
            <g key={r.id} data-ribbon={r.id} data-look={l.look} opacity={l.look === "back" ? 0.35 : 1}>
              {r.pieces.map((_, i) => (
                <path key={i} d={band(r, i)} fill={waiting ? "#8f6bff" : i ? l.hue : `url(#${id}${l.look === "rest" ? "r" : l.i % HUE.length})`} fillOpacity={waiting ? 0.1 : 1} stroke={waiting ? "#8f6bff" : "none"} strokeOpacity=".6" strokeDasharray="4 6" />
              ))}
              {waiting ? null : [0.16, 0.4, 0.64, 0.86].filter((_, i) => r.size > 26 || (r.size > 9 && i % 2 === 0)).map((t) => <path key={t} d={strand(r, t)} fill="none" stroke="#fff" strokeOpacity={t === 0.16 ? 0.6 : 0.22} strokeWidth={t === 0.16 ? 1.8 : 1} />)}
            </g>
          );
        })}
      </svg>
      <Ports at={at} spots={ribbons.filter((r) => look.get(r.id)!.look !== "rest").map((r) => ({ id: r.id, ...r.land, hue: look.get(r.id)!.hue }))} />
    </>
  );
}

function band(r: Ribbon, piece: number) {
  const { x0, y0, x1, y1 } = r.pieces[piece], half = Math.max(1, r.size - 1) / 2, m = (y0 + y1) / 2;
  return `M${x0 - half} ${y0}C${x0 - half} ${m} ${x1 - half} ${m} ${x1 - half} ${y1}L${x1 + half} ${y1}C${x1 + half} ${m} ${x0 + half} ${m} ${x0 + half} ${y0}Z`;
}
/** A line of light that follows the ribbon, `t` of the way across it. */
function strand(r: Ribbon, t: number) {
  const { x0, y0, x1, y1 } = r.pieces[0], d = r.size * (t - 0.5), m = (y0 + y1) / 2;
  return `M${x0 + d} ${y0}C${x0 + d} ${m} ${x1 + d} ${m} ${x1 + d} ${y1}`;
}
const Ports = ({ at, spots }: { at: Measured; spots: { id: string; x: number; y: number; hue: string }[] }) => (
  <svg aria-hidden focusable="false" width={at.w} height={at.h} className={cn(layer, "z-20")}>
    {spots.map((s) => <circle key={s.id} cx={s.x} cy={s.y} r="5" fill="#fff" stroke={s.hue} strokeWidth="3.5" />)}
  </svg>
);
