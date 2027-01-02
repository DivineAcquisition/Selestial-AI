/**
 * The drawings on the free resources. Each one is the tool's own answer, not decoration: the price as a house built floor
 * by floor from its costs, the checklist as a home whose rooms light up as they're finished, the plan as a day with a gap
 * being filled. Solid shapes, no thin lines (docs/design-system/07-agent-panels.md). The same facts are always in words
 * beside them, so they are hidden from assistive technology.
 */
import { cn } from "@/lib/utils";

/** The price's five parts, bottom floor first. */
export const FLOORS = [
  { id: "cleaning", label: "Cleaning", color: "#4c27b3" },
  { id: "driving", label: "Driving", color: "#f2684a" },
  { id: "supplies", label: "Supplies", color: "#1f9d74" },
  { id: "bills", label: "Monthly bills", color: "#fffaf0" },
  { id: "profit", label: "Your profit", color: "#ffd24a" },
] as const;

const WALL = { x: 34, width: 172, top: 104, bottom: 300 };

/** A house whose floors are the parts of the price, each as tall as its share of it. */
export function PriceHouse({ parts, className }: { /** In FLOORS order, any unit. */ parts: readonly number[]; className?: string }) {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part), 0) || 1;
  const height = WALL.bottom - WALL.top;
  const floors = FLOORS.map((floor, index) => {
    const share = (part: number) => (Math.max(0, part) / total) * height;
    const h = share(parts[index] ?? 0);
    const below = parts.slice(0, index).reduce((sum, part) => sum + share(part), 0);
    return { ...floor, h, y: WALL.bottom - below - h };
  });
  return (
    <svg viewBox="0 0 240 316" aria-hidden className={cn("h-auto w-full", className)}>
      <ellipse cx="120" cy="302" rx="112" ry="11" fill="#23104f" opacity=".16" />
      <rect x="160" y="34" width="22" height="50" rx="3" fill="#38206e" />
      <rect x="156" y="28" width="30" height="11" rx="4" fill="#4c27b3" />
      {floors.map((floor) => (
        <g key={floor.id}>
          <rect x={WALL.x} width={WALL.width} y={floor.y} height={floor.h} fill={floor.color} className="motion-safe:transition-all motion-safe:duration-500" />
          {floor.h > 26
            ? [58, 158].map((x) => <rect key={x} x={x} y={floor.y + floor.h / 2 - Math.min(13, floor.h / 2 - 6)} width="24" height={Math.min(26, floor.h - 12)} rx="4" fill={floor.id === "profit" ? "#fff6d6" : floor.id === "bills" ? "#c9b4ff" : "#fff"} opacity={floor.id === "cleaning" ? 0.85 : 1} />)
            : null}
        </g>
      ))}
      <path d="M104 300v-42a16 16 0 0 1 32 0v42Z" fill="#23104f" />
      <circle cx="129" cy="280" r="2.6" fill="#ffd24a" />
      <path d="M18 108 112 27a12 12 0 0 1 16 0l94 81a6 6 0 0 1-4 10H22a6 6 0 0 1-4-10Z" fill="#23104f" />
      <circle cx="120" cy="78" r="13" fill="#ffd24a" />
      <path d="M120 78V65a13 13 0 0 1 13 13Z" fill="#fff6d6" />
    </svg>
  );
}

export type RoomProgress = { kitchen: number; bath: number; living: number; bedroom: number; door: number };

/** A cutaway home at dusk. A room gets brighter with each task and is fully lit when its list is finished. */
export function RoomHouse({ progress, className }: { progress: RoomProgress; className?: string }) {
  const dusk = (value: number) => (value >= 1 ? 0 : 0.6 - 0.38 * Math.max(0, value));
  const shade = "motion-safe:transition-opacity motion-safe:duration-500";
  return (
    <svg viewBox="0 0 400 330" aria-hidden className={cn("h-auto w-full", className)}>
      <ellipse cx="200" cy="314" rx="192" ry="12" fill="#06263f" opacity=".18" />
      <path d="M14 126 188 14a22 22 0 0 1 24 0l174 112a8 8 0 0 1-4 15H18a8 8 0 0 1-4-15Z" fill="#0c3a5c" />
      <rect x="34" y="132" width="332" height="180" rx="6" fill="#0c3a5c" />
      {/* Bathroom */}
      <g>
        <rect x="42" y="140" width="154" height="80" rx="4" fill="#bfeaf5" />
        <rect x="42" y="206" width="154" height="14" fill="#8fd0e4" />
        <path d="M54 178h72v14a18 18 0 0 1-18 18H72a18 18 0 0 1-18-18Z" fill="#fff" />
        <rect x="50" y="173" width="80" height="8" rx="4" fill="#fff" />
        <path d="M62 173v-14a7 7 0 0 1 14 0v3h-6v-3a1 1 0 0 0-2 0v14Z" fill="#6d8ba0" />
        <circle cx="162" cy="164" r="14" fill="#f4fdff" />
        <path d="M148 190h30v8a10 10 0 0 1-10 10h-10a10 10 0 0 1-10-10Z" fill="#fff" />
        <circle cx="98" cy="170" r="5" fill="#fff" /><circle cx="108" cy="166" r="7" fill="#fff" /><circle cx="118" cy="171" r="4" fill="#fff" />
        <rect x="42" y="140" width="154" height="80" rx="4" fill="#06263f" className={shade} opacity={dusk(progress.bath)} />
      </g>
      {/* Bedroom */}
      <g>
        <rect x="204" y="140" width="154" height="80" rx="4" fill="#ffd9ec" />
        <rect x="204" y="210" width="154" height="10" fill="#d79aba" />
        <rect x="222" y="168" width="10" height="44" rx="4" fill="#8a4a6c" />
        <rect x="228" y="188" width="92" height="22" rx="7" fill="#fff" />
        <rect x="254" y="186" width="66" height="24" rx="7" fill="#ff8fc4" />
        <rect x="233" y="180" width="26" height="13" rx="6" fill="#fff" />
        <rect x="332" y="192" width="16" height="18" rx="3" fill="#8a4a6c" />
        <path d="M332 192l3-14h10l3 14Z" fill="#ffd24a" />
        <rect x="266" y="150" width="40" height="24" rx="3" fill="#fff" />
        <circle cx="277" cy="158" r="4" fill="#ffd24a" />
        <path d="m270 172 12-9 8 5 8-8 8 12Z" fill="#7fd1a5" />
        <rect x="204" y="140" width="154" height="80" rx="4" fill="#06263f" className={shade} opacity={dusk(progress.bedroom)} />
      </g>
      {/* Kitchen */}
      <g>
        <rect x="42" y="228" width="154" height="80" rx="4" fill="#fff0c2" />
        <rect x="42" y="298" width="154" height="10" fill="#e4bd62" />
        <rect x="52" y="240" width="30" height="58" rx="5" fill="#fff" />
        <rect x="52" y="260" width="30" height="3" fill="#d9e3ea" />
        <rect x="75" y="246" width="3" height="9" rx="1.5" fill="#6d8ba0" /><rect x="75" y="267" width="3" height="14" rx="1.5" fill="#6d8ba0" />
        <rect x="86" y="268" width="102" height="30" rx="3" fill="#ff9d5c" />
        <rect x="84" y="263" width="106" height="7" rx="3" fill="#5b3210" />
        <rect x="124" y="272" width="30" height="24" rx="3" fill="#3d4d5c" />
        <rect x="128" y="279" width="22" height="13" rx="2" fill="#ffd24a" />
        <path d="M124 228h30l6 16h-42Z" fill="#b9c6d1" />
        <rect x="94" y="250" width="16" height="13" rx="3" fill="#4fbf97" />
        <circle cx="172" cy="257" r="6" fill="#e5484d" />
        <rect x="42" y="228" width="154" height="80" rx="4" fill="#06263f" className={shade} opacity={dusk(progress.kitchen)} />
      </g>
      {/* Living room and front door */}
      <g>
        <rect x="204" y="228" width="154" height="80" rx="4" fill="#d9f5e5" />
        <rect x="204" y="298" width="154" height="10" fill="#86c9a6" />
        <rect x="214" y="268" width="84" height="26" rx="9" fill="#3aa87b" />
        <rect x="222" y="254" width="68" height="24" rx="8" fill="#4fbf97" />
        <rect x="230" y="262" width="18" height="16" rx="5" fill="#ffd24a" />
        <ellipse cx="256" cy="301" rx="44" ry="4" fill="#fff" />
        <rect x="204" y="228" width="154" height="80" rx="4" fill="#06263f" className={shade} opacity={dusk(progress.living)} />
        <path d="M314 308v-46a17 17 0 0 1 34 0v46Z" fill="#e5484d" />
        <circle cx="341" cy="284" r="2.8" fill="#fff" />
        <path d="M314 308v-46a17 17 0 0 1 34 0v46Z" fill="#06263f" className={shade} opacity={dusk(progress.door)} />
        <circle cx="331" cy="238" r="5" fill={progress.door >= 1 ? "#ffd24a" : "#6d8ba0"} />
      </g>
    </svg>
  );
}

/** A morning with a hole in it, and the block that moves to fill it. */
export function CoveredDay({ className }: { className?: string }) {
  const rows = [
    { letter: "S", fill: "#e5484d", y: 40 },
    { letter: "J", fill: "#2f7d5b", y: 112 },
    { letter: "M", fill: "#5136b8", y: 184 },
  ];
  return (
    <svg viewBox="0 0 400 264" aria-hidden className={cn("h-auto w-full", className)}>
      <rect x="8" y="8" width="384" height="248" rx="24" fill="#2b1900" />
      <rect x="16" y="16" width="368" height="232" rx="18" fill="#fff9ea" />
      {rows.map((row) => (
        <g key={row.letter}>
          <rect x="76" y={row.y} width="294" height="52" rx="12" fill="#ffe9b0" />
          <circle cx="46" cy={row.y + 26} r="19" fill={row.fill} />
          <text x="46" y={row.y + 32} textAnchor="middle" fontSize="17" fontWeight="700" fill="#fff">{row.letter}</text>
        </g>
      ))}
      <rect x="170" y="46" width="104" height="40" rx="10" fill="#ffc7c0" />
      <rect x="170" y="46" width="104" height="40" rx="10" fill="none" stroke="#e5484d" strokeWidth="4" strokeDasharray="9 7" />
      <text x="222" y="71" textAnchor="middle" fontSize="15" fontWeight="700" fill="#8f1d22">10am</text>
      <rect x="84" y="118" width="78" height="40" rx="10" fill="#7fd1a5" />
      <rect x="284" y="190" width="78" height="40" rx="10" fill="#b9a6ff" />
      <rect x="84" y="190" width="110" height="40" rx="10" fill="#b9a6ff" />
      <path d="M206 94h32v12h13l-29 22-29-22h13Z" fill="#2b1900" />
      <rect x="170" y="118" width="104" height="40" rx="10" fill="#2f7d5b" />
      <text x="214" y="143" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff">10am</text>
      <path d="m244 138 5 5 9-10" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** An office building whose storeys are the parts of a month's price, each as tall as its share. */
export function PriceTower({ parts, className }: { /** In FLOORS order, any unit. */ parts: readonly number[]; className?: string }) {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part), 0) || 1;
  const top = 52;
  const bottom = 300;
  const share = (part: number) => (Math.max(0, part) / total) * (bottom - top);
  const storeys = FLOORS.map((floor, index) => {
    const h = share(parts[index] ?? 0);
    return { ...floor, h, y: bottom - parts.slice(0, index).reduce((sum, part) => sum + share(part), 0) - h };
  });
  return (
    <svg viewBox="0 0 240 316" aria-hidden className={cn("h-auto w-full", className)}>
      <ellipse cx="120" cy="302" rx="112" ry="11" fill="#23104f" opacity=".16" />
      <rect x="92" y="16" width="56" height="24" rx="4" fill="#38206e" />
      <rect x="34" y="36" width="172" height="18" rx="6" fill="#23104f" />
      {storeys.map((floor) => {
        const rows = Math.max(0, Math.floor((floor.h - 6) / 26));
        const pane = floor.id === "bills" ? "#c9b4ff" : floor.id === "profit" ? "#fff6d6" : "#fff";
        return (
          <g key={floor.id}>
            <rect x="42" width="156" y={floor.y} height={floor.h} fill={floor.color} className="motion-safe:transition-all motion-safe:duration-500" />
            {Array.from({ length: rows }, (_, row) =>
              [56, 91, 126, 161].map((x) => <rect key={`${row}-${x}`} x={x} y={floor.y + (floor.h - rows * 26) / 2 + row * 26 + 5} width="23" height="16" rx="3" fill={pane} opacity={floor.id === "cleaning" ? 0.85 : 1} />),
            )}
          </g>
        );
      })}
      <rect x="92" y="262" width="56" height="38" rx="5" fill="#23104f" />
      <rect x="98" y="268" width="20" height="32" rx="2" fill="#ffd24a" />
      <rect x="122" y="268" width="20" height="32" rx="2" fill="#ffd24a" />
    </svg>
  );
}

const TOOLS = [
  // Spray bottle, brush, sponge, duster, glass cleaner, cloth, gloves, squeegee: left to right as they stand in the caddy.
  (c: string) => <><rect x="-13" y="-62" width="26" height="62" rx="7" fill={c} /><rect x="-7" y="-78" width="14" height="18" rx="3" fill="#0d4736" /><path d="M-7-88h20a6 6 0 0 1 6 7v5H-7Z" fill="#0d4736" /></>,
  (c: string) => <><rect x="-5" y="-96" width="10" height="70" rx="5" fill="#8a4a1c" /><rect x="-14" y="-110" width="28" height="26" rx="7" fill={c} /></>,
  (c: string) => <><rect x="-18" y="-50" width="36" height="44" rx="8" fill={c} /><rect x="-18" y="-50" width="36" height="13" rx="6" fill="#0d4736" /></>,
  (c: string) => <><rect x="-4" y="-70" width="8" height="70" rx="4" fill="#0d4736" /><path d="M-19-92c0-22 38-22 38 0 6 14-6 28-19 28s-25-14-19-28Z" fill={c} /></>,
  (c: string) => <><rect x="-14" y="-56" width="28" height="56" rx="8" fill={c} /><rect x="-6" y="-76" width="12" height="22" rx="4" fill="#0d4736" /></>,
  (c: string) => <path d="M-20-64c10 8 14-6 22 0s12-4 18 2l-4 62h-32Z" fill={c} />,
  (c: string) => <path d="M-15 0v-44l-5-22a5 5 0 0 1 10-2l4 14v-26a5 5 0 0 1 10 0v24l2-26a5 5 0 0 1 10 0v82Z" fill={c} />,
  (c: string) => <><rect x="-4" y="-84" width="8" height="84" rx="4" fill="#0d4736" /><rect x="-24" y="-98" width="48" height="16" rx="5" fill={c} /></>,
];
const TOOL_COLORS = ["#6f45e6", "#ffd24a", "#f2684a", "#ff8fc4", "#2f8fe0", "#fffaf0", "#ffd24a", "#f2684a"];

/** A cleaner's caddy with a place for each answer: nothing yet, partly there, or all the way in. */
export function Caddy({ scores, className }: { /** 0, 1 or 2 for each question in order; null when it hasn't been scored. */ scores: readonly (0 | 1 | 2 | null)[]; className?: string }) {
  return (
    <svg viewBox="0 0 400 270" aria-hidden className={cn("h-auto w-full", className)}>
      <ellipse cx="200" cy="256" rx="178" ry="11" fill="#063527" opacity=".18" />
      <path d="M92 150V62a28 28 0 0 1 28-28h160a28 28 0 0 1 28 28v88" fill="none" stroke="#0d4736" strokeWidth="15" strokeLinecap="round" />
      {TOOLS.map((draw, index) => {
        const score = scores[index] ?? null;
        const on = score !== null && score > 0;
        return (
          <g key={index} transform={`translate(${46 + index * 44} ${score === 2 ? 152 : score === 1 ? 182 : 176})`} opacity={on ? 1 : 0.28} className="motion-safe:transition-all motion-safe:duration-500">
            {draw(on ? TOOL_COLORS[index] : "#0d4736")}
          </g>
        );
      })}
      <path d="M22 158h356l-22 84a14 14 0 0 1-14 11H58a14 14 0 0 1-14-11Z" fill="#1f9d74" />
      <rect x="14" y="148" width="372" height="24" rx="12" fill="#0d4736" />
      <circle cx="200" cy="212" r="20" fill="#9ff3c6" />
      <path d="m191 212 7 7 12-14" fill="none" stroke="#0d4736" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Two weeks on the wall. The days you write are lit; the rest you leave the customer alone. */
export function TwoWeeks({ days, dates, className }: { /** Days since the quote was sent. */ days: readonly number[]; /** The dates on the squares, when a real day was picked. */ dates?: readonly (number | null)[]; className?: string }) {
  const colors = ["#6f45e6", "#2f8fe0", "#f2684a", "#1f9d74"];
  return (
    <svg viewBox="0 0 400 236" aria-hidden className={cn("h-auto w-full", className)}>
      <rect x="8" y="22" width="384" height="206" rx="24" fill="#23104f" />
      {[84, 200, 316].map((x) => <rect key={x} x={x - 7} y="6" width="14" height="36" rx="7" fill="#c9b4ff" stroke="#23104f" strokeWidth="4" />)}
      <rect x="18" y="60" width="364" height="158" rx="16" fill="#fff" />
      {Array.from({ length: 14 }, (_, day) => {
        const x = 28 + (day % 7) * 50;
        const y = 70 + Math.floor(day / 7) * 72;
        const step = days.indexOf(day);
        const lit = step >= 0;
        return (
          <g key={day}>
            <rect x={x} y={y} width="44" height="66" rx="10" fill={lit ? colors[step % colors.length] : "#efe8ff"} />
            <text x={x + 22} y={lit ? y + 24 : y + 40} textAnchor="middle" fontSize="17" fontWeight="700" fill={lit ? "#fff" : "#8f7fc0"}>{dates?.[day] ?? day}</text>
            {lit ? (
              <>
                <path d={`M${x + 8} ${y + 34}h28a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H${x + 18}l-7 6v-6h-3a4 4 0 0 1-4-4V${y + 38}a4 4 0 0 1 4-4Z`} fill="#fff" />
                {[14, 22, 30].map((dx) => <circle key={dx} cx={x + dx} cy={y + 44} r="2.3" fill={colors[step % colors.length]} />)}
              </>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** The agreement on a desk. Its lines darken as the blanks are filled, and the seal goes on when the last one is. */
export function SignedPaper({ progress, className }: { /** 0 to 1. */ progress: number; className?: string }) {
  const lines = [150, 172, 138, 166, 146, 108];
  const lit = Math.round(progress * lines.length);
  const sealed = progress >= 1;
  const ease = "motion-safe:transition-all motion-safe:duration-500";
  return (
    <svg viewBox="0 0 320 290" aria-hidden className={cn("h-auto w-full", className)}>
      <ellipse cx="160" cy="276" rx="140" ry="10" fill="#370f35" opacity=".18" />
      <rect x="70" y="26" width="208" height="244" rx="16" fill="#c98fc2" transform="rotate(5 174 148)" />
      <rect x="52" y="18" width="208" height="250" rx="16" fill="#fff" />
      <path d="M72 62 100 38a7 7 0 0 1 9 0l28 24a3 3 0 0 1-2 5H74a3 3 0 0 1-2-5Z" fill="#7d2676" />
      <rect x="80" y="66" width="49" height="26" rx="3" fill="#ff9fd6" />
      <path d="M98 92V80a6.500 6.500 0 0 1 13 0v12Z" fill="#370f35" />
      <rect x="152" y="48" width="84" height="13" rx="6.500" fill="#370f35" />
      <rect x="152" y="70" width="56" height="10" rx="5" fill="#e2c4de" />
      {lines.map((width, index) => (
        <rect key={index} x="72" y={112 + index * 18} width={width} height="9" rx="4.500" fill={index < lit ? "#7d2676" : "#f0dcec"} className={ease} />
      ))}
      <path d="M74 246c10-18 16-16 16-4s10 2 16-8 10 2 8 8 14 4 24-4 12 0 30-2" fill="none" stroke="#5126c7" strokeWidth="5.500" strokeLinecap="round" opacity={sealed ? 1 : 0.2} className={ease} />
      <g className={ease} transform={sealed ? "translate(236 226)" : "translate(236 226) scale(.86)"} opacity={sealed ? 1 : 0.35}>
        <path d="m-16 18-10 44 20-10 10 18 8-44Z" fill="#c2413a" />
        <path d="m16 18 14 42-20-8-8 18-6-42Z" fill="#e5484d" />
        <circle r="38" fill="#ffc861" />
        <circle r="28" fill="#ffe3a3" />
        <path d="m-12 1 8 9 17-19" fill="none" stroke="#8a4b00" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}
