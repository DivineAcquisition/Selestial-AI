"use client";

/**
 * "See it with your name on it": one clean followed down a street, on the three phones it reaches. The visitor types their
 * company's name and picks a color; the phones and the van change as they type. The screens are the product's own
 * (their-screens.tsx), as stills. Only what a company can color is colored: the booking form, never a cleaner's page.
 *
 * The name is kept in this component and nowhere else: no form, no request, no storage, no analytics.
 * A narrow page shows one phone at a time, and the van drives on to the next.
 */
import { useId, useState, type ReactNode } from "react";

import { Phone } from "@/components/marketing/phone";
import { BookingScreen, OfferScreen, VisitScreen } from "@/components/marketing/their-screens";
import { EXAMPLE_COMPANY, SEEN } from "@/lib/marketing/screens";
import { cn } from "@/lib/utils";

const Y = SEEN.yours;
type StopId = (typeof SEEN.stops)[number]["id"];
const EDGE: Record<StopId, string> = { booking: "bg-[#a78bff]", offer: "bg-[#ffc861]", checklist: "bg-[#ff9cb7]" };
const SCREEN: Record<StopId, (look: { company: string; color: string }) => ReactNode> = {
  booking: ({ company, color }) => <BookingScreen atPrice step="service" company={company} color={color} />,
  offer: ({ company }) => <OfferScreen company={company} />,
  checklist: ({ company }) => <VisitScreen stage="checklist" company={company} />,
};
/** Where the van stops for each phone on a narrow page. On a wide one it is parked mid-street. */
const PARKED: Record<StopId, string> = { booking: "left-[4%]", offer: "left-[30%]", checklist: "left-[56%]" };

function House({ x, w, h, wall, roof }: { x: number; w: number; h: number; wall: string; roof: string }) {
  return (
    <g transform={`translate(${x} ${300 - h})`}>
      <rect x={w * 0.7} y="-62" width="22" height="50" rx="3" fill={roof} />
      <rect width={w} height={h} rx="4" fill={wall} />
      <path d={`M-20 6 ${w / 2 - 8}-70a12 12 0 0 1 16 0L${w + 20} 6a5 5 0 0 1-3 9H-17a5 5 0 0 1-3-9Z`} fill={roof} />
      {[0.12, 0.62].map((side) => (
        <rect key={side} x={w * side} y="36" width={w * 0.26} height="44" rx="6" fill="#fff3c9" />
      ))}
      <path d={`M${w / 2 - 19} ${h}v-54a19 19 0 0 1 38 0v54Z`} fill="#1a1430" />
      <circle cx={w / 2 + 11} cy={h - 24} r="3" fill="#ffd24a" />
    </g>
  );
}

function Tree({ x, s = 1 }: { x: number; s?: number }) {
  return (
    <g transform={`translate(${x} 300) scale(${s})`}>
      <rect x="-6" y="-46" width="12" height="46" rx="4" fill="#8a5a2c" />
      <circle cy="-82" r="40" fill="#35b27d" />
      <circle cx="-24" cy="-60" r="26" fill="#2f9e6e" />
      <circle cx="24" cy="-60" r="26" fill="#4fbf97" />
    </g>
  );
}

function Street({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1360 350" preserveAspectRatio="xMidYMax slice" aria-hidden focusable="false" className={className}>
      <rect y="296" width="1360" height="60" fill="#4b3f6b" />
      <path d="M0 326h1360" stroke="#fff" strokeWidth="6" strokeDasharray="46 34" />
      <House x={70} w={210} h={150} wall="#8f6cf5" roof="#3b1a99" />
      <Tree x={350} s={1.1} />
      <House x={410} w={170} h={120} wall="#5aa9f2" roof="#174a93" />
      <House x={650} w={220} h={160} wall="#ff8a66" roof="#b23c20" />
      <Tree x={930} />
      <House x={1010} w={190} h={135} wall="#ffc861" roof="#a35a00" />
      <Tree x={1285} s={1.2} />
    </svg>
  );
}

/** What fits on the side of a van: the whole name when it's short, else its first word. */
function vanName(company: string) {
  const letters = (text: string) => Array.from(text);
  if (letters(company).length <= 14) return company;
  const first = company.split(/\s+/)[0];
  return letters(first).length <= 14 ? first : `${letters(first).slice(0, 13).join("")}…`;
}

function Van({ company, color, className }: { company: string; color: string; className?: string }) {
  const name = vanName(company);
  const size = Math.min(22, 200 / Math.max(6, Array.from(name).length));
  return (
    <svg viewBox="0 0 210 84" aria-hidden focusable="false" className={className}>
      <path d="M2 60V13A11 11 0 0 1 13 2h122a12 12 0 0 1 9 4l29 30 26 6a11 11 0 0 1 9 11v13a7 7 0 0 1-7 7H9a7 7 0 0 1-7-7Z" fill="#fff" />
      <path d="M2 46h206v20a7 7 0 0 1-7 7H9a7 7 0 0 1-7-7Z" fill={color} />
      <path d="M139 12l25 26h-32V12Z" fill="#bfe0f7" />
      <text x="66" y={24 + size * 0.36} textAnchor="middle" fontSize={size} fontWeight="700" fill="#1a1430">
        {name}
      </text>
      {[48, 162].map((x) => (
        <g key={x}>
          <circle cx={x} cy="68" r="15" fill="#1a1430" />
          <circle cx={x} cy="68" r="6.5" fill="#fff" />
        </g>
      ))}
    </svg>
  );
}

export function SeenStreet() {
  const [typed, setTyped] = useState("");
  const [color, setColor] = useState<string>(Y.colors[0].hex);
  const [shown, setShown] = useState(0);
  const base = useId();
  const company = typed.trim() || EXAMPLE_COMPANY;
  const stop = SEEN.stops[shown];
  return (
    <div data-seen-street>
      <div className="mx-auto flex max-w-3xl flex-col gap-4 rounded-[1.75rem] bg-white p-4 shadow-[0_0_0_1px_rgb(60_35_140/.08),0_30px_60px_-34px_rgb(43_24_102/.45)] sm:flex-row sm:items-center">
        <input
          type="text"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          maxLength={40}
          placeholder={Y.nameLabel}
          aria-label={Y.nameLabel}
          aria-describedby={`${base}-unsaved`}
          autoComplete="off"
          spellCheck={false}
          className="h-14 w-full min-w-0 shrink-0 rounded-2xl sm:w-auto sm:flex-1 sm:shrink bg-[#f4f0ff] px-5 text-lg font-semibold text-[#1d1533] ring-2 ring-[#6838ef] outline-none ring-inset placeholder:font-medium placeholder:text-[#625a7c] focus-visible:ring-[3px] sm:text-xl"
        />
        <fieldset>
          <legend className="sr-only">{Y.colorLabel}</legend>
          <div className="flex justify-between gap-1.5 px-1 sm:justify-center">
            {Y.colors.map((item) => (
              <label key={item.hex} className="grid size-12 cursor-pointer place-items-center">
                <input type="radio" name={`${base}-color`} value={item.hex} checked={item.hex === color} onChange={() => setColor(item.hex)} className="peer sr-only" />
                <span className="sr-only">{item.name}</span>
                <span aria-hidden className="size-9 rounded-full ring-offset-[3px] peer-checked:ring-[3px] peer-checked:ring-[#1a1430] peer-focus-visible:outline-3 peer-focus-visible:outline-offset-[7px] peer-focus-visible:outline-[#6838ef]" style={{ background: item.hex }} />
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="relative isolate mt-5 overflow-hidden rounded-[2rem] bg-[linear-gradient(180deg,#cfeaff,#eaf6ff_45%,#fff2d9)] sm:mt-8 sm:rounded-[3rem]">
        <div role="group" aria-label="The clean, step by step" className="grid grid-cols-3 gap-1.5 p-3 lg:hidden">
          {SEEN.stops.map((item, index) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={index === shown}
              aria-controls={`${base}-${item.id}`}
              onClick={() => setShown(index)}
              className={cn("min-h-12 rounded-2xl px-1 text-[15px] font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]", index === shown ? "bg-[#1a1430] text-white" : "bg-white/80 text-[#1d1533]")}
            >
              {item.when.split(",")[0]}
            </button>
          ))}
        </div>
        <ol className="relative z-10 grid gap-6 px-3 pt-1 sm:px-6 lg:grid-cols-3 lg:px-12 lg:pt-12">
          {SEEN.stops.map((item, index) => (
            <li key={item.id} id={`${base}-${item.id}`} data-stop={item.id} className={cn("min-w-0", index !== shown && "max-lg:hidden", index === 1 && "lg:mt-10")}>
              <div className="relative mb-4 overflow-hidden rounded-3xl bg-white py-3.5 ps-7 pe-4 shadow-[0_24px_44px_-30px_rgb(20_10_50/.5)] lg:min-h-28 lg:py-4">
                <span aria-hidden className={cn("absolute inset-y-0 left-0 w-2.5", EDGE[item.id])} />
                <p className="text-[15px] font-semibold text-[#554d6d]">{item.when}</p>
                <h3 className="font-heading text-[1.35rem] leading-[1.12] font-semibold tracking-[-0.03em] text-balance text-[#1d1533] xl:text-2xl">{item.what}</h3>
              </div>
              {/* Drawn afresh when a narrow page brings it back: a hidden phone loses its place. */}
              <Phone key={String(index === shown)} height={520} caption={item.caption} captionClassName="sr-only">
                {SCREEN[item.id]({ company, color })}
              </Phone>
            </li>
          ))}
        </ol>
        <div className="relative -mt-24 h-56 sm:h-64 lg:-mt-40 lg:h-[22rem]">
          <Street className="absolute inset-0 size-full" />
          <Van company={company} color={color} className={cn("absolute bottom-1 w-36 motion-safe:transition-[left] motion-safe:duration-700 sm:w-44 lg:bottom-3 lg:left-[37%] lg:w-52", PARKED[stop.id])} />
        </div>
      </div>
      <p className="mt-4 text-center text-[15px] leading-relaxed text-pretty text-[#4d4862] sm:text-base">
        {Y.note} <span id={`${base}-unsaved`}>{Y.unsaved}</span>
      </p>
    </div>
  );
}
