/**
 * The street behind the hero, drawn for it: three houses on one evening. White houses, violet roofs. Priya's window lights when
 * the offer reaches her, and in the owner's house two people are at the table. Decorative: the cards say it in words.
 *
 * `id` keeps the gradients apart when the scene is drawn twice (whole on a desk, the owner's house on a phone).
 */
const WALL = "#ffffff";
const EDGE = "#ddd2fb";
const ROOF = "#8e6df6";
const ROOF_OWNER = "#6838ef";
const FRAME = "#cfc2ff";
const DARK_PANE = "#ece6ff";
const WOOD = "#a88dff";

function Window({ x, y, w, h, fill, className, bars = true }: { x: number; y: number; w: number; h: number; fill: string; className?: string; bars?: boolean }) {
  return (
    <g>
      <rect x={x - 4} y={y - 4} width={w + 8} height={h + 8} rx="4" fill={FRAME} />
      <rect x={x} y={y} width={w} height={h} rx="1.5" fill={DARK_PANE} />
      <rect x={x} y={y} width={w} height={h} rx="1.5" fill={fill} className={className} />
      {bars ? <path d={`M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}`} stroke={FRAME} strokeWidth="3" /> : null}
      <rect x={x - 8} y={y + h + 4} width={w + 16} height="5" rx="2" fill={FRAME} />
    </g>
  );
}

function Tree({ x, y, s = 1, tone = "#d3c6fd" }: { x: number; y: number; s?: number; tone?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-4" y="-34" width="8" height="36" rx="3" fill={WOOD} />
      <path d="M0-128c22 0 32 18 28 36 16 8 16 34-2 42-8 12-44 12-52 0-18-8-18-34-2-42-4-18 6-36 28-36Z" fill={tone} />
      <path d="M8-118c12 6 16 18 12 30 12 8 12 24 0 32" fill="none" stroke="#ffffff" strokeOpacity=".8" strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

export function EveningStreet({ id, viewBox = "0 0 1440 560", className }: { id: string; viewBox?: string; className?: string }) {
  const url = (name: string) => `url(#${id}-${name})`;
  return (
    <svg viewBox={viewBox} aria-hidden focusable="false" className={className} style={{ overflow: "visible" }}>
      <defs>
        <linearGradient id={`${id}-warm`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8a63fb" />
          <stop offset="1" stopColor="#5a2ee0" />
        </linearGradient>
        <linearGradient id={`${id}-low`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#cdbdff" />
          <stop offset="1" stopColor="#e6dcff" />
        </linearGradient>
        <linearGradient id={`${id}-ground`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e6dcfd" />
          <stop offset="1" stopColor="#f3eefe" />
        </linearGradient>
        <linearGradient id={`${id}-far`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9e2fe" />
          <stop offset="1" stopColor="#e0d6fc" />
        </linearGradient>
        <linearGradient id={`${id}-cone`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8e6df6" stopOpacity=".3" />
          <stop offset="1" stopColor="#8e6df6" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${id}-glow`}>
          <stop offset="0" stopColor="#8e6df6" stopOpacity=".38" />
          <stop offset="1" stopColor="#8e6df6" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* The rest of town, far off. It drifts a little against the street as the pointer moves. */}
      <g className="evening-far">
        <path d="M-900 440c300-70 520-20 760-56s420 20 660-22 420 34 640-4 460-30 1240 40v170H-900Z" fill="#e9e1fe" opacity=".5" />
        <path
          d="M-900 462h820l0-26 34-24 34 24v26h52v-40l28-20 28 20v40h90v-22l40-28 40 28v22h66v-52h34v52h58v-34l34-22 34 22v34h84v-24l38-26 38 26v24h50v-46l26-18 26 18v46h92v-30l36-24 36 24v30h66v-44h30v44h60v-26l36-26 36 26v26h54v-40l30-20 30 20v40h1100v110H-900Z"
          fill={url("far")}
        />
      </g>

      <path d="M-900 520c500-16 900-6 1600-10s1300 2 1700 8v120H-900Z" fill={url("ground")} />

      <Tree x={24} y={524} s={0.95} />
      <Tree x={452} y={522} s={0.8} tone="#dcd1fe" />
      <Tree x={906} y={522} s={1} />
      <Tree x={1424} y={526} s={1.1} />

      {/* Jo's place: the lamp is low. */}
      <g>
        <rect x="112" y="400" width="244" height="122" fill={WALL} stroke={EDGE} strokeWidth="2" />
        <rect x="286" y="338" width="24" height="50" fill={WOOD} />
        <path d="M92 404 234 318l142 86Z" fill={ROOF} />
        <path d="M92 404h284" stroke={FRAME} strokeWidth="4" strokeLinecap="round" />
        <Window x={140} y={426} w={56} h={46} fill={url("low")} />
        <rect x="222" y="436" width="42" height="86" rx="3" fill={FRAME} />
        <circle cx="256" cy="482" r="2.5" fill="#6838ef" />
        <Window x={290} y={426} w={42} h={46} fill={DARK_PANE} />
      </g>

      {/* Priya's place: a flat, two floors. Her window comes on. */}
      <g>
        <ellipse cx="640" cy="404" rx="130" ry="90" fill={url("glow")} className="evening-on" />
        <rect x="560" y="342" width="264" height="180" fill={WALL} stroke={EDGE} strokeWidth="2" />
        <rect x="548" y="330" width="288" height="16" rx="3" fill={ROOF} />
        <path d="M560 432h264" stroke={FRAME} strokeOpacity=".7" strokeWidth="4" />
        <Window x={592} y={366} w={88} h={48} fill={url("warm")} className="evening-on" />
        <Window x={724} y={366} w={66} h={48} fill={DARK_PANE} />
        <Window x={592} y={456} w={52} h={42} fill={DARK_PANE} />
        <rect x="674" y="450" width="44" height="72" rx="3" fill={FRAME} />
        <path d="M664 446h64l-8-12h-48Z" fill={WOOD} />
        <Window x={748} y={456} w={48} h={42} fill={url("low")} />
      </g>

      {/* The owner's place: dinner is on the table. */}
      <g>
        <ellipse cx="1140" cy="462" rx="210" ry="120" fill={url("glow")} />
        <g fill="none" stroke="#b39eff" strokeWidth="7" strokeLinecap="round" strokeOpacity=".5">
          <path d="M1301 296c-10-14 10-22 0-38s8-20 2-34" className="evening-smoke" />
        </g>
        <rect x="1286" y="304" width="30" height="66" fill={WOOD} />
        <rect x="1010" y="386" width="346" height="136" fill={WALL} stroke={EDGE} strokeWidth="2" />
        <path d="M986 392 1130 296h120l130 96Z" fill={ROOF_OWNER} />
        <path d="M986 392h394" stroke={FRAME} strokeWidth="5" strokeLinecap="round" />
        <path d="M1150 340h70v38h-70Z" fill="#ffffff" />
        <path d="m1140 342 45-30 45 30Z" fill={ROOF_OWNER} stroke="#ffffff" strokeWidth="3" strokeLinejoin="round" />
        <rect x="1168" y="346" width="34" height="26" fill={url("warm")} />
        {/* The dining room. */}
        <Window x={1036} y={410} w={172} h={82} fill={url("warm")} bars={false} />
        <g fill="#ffffff">
          <path d="M1122 410v14" stroke="#ffffff" strokeWidth="2.5" />
          <path d="M1108 434c2-14 26-14 28 0Z" />
          <rect x="1078" y="467" width="88" height="5" rx="2.5" />
          <path d="M1088 472h5v20h-5zM1151 472h5v20h-5z" />
          <circle cx="1068" cy="444" r="8.5" />
          <path d="M1053 492v-22c0-20 30-20 30 0l12-4 2 6-14 7v13Z" />
          <circle cx="1177" cy="446" r="8" />
          <path d="M1192 492v-22c0-18-29-18-29 0l-10-6-3 5 13 10v13Z" />
          <path d="M1112 467c0-9 20-9 20 0Z" />
        </g>
        <g fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeOpacity=".9">
          <path d="M1118 455c-3-4 3-6 0-10M1126 455c-3-4 3-6 0-10" className="evening-smoke" />
        </g>
        <rect x="1240" y="432" width="48" height="90" rx="3" fill="#6838ef" />
        <rect x="1250" y="442" width="28" height="24" rx="2" fill="#e6dcff" />
        <circle cx="1280" cy="484" r="3" fill="#e9e4ff" />
        <Window x={1308} y={424} w={30} h={42} fill={url("low")} bars={false} />
        <path d="M1232 522h64l10 14h-84Z" fill={FRAME} />
        <path d="M1040 524h170l70 40H960Z" fill="#8e6df6" opacity=".12" />
      </g>

      {/* A streetlamp between them. */}
      <g>
        <path d="M500 424 440 534h136L520 424Z" fill={url("cone")} />
        <path d="M530 526V432c0-14-22-14-22-2" fill="none" stroke={WOOD} strokeWidth="6" strokeLinecap="round" />
        <path d="M494 432h30l-6-10h-18Z" fill={WOOD} />
        <ellipse cx="509" cy="434" rx="10" ry="4" fill="#ffffff" />
      </g>

      {/* Fence and the road. */}
      <g stroke={WOOD} strokeWidth="4" strokeLinecap="round">
        <path d="M834 500h54M842 490v32M856 490v32M870 490v32M884 490v32" />
      </g>
      <path d="M-900 552h3300v300H-900Z" fill="#f3eefe" />
      <path d="M-900 552h3300" stroke="#ffffff" strokeWidth="2" />
    </svg>
  );
}

/** The light that carries the message: Jo to Dispatch, Dispatch to Priya, Priya's yes back, and on to the owner. */
export function EveningPaths({ className }: { className?: string }) {
  const paths = [
    { d: "M364 196C540 70 760 200 922 74", className: "evening-path evening-path-1" },
    { d: "M930 118C880 160 800 130 744 198", className: "evening-path evening-path-2" },
    { d: "M1018 116C1070 128 1120 138 1150 172", className: "evening-path evening-path-3" },
  ];
  return (
    <svg viewBox="0 0 1440 560" aria-hidden focusable="false" className={className} fill="none" strokeLinecap="round">
      {paths.map((path) => (
        <g key={path.d}>
          <path d={path.d} stroke="#8e6df6" strokeOpacity=".5" strokeWidth="2" strokeDasharray="1 9" />
          <path d={path.d} pathLength="100" stroke="#6838ef" strokeWidth="2.5" className={path.className} />
        </g>
      ))}
    </svg>
  );
}
