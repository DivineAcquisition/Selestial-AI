/**
 * The hero's town, carried through the site: the same white walls, violet roofs and lit windows (evening-street.tsx),
 * one scene per place, each about the words beside it. All decorative and aria-hidden. Motion is in src/app/evening.css,
 * only when the visitor allows it; the still picture is the finished one.
 */
import { useId, type ReactNode } from "react";

import { agentPortrait } from "@/components/app/agent";
import { DEPARTMENT_VIEWS } from "@/lib/marketing/catalog";
import { cn } from "@/lib/utils";

const C = {
  wall: "#ffffff",
  edge: "#ddd2fb",
  mist: "#f1ecff",
  pale: "#e6dcff",
  soft: "#cfc2ff",
  mid: "#a88dff",
  roof: "#8e6df6",
  brand: "#6838ef",
  deep: "#5126c7",
  plum: "#211a35",
} as const;

function Scene({ viewBox, className, children, visible = false }: { viewBox: string; className?: string; children: ReactNode; visible?: boolean }) {
  return (
    <svg viewBox={viewBox} aria-hidden focusable="false" className={cn("block", className)} style={visible ? { overflow: "visible" } : undefined}>
      {children}
    </svg>
  );
}

const STAR = "M12 0C12.9 7.6 16.4 11.1 24 12C16.4 12.9 12.9 16.4 12 24C11.1 16.4 7.6 12.9 0 12C7.6 11.1 11.1 7.6 12 0Z";
function Spark({ x, y, s, fill = C.mid }: { x: number; y: number; s: number; fill?: string }) {
  return <path d={STAR} transform={`translate(${x} ${y}) scale(${s / 24})`} fill={fill} />;
}

function Pane({ x, y, w, h, lit = false }: { x: number; y: number; w: number; h: number; lit?: boolean }) {
  return (
    <g>
      <rect x={x - 3} y={y - 3} width={w + 6} height={h + 6} rx="3" fill={C.soft} />
      <rect x={x} y={y} width={w} height={h} rx="1.5" fill={lit ? C.brand : C.mist} />
      <path d={`M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}`} stroke={C.soft} strokeWidth="2" />
    </g>
  );
}

function Tree({ x, y, s = 1, tone = "#d3c6fd" }: { x: number; y: number; s?: number; tone?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-3" y="-28" width="6" height="28" rx="3" fill={C.mid} />
      <path d="M0-98c18 0 26 15 22 29 13 6 13 27-1 33-7 10-35 10-42 0-14-6-14-27-1-33-4-14 4-29 22-29Z" fill={tone} />
    </g>
  );
}

/** A trigger spray bottle, the trade's own tool. */
function Spray({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-13 0v-32c0-7 7-9 8-16H5c1 7 8 9 8 16V0c0 3-2 4-4 4H-9c-2 0-4-1-4-4Z" fill={C.wall} stroke={C.soft} strokeWidth="2" />
      <path d="M-13-22h26V-4h-26Z" fill={C.brand} />
      <path d="M-6-48V-56h-10l-4-6h22c6 0 8 3 8 7H4v7Z" fill={C.roof} />
      <path d="M-9-55c0 6-2 9-6 11" fill="none" stroke={C.roof} strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

function Bucket({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-22-40a22 20 0 0 1 44 0" fill="none" stroke={C.mid} strokeWidth="3" />
      <path d="M-26-40h52l-6 40c0 3-2 4-5 4h-30c-3 0-5-1-5-4Z" fill={C.roof} />
      <rect x="-29" y="-44" width="58" height="8" rx="4" fill={C.brand} />
    </g>
  );
}

/** The company's van. The wheels turn while it drives (evening.css). */
function Van() {
  return (
    <g>
      <ellipse cx="66" cy="65" rx="68" ry="4" fill={C.brand} opacity=".14" />
      <path d="M4 58V16c0-5 3-8 8-8h68c4 0 7 2 9 5l12 19 19 5c5 1 8 4 8 9v12c0 2-2 4-4 4H8c-2 0-4-2-4-4Z" fill={C.wall} stroke={C.soft} strokeWidth="2.5" />
      <path d="M4 42h124v16c0 2-2 4-4 4H8c-2 0-4-2-4-4Z" fill={C.brand} />
      <path d="M78 15h4c2 0 3 1 4 2l9 16H78Z" fill={C.pale} />
      <Spark x={32} y={15} s={22} fill={C.brand} />
      <rect x="121" y="44" width="7" height="6" rx="2" fill="#fff" />
      {[30, 100].map((cx) => (
        <g key={cx} transform={`translate(${cx} 60)`}>
          <circle r="11" fill={C.plum} />
          <g className="town-wheel">
            <circle r="5" fill={C.pale} />
            <path d="M-5 0H5M0-5V5" stroke={C.roof} strokeWidth="1.5" />
          </g>
        </g>
      ))}
    </g>
  );
}

function Home({ x, w, h, roof, lit }: { x: number; w: number; h: number; roof: string; lit?: boolean }) {
  const y = 168;
  const small = w < 110;
  return (
    <g>
      <rect x={x} y={y - h} width={w} height={h} fill={C.wall} stroke={C.edge} strokeWidth="1.5" />
      <path d={`M${x - 11} ${y - h + 2}L${x + w / 2} ${y - h - 42}l${w / 2 + 11} 42Z`} fill={roof} />
      <Pane x={x + 13} y={y - h + 16} w={small ? 22 : 34} h={24} lit={lit} />
      <Pane x={x + w - (small ? 35 : 47)} y={y - h + 16} w={small ? 22 : 34} h={24} />
      <rect x={x + w / 2 - 9} y={y - 36} width="18" height="36" rx="2" fill={lit ? C.brand : C.soft} />
    </g>
  );
}

/** What the street stands under: a footer that goes from white to lavender. */
export const footerSky = "bg-[linear-gradient(180deg,#ffffff_0%,#f8f5ff_60%,#efe8ff_100%)]";

/** The street, with the van on its way through: whole in the footer, a stretch of it beside the sign-in form. */
export function FooterTown({ className, stretch = false }: { className?: string; stretch?: boolean }) {
  return (
    <div aria-hidden className={cn("pointer-events-none relative overflow-hidden", className)}>
      <Scene viewBox={stretch ? "250 10 580 200" : "0 0 1440 210"} className={stretch ? "h-auto w-full" : "relative left-1/2 h-auto w-[1440px] max-w-none -translate-x-1/2 min-[1440px]:w-full"}>
        <path d="M0 122c200-46 380-10 560-34s320 16 480-10 270 0 400 18v114H0Z" fill="#e9e1fe" opacity=".75" />
        <Tree x={36} y={170} s={0.9} />
        <Home x={78} w={128} h={72} roof={C.roof} />
        <Tree x={244} y={170} s={0.7} tone="#dcd1fe" />
        <Home x={278} w={96} h={88} roof={C.mid} lit />
        <Home x={404} w={140} h={66} roof={C.brand} />
        <Tree x={584} y={170} s={1} />
        {/* The shop on the corner. */}
        <rect x="628" y="76" width="176" height="92" fill={C.wall} stroke={C.edge} strokeWidth="1.5" />
        <rect x="620" y="66" width="192" height="12" rx="3" fill={C.roof} />
        <path d="M634 102h164l7 18H627Z" fill={C.brand} />
        <path d="M655 102l-4 18h24l2-18ZM699 102l-1 18h24l-1-18ZM743 102l2 18h24l-4-18Z" fill="#fff" opacity=".85" />
        <rect x="644" y="126" width="80" height="34" rx="2" fill={C.pale} />
        <rect x="742" y="126" width="26" height="42" rx="2" fill={C.soft} />
        <Tree x={846} y={170} s={0.8} />
        <Home x={888} w={104} h={78} roof={C.mid} />
        <Home x={1024} w={134} h={70} roof={C.brand} lit />
        <Tree x={1194} y={170} s={0.95} tone="#dcd1fe" />
        <Home x={1232} w={112} h={84} roof={C.roof} />
        <Tree x={1392} y={170} s={1.05} />
        <path d="M0 168h1440v42H0Z" fill="#ddd1fd" />
        <path d="M0 168h1440" stroke="#fff" strokeWidth="3" />
        <path d="M0 194h1440" stroke="#fff" strokeWidth="2.5" strokeDasharray="26 22" opacity=".9" />
        <g className="town-van">
          <g transform="translate(560 132) scale(.86)">
            <Van />
          </g>
        </g>
      </Scene>
    </div>
  );
}

/** Page not found: the van has pulled up at number 404, and there is no house on the plot. */
export function MissingHouseArt({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none relative overflow-hidden", className)}>
      <Scene viewBox="0 0 1440 330" className="relative left-1/2 h-auto w-[1040px] max-w-none -translate-x-1/2 sm:w-[1440px] min-[1440px]:w-full">
        <path d="M0 208c200-46 380-10 560-34s320 16 480-10 270 0 400 18v148H0Z" fill="#e9e1fe" opacity=".75" />
        <g transform="translate(0 110)">
          <Tree x={34} y={170} s={0.95} />
          <Home x={78} w={128} h={76} roof={C.mid} />
          <Tree x={246} y={170} s={0.75} tone="#dcd1fe" />
          <Home x={288} w={148} h={84} roof={C.roof} lit />
          <Home x={1006} w={148} h={78} roof={C.brand} lit />
          <Tree x={1200} y={170} s={0.8} tone="#dcd1fe" />
          <Home x={1244} w={112} h={90} roof={C.mid} />
          <Tree x={1404} y={170} s={1} />
        </g>
        {/* Where the house should be. */}
        <g fill="none" stroke={C.mid} strokeWidth="3.5" strokeDasharray="11 10" strokeLinecap="round" strokeLinejoin="round" className="town-ring">
          <path d="M600 276V156M840 276V156M580 156 720 66l140 90ZM622 184h50v40h-50ZM768 184h50v40h-50Z" />
        </g>
        {/* Its number is still at the kerb. */}
        <path d="M896 278v-66" stroke={C.mid} strokeWidth="7" strokeLinecap="round" />
        <rect x="858" y="176" width="76" height="42" rx="9" fill={C.brand} />
        <text x="896" y="205" textAnchor="middle" fontSize="24" fontWeight="700" letterSpacing="1" fill="#fff">
          404
        </text>
        <path d="M0 278h1440v52H0Z" fill="#ddd1fd" />
        <path d="M0 278h1440" stroke="#fff" strokeWidth="3" />
        <path d="M0 310h1440" stroke="#fff" strokeWidth="2.5" strokeDasharray="26 22" opacity=".9" />
        {/* The cleaner, checking the map where the front door should be. */}
        <g transform="translate(417.6 35.6) scale(1.35)">
          <circle cx="224" cy="104" r="11" fill={C.soft} />
          <path d="M213 101c0-15 22-15 22 0 4 0 5 3 3 5h-26c-2-2-2-5 1-5Z" fill={C.brand} />
          <path d="M206 150c0-36 36-36 36 0v6h-36Z" fill={C.roof} />
          <path d="M210 154h12l-1 27h-9ZM226 154h12l-2 27h-9Z" fill={C.plum} />
          <path d="M210 132 222 145M238 132 248 145" stroke={C.roof} strokeWidth="8" strokeLinecap="round" />
          <path d="m214 134 13 5 13-5 13 5v24l-13-5-13 5-13-5Z" fill="#fff" stroke={C.mid} strokeWidth="2" strokeLinejoin="round" />
          <path d="M227 139v24M240 134v24" stroke={C.soft} strokeWidth="2" />
          <path d="m219 152 6-5 8 5 6-6" fill="none" stroke={C.brand} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="246" cy="148" r="3" fill={C.brand} />
          <g className="town-letter">
            <path d="M216 52h16c6 0 10 4 10 10v11c0 6-4 10-10 10h-3l-5 7-5-7h-3c-6 0-10-4-10-10V62c0-6 4-10 10-10Z" fill="#fff" stroke={C.soft} strokeWidth="2" />
            <text x="224" y="74.5" textAnchor="middle" fontSize="19" fontWeight="700" fill={C.brand}>
              ?
            </text>
          </g>
        </g>
        <g transform="translate(446 226)">
          <Van />
        </g>
        <Spark x={560} y={36} s={22} fill={C.roof} />
        <Spark x={880} y={62} s={15} fill={C.mid} />
      </Scene>
    </div>
  );
}

/** Jobs an owner could hand off, each beside the agent that takes it (TEAM.tasks says how). */
const PEGGED = [
  { agent: "retention", lines: ["Win back", "a regular"] },
  { agent: "sales", lines: ["Follow up", "on a quote"] },
  { agent: "dispatch", lines: ["Cover a", "call-out"] },
  { agent: "recruiter", lines: ["Screen", "applicants"] },
  { agent: "customer-care", lines: ["Move a", "Friday clean"] },
] as const;

/** The line sags between its poles; anything pegged to it hangs from here. */
const lineAt = (x: number) => {
  const t = (x - 40) / 1120;
  return 34 + 4 * 46 * t * (1 - t);
};

/** The line's own slope there, so whatever hangs from two pegs sits square to it. */
const tiltAt = (x: number) => `rotate(${((Math.atan((184 / 1120) * (1 - (2 * (x - 40)) / 1120)) * 180) / Math.PI).toFixed(2)} ${x} ${lineAt(x).toFixed(2)})`;

function Peg({ x, y }: { x: number; y: number }) {
  return <rect x={x - 3.5} y={y - 9} width="7" height="20" rx="2.5" fill={C.brand} />;
}

/** The closing question: a washing line with the week's jobs on it, waiting to be taken down. A phone shows the middle. */
export function WashingLineArt({ className, narrow = false }: { className?: string; narrow?: boolean }) {
  const id = useId().replace(/:/g, "");
  return (
    <Scene viewBox={narrow ? "296 40 608 210" : "0 0 1200 262"} className={className} visible={!narrow}>
      <g stroke={C.mid} strokeLinecap="round">
        <path d="M40 22v236M1160 22v236" strokeWidth="9" />
        <path d="M16 34h48M1136 34h48" strokeWidth="7" />
      </g>
      <path d="M40 34Q600 126 1160 34" fill="none" stroke={C.roof} strokeWidth="3" />
      {/* The day's cloths, between the jobs. */}
      {[285, 495, 705, 915].map((x, index) => {
        const y = lineAt(x);
        return (
          <g key={x} transform={tiltAt(x)}>
            <g className="town-sway" style={{ animationDelay: `${index * -1.3}s` }}>
              <path d={`M${x - 24} ${y}h48l2 62c-8 6-16-4-26 1s-18 5-26-1Z`} fill={index % 2 ? C.soft : C.mid} />
              <path d={`M${x - 24} ${y + 46}h49l1 7h-51Z`} fill="#fff" opacity=".7" />
              <Peg x={x - 17} y={y} />
              <Peg x={x + 17} y={y} />
            </g>
          </g>
        );
      })}
      {PEGGED.map((job, index) => {
        const x = 180 + index * 210;
        const y = lineAt(x);
        return (
          <g key={job.agent} transform={tiltAt(x)}>
            <g className="town-sway" style={{ animationDelay: `${index * -0.9}s` }}>
              <rect x={x - 72} y={y + 5} width="144" height="132" rx="12" fill={C.brand} opacity=".1" />
              <rect x={x - 72} y={y} width="144" height="132" rx="12" fill={C.wall} stroke={C.edge} strokeWidth="2" />
              <clipPath id={`${id}-${index}`}>
                <circle cx={x} cy={y + 41} r="23" />
              </clipPath>
              <image href={agentPortrait(job.agent)} x={x - 23} y={y + 18} width="46" height="46" clipPath={`url(#${id}-${index})`} />
              <text x={x} y={y + 89} textAnchor="middle" fontSize="18" fontWeight="600" letterSpacing="-.3" fill={C.plum}>
                <tspan x={x}>{job.lines[0]}</tspan>
                <tspan x={x} dy="22">
                  {job.lines[1]}
                </tspan>
              </text>
              <Peg x={x - 46} y={y} />
              <Peg x={x + 46} y={y} />
            </g>
          </g>
        );
      })}
    </Scene>
  );
}

/** "What's waiting on your phone?": it lights up on the counter, beside the day's things. */
export function PhoneArt({ className }: { className?: string }) {
  return (
    <Scene viewBox="0 0 380 210" className={className} visible>
      <ellipse cx="196" cy="104" rx="176" ry="90" fill={C.pale} opacity=".55" />
      <Pane x={52} y={30} w={74} h={66} />
      <path d="M46 101h86" stroke={C.mid} strokeWidth="5" strokeLinecap="round" />
      <path d="M10 170h360" stroke={C.soft} strokeWidth="10" strokeLinecap="round" />
      <Spray x={92} y={161} s={1} />
      <Bucket x={52} y={161} s={0.8} />
      <g className="town-buzz">
        <g transform="rotate(-7 196 110)">
          <rect x="158" y="38" width="76" height="128" rx="14" fill={C.plum} />
          <rect x="163" y="43" width="66" height="118" rx="10" fill={C.wall} />
          <rect x="169" y="56" width="54" height="25" rx="7" fill={C.brand} />
          <path d="M176 65h32M176 72h22" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
          <rect x="169" y="87" width="54" height="25" rx="7" fill={C.pale} />
          <path d="M176 96h36M176 103h18" stroke={C.mid} strokeWidth="3" strokeLinecap="round" />
          <rect x="169" y="118" width="54" height="25" rx="7" fill={C.pale} />
          <path d="M176 127h26M176 134h34" stroke={C.mid} strokeWidth="3" strokeLinecap="round" />
        </g>
      </g>
      <g fill="none" stroke={C.brand} strokeWidth="4" strokeLinecap="round" className="town-ring">
        <path d="M252 62c8 7 11 16 9 26M266 48c13 11 18 27 15 44" />
        <path d="M137 76c-6 8-7 17-3 26M122 66c-10 14-11 30-4 45" />
      </g>
      {/* A mug, still hot. */}
      <path d="M296 126h44v30c0 5-4 9-9 9h-26c-5 0-9-4-9-9Z" fill={C.roof} />
      <path d="M340 134h7c9 0 9 19 0 19h-7" fill="none" stroke={C.roof} strokeWidth="5" />
      <path d="M310 115c-5-6 5-9 0-16M325 115c-5-6 5-9 0-16" fill="none" stroke={C.mid} strokeWidth="3.5" strokeLinecap="round" className="evening-smoke" />
      <Spark x={338} y={36} s={20} fill={C.roof} />
    </Scene>
  );
}

/** "What your customers and cleaners see": a cleaner at the door, the van at the kerb. */
export function ArrivalArt({ className }: { className?: string }) {
  return (
    <Scene viewBox="0 0 440 210" className={className} visible>
      <path d="M0 176c60-60 150-86 226-70s140-20 214 22v52H0Z" fill={C.pale} opacity=".55" />
      <Tree x={24} y={180} s={0.85} />
      <g transform="translate(30 107)">
        <Van />
      </g>
      <rect x="268" y="66" width="150" height="114" fill={C.wall} stroke={C.edge} strokeWidth="2" />
      <path d="M254 70 343 12l89 58Z" fill={C.brand} />
      <Pane x={364} y={92} w={36} h={38} />
      {/* The door is open and the hall light is on. */}
      <rect x="288" y="96" width="48" height="84" rx="2" fill={C.brand} />
      <path d="M288 96l-17 8v74l17 2Z" fill={C.roof} />
      <circle cx="275" cy="146" r="2.5" fill="#fff" />
      <circle cx="318" cy="124" r="9" fill="#fff" />
      <path d="M302 180v-24c0-24 32-24 32 0v24Z" fill="#fff" />
      {/* The cleaner, caddy in hand. */}
      <circle cx="224" cy="104" r="11" fill={C.soft} />
      <path d="M213 101c0-15 22-15 22 0 4 0 5 3 3 5h-26c-2-2-2-5 1-5Z" fill={C.brand} />
      <path d="M206 150c0-36 36-36 36 0v6h-36Z" fill={C.roof} />
      <path d="M210 154h12l-1 27h-9ZM226 154h12l-2 27h-9Z" fill={C.plum} />
      <path d="M216 126h16v28h-16Z" fill="#fff" />
      <g className="town-wave">
        <path d="M238 130 254 112" stroke={C.roof} strokeWidth="8" strokeLinecap="round" />
        <circle cx="256" cy="109" r="4.5" fill={C.soft} />
      </g>
      <path d="M210 130 198 150" stroke={C.roof} strokeWidth="8" strokeLinecap="round" />
      <path d="M186 158c0-12 22-12 22 0" fill="none" stroke={C.deep} strokeWidth="3" />
      <rect x="180" y="158" width="34" height="19" rx="3" fill={C.brand} />
      <path d="M186 158v-9h6v9M201 158v-7h7v7" fill="#fff" stroke={C.soft} strokeWidth="1.5" />
      <path d="M4 182h432" stroke={C.soft} strokeWidth="6" strokeLinecap="round" />
      <Spark x={222} y={42} s={18} fill={C.mid} />
      <Spark x={250} y={22} s={11} fill={C.roof} />
    </Scene>
  );
}

/** Trust: a key rack. Each hook has its own label, and one key is out, signed for. */
export function KeysArt({ className }: { className?: string }) {
  const hooks = [70, 132, 194, 256, 318];
  return (
    <Scene viewBox="0 0 390 220" className={className} visible>
      <ellipse cx="196" cy="116" rx="184" ry="92" fill={C.pale} opacity=".5" />
      <rect x="28" y="34" width="332" height="46" rx="10" fill={C.wall} stroke={C.soft} strokeWidth="2.5" />
      <path d="M44 48h52M44 58h34" stroke={C.pale} strokeWidth="5" strokeLinecap="round" />
      {hooks.map((x, index) => {
        const out = index === 3;
        const tone = index % 2 ? C.mid : C.soft;
        return (
          <g key={x}>
            <circle cx={x} cy="66" r="5" fill={C.roof} />
            <path d={`M${x} 68v11c0 6 8 6 8 0`} fill="none" stroke={C.roof} strokeWidth="3" strokeLinecap="round" />
            {out ? (
              <rect x={x - 21} y="94" width="42" height="24" rx="6" fill="none" stroke={C.mid} strokeWidth="2" strokeDasharray="4 5" />
            ) : (
              <g transform={`translate(${x + 3} 82)`}>
                <circle cy="13" r="11" fill="none" stroke={tone} strokeWidth="6" />
                <path d="M0 25v38M0 50h10M0 60h8" stroke={tone} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            )}
          </g>
        );
      })}
      <g transform="translate(262 158) rotate(-62)">
        <circle r="14" fill="none" stroke={C.brand} strokeWidth="8" />
        <path d="M0 15v50M0 48h13M0 61h10" stroke={C.brand} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <circle cx="236" cy="188" r="15" fill={C.deep} />
      <path d="m229 188 5 5 9-10" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <Spark x={356} y={112} s={18} fill={C.roof} />
    </Scene>
  );
}

/** Questions: a front door with the light on, supplies on the step and post in the box. */
export function DoorstepArt({ className }: { className?: string }) {
  return (
    <Scene viewBox="0 0 420 330" className={className} visible>
      <ellipse cx="208" cy="188" rx="200" ry="128" fill={C.pale} opacity=".5" />
      <path d="M118 78 208 26l90 52Z" fill={C.brand} />
      <rect x="132" y="78" width="152" height="210" fill={C.wall} stroke={C.edge} strokeWidth="2" />
      <rect x="152" y="96" width="112" height="192" rx="4" fill={C.soft} />
      <rect x="160" y="104" width="96" height="184" rx="3" fill={C.roof} />
      <rect x="172" y="118" width="72" height="58" rx="3" fill={C.pale} />
      <path d="M208 118v58M172 147h72" stroke={C.roof} strokeWidth="4" />
      <rect x="172" y="192" width="72" height="78" rx="3" fill="none" stroke={C.mid} strokeWidth="3" />
      <circle cx="244" cy="206" r="5" fill="#fff" />
      {/* The porch lamp. */}
      <path d="M302 118v-14h18" fill="none" stroke={C.mid} strokeWidth="4" strokeLinecap="round" />
      <path d="M310 106h20l5 22h-30Z" fill={C.brand} />
      <ellipse cx="320" cy="142" rx="30" ry="24" fill={C.mid} opacity=".22" />
      {/* The letterbox. */}
      <rect x="62" y="212" width="8" height="78" fill={C.mid} />
      <path d="M36 212v-20c0-24 60-24 60 0v20Z" fill={C.wall} stroke={C.soft} strokeWidth="2.5" />
      <g className="town-letter">
        <rect x="46" y="172" width="40" height="27" rx="3" fill="#fff" stroke={C.mid} strokeWidth="2" />
        <path d="m47 174 19 14 19-14" fill="none" stroke={C.mid} strokeWidth="2" />
      </g>
      <path d="M36 194h60v18H36Z" fill={C.roof} />
      <path d="M96 200h10v-16h8" fill="none" stroke={C.brand} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      {/* On the step. */}
      <path d="M112 288h192l14 18H98Z" fill={C.soft} />
      <path d="M168 288h80l5 9h-90Z" fill={C.brand} opacity=".5" />
      <Bucket x={316} y={300} s={1.15} />
      <Spray x={362} y={300} s={1.1} />
      <path d="M330 262 366 160" stroke={C.mid} strokeWidth="5" strokeLinecap="round" />
      <path d="M8 308h404" stroke={C.soft} strokeWidth="6" strokeLinecap="round" />
      <Spark x={344} y={48} s={22} fill={C.roof} />
      <Spark x={68} y={88} s={15} fill={C.mid} />
    </Scene>
  );
}

/** Book a call: two people, two mugs and a week to look at. */
export function TableTalkArt({ className }: { className?: string }) {
  return (
    <Scene viewBox="0 0 420 290" className={className} visible>
      <path d="M40 92 210 12l170 80Z" fill={C.brand} />
      <rect x="56" y="92" width="308" height="180" fill={C.wall} stroke={C.edge} strokeWidth="2" />
      <rect x="70" y="106" width="280" height="166" rx="6" fill={C.mist} />
      {/* The week on the wall, with a time picked. */}
      <rect x="166" y="116" width="88" height="66" rx="6" fill="#fff" stroke={C.soft} strokeWidth="2" />
      <path d="M166 122c0-4 2-6 6-6h76c4 0 6 2 6 6v8h-88Z" fill={C.roof} />
      {[0, 1, 2].map((row) => [0, 1, 2, 3, 4].map((col) => <rect key={`${row}-${col}`} x={174 + col * 15} y={137 + row * 14} width="11" height="9" rx="2" fill={row === 1 && col === 3 ? C.brand : C.pale} />))}
      <path d="M210 92v8" stroke={C.mid} strokeWidth="3" />
      {/* The owner and Selestial's side of the table. */}
      <circle cx="122" cy="172" r="18" fill={C.soft} />
      <path d="M104 171c-2-25 38-27 37-3-6 0-8-4-10-8-8 5-17 5-22 3-1 4-2 7-5 8Z" fill={C.plum} />
      <path d="M90 256v-26c0-42 62-42 62 0v26Z" fill={C.roof} />
      <path d="M146 224 176 234" stroke={C.roof} strokeWidth="13" strokeLinecap="round" />
      <circle cx="298" cy="172" r="18" fill={C.soft} />
      <path d="M280 170c0-26 36-26 36 0l3 16c-6 0-8-10-10-16-8 1-18-1-22-4-1 6-3 9-7 4Z" fill={C.deep} />
      <path d="M268 256v-26c0-42 62-42 62 0v26Z" fill={C.brand} />
      <path d="M274 224 246 232" stroke={C.brand} strokeWidth="13" strokeLinecap="round" />
      <g className="town-talk">
        <path d="M144 132h-34c-6 0-10-4-10-9s4-9 10-9h34c6 0 10 4 10 9s-4 9-10 9Z" fill="#fff" stroke={C.soft} strokeWidth="2" />
        <circle cx="117" cy="123" r="2.6" fill={C.brand} />
        <circle cx="127" cy="123" r="2.6" fill={C.brand} />
        <circle cx="137" cy="123" r="2.6" fill={C.brand} />
      </g>
      <rect x="84" y="238" width="252" height="10" rx="5" fill={C.mid} />
      <path d="M108 248h9v24h-9ZM303 248h9v24h-9Z" fill={C.mid} />
      <path d="M182 222h17v10c0 4-3 6-6 6h-5c-3 0-6-2-6-6ZM224 222h17v10c0 4-3 6-6 6h-5c-3 0-6-2-6-6Z" fill="#fff" stroke={C.roof} strokeWidth="2" />
      <path d="M20 274h380" stroke={C.soft} strokeWidth="6" strokeLinecap="round" />
      <Spark x={376} y={38} s={20} fill={C.roof} />
      <Spark x={28} y={52} s={14} fill={C.mid} />
    </Scene>
  );
}

/**
 * The agents page: a house with its front off, one floor per department and one room per agent. Read from the billing
 * catalog's own departments, so an agent added there moves in here.
 */
export function TeamHouse({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const left = 40;
  const width = 480;
  const floor = 112;
  const top = 118;
  const base = top + DEPARTMENT_VIEWS.length * floor;
  return (
    <Scene viewBox={`0 0 560 ${base + 26}`} className={className} visible>
      <rect x="404" y="34" width="30" height="66" fill={C.mid} />
      <path d="M419 24c-9-12 9-18 0-31" fill="none" stroke={C.soft} strokeWidth="6" strokeLinecap="round" className="evening-smoke" />
      <path d={`M${left - 28} ${top}L280 10l268 ${top - 10}Z`} fill={C.brand} />
      <circle cx="280" cy="74" r="20" fill="#fff" />
      <Spark x={267} y={61} s={26} fill={C.brand} />
      <rect x={left} y={top} width={width} height={base - top} fill={C.wall} stroke={C.soft} strokeWidth="3" />
      {DEPARTMENT_VIEWS.map((department, row) => {
        const y = top + row * floor;
        // The ground floor keeps a place for the front door.
        const last = row === DEPARTMENT_VIEWS.length - 1;
        const room = (last ? width - 150 : width) / department.agents.length;
        return (
          <g key={department.id}>
            <rect x={left} y={y} width={width} height={floor} fill={row % 2 ? "#f8f5ff" : C.mist} />
            {department.agents.map((agent, index) => {
              const cx = left + room * index + room / 2;
              const clip = `${id}-${agent.id}`;
              return (
                <g key={agent.id}>
                  {index > 0 ? <path d={`M${left + room * index} ${y}v${floor}`} stroke={C.soft} strokeWidth="3" /> : null}
                  <path d={`M${cx} ${y}v10`} stroke={C.mid} strokeWidth="2" />
                  <path d={`M${cx - 11} ${y + 18}c2-11 20-11 22 0Z`} fill={C.roof} />
                  <clipPath id={clip}>
                    <circle cx={cx} cy={y + 53} r="27" />
                  </clipPath>
                  <circle cx={cx} cy={y + 53} r="31" fill="#fff" />
                  <image href={agentPortrait(agent.id)} x={cx - 27} y={y + 26} width="54" height="54" clipPath={`url(#${clip})`} />
                  <text x={cx} y={y + 101} textAnchor="middle" fontSize="13.5" fontWeight="600" fill={C.plum}>
                    {agent.name}
                  </text>
                </g>
              );
            })}
            {last ? (
              <g>
                <path d={`M${left + width - 150} ${y}v${floor}`} stroke={C.soft} strokeWidth="3" />
                <rect x={left + width - 104} y={y + 28} width="54" height={floor - 28} rx="3" fill={C.brand} />
                <rect x={left + width - 94} y={y + 38} width="34" height="26" rx="2" fill={C.pale} />
                <circle cx={left + width - 59} cy={y + 76} r="3" fill="#fff" />
              </g>
            ) : null}
            <path d={`M${left} ${y}h${width}`} stroke={C.soft} strokeWidth="5" />
          </g>
        );
      })}
      <Tree x={16} y={base + 2} s={1.05} />
      <Tree x={546} y={base + 2} s={0.85} tone="#dcd1fe" />
      <path d={`M-20 ${base + 3}h600`} stroke={C.soft} strokeWidth="7" strokeLinecap="round" />
    </Scene>
  );
}
