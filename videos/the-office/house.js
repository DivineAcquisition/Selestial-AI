/* eslint-disable @typescript-eslint/no-unused-vars -- film.js uses these: both are plain scripts on one page */
/* The drawn world: a townhouse cut open, one floor for each agent, with a glass tube that carries the work; the owner's home next door;
   and a white and lavender town. World units are pixels at a zoom of 1. */
const RW = 900, RH = 900, SLAB = 44, FLOORS = 4, FY = (i) => i * (RH + SLAB), TX = 806, GROUND = FY(FLOORS) + 6;
const THEMES = [
  { id: "sales", name: "Sales", wall: ["#fbf9ff", "#dccdff"], deep: "#7a50f5", soft: "#c3adff", floor: "#8a63f2" },
  { id: "dispatch", name: "Dispatch", wall: ["#fffbf1", "#fce3b0"], deep: "#e09a2b", soft: "#f8cd7d", floor: "#dba552" },
  { id: "recruiter", name: "Recruiter", wall: ["#f4fdf9", "#bfeeda"], deep: "#2fa87a", soft: "#8fdcbd", floor: "#57b792" },
  { id: "customer-care", name: "Care", wall: ["#f5f9ff", "#c4d9ff"], deep: "#4a7ff0", soft: "#9dc0ff", floor: "#74a0f2" },
];
const rng = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
const svg = (x, y, w, h, body, z = 0, extra = "") => `<svg style="left:${x}px;top:${y}px;z-index:${z};${extra}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const plant = (x, y, s = 1, leaf = "#46c596", dark = "#2fa87a") => `<g transform="translate(${x} ${y}) scale(${s})"><g fill="${leaf}"><path d="M0-40C-46-58-62-104-50-140-14-126 4-86 0-40Z"/><path d="M0-40C46-58 62-104 50-140 14-126-4-86 0-40Z" fill="${dark}"/><path d="M0-40C-20-86-14-138 2-172 20-138 18-86 0-40Z"/></g><path d="M-34-44H34L26 0H-26Z" fill="#fff"/><path d="M-38-52H38V-36H-38Z" fill="#fff" stroke="rgba(60,30,150,.14)" stroke-width="2"/></g>`;
/** The back of a room. Each floor has its own wallpaper. */
function roomBack(t, i) {
  const paper = [
    Array.from({ length: 9 }, (_, k) => `<path d="M${k * 100 + 50} 0V${RH - 120}" stroke="${t.soft}" stroke-opacity=".3" stroke-width="3"/>`).join(""),
    Array.from({ length: 8 }, (_, k) => `<path d="M0 ${k * 110 + 40}H${RW}M${k * 128 + 30} 0V${RH - 120}" stroke="${t.soft}" stroke-opacity=".3" stroke-width="3" stroke-dasharray="16 14"/>`).join(""),
    Array.from({ length: 70 }, (_, k) => `<circle cx="${(k % 10) * 100 + (Math.floor(k / 10) % 2) * 50}" cy="${Math.floor(k / 10) * 112 + 40}" r="9" fill="${t.soft}" opacity=".32"/>`).join(""),
    Array.from({ length: 9 }, (_, k) => `<path d="M${k * 120 - 60} 0L${k * 120 + 340} ${RH - 120}" stroke="#fff" stroke-opacity=".6" stroke-width="26"/>`).join(""),
  ][i];
  return `<defs><linearGradient id="wl${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.wall[0]}"/><stop offset="1" stop-color="${t.wall[1]}"/></linearGradient><linearGradient id="fl${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.floor}"/><stop offset="1" stop-color="${t.deep}"/></linearGradient><radialGradient id="gl${i}"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
  <rect width="${RW}" height="${RH}" fill="url(#wl${i})"/>${paper}<circle cx="400" cy="380" r="560" fill="url(#gl${i})" opacity=".8"/><path d="M0 0H${RW}V24H0Z" fill="${t.soft}" opacity=".7"/>
  <path d="M0 ${RH - 120}H${RW}V${RH}H0Z" fill="url(#fl${i})"/><path d="M0 ${RH - 120}H${RW}V${RH - 106}H0Z" fill="#fff"/>${[0, 1, 2].map((k) => `<path d="M0 ${RH - 80 + k * 28}H${RW}" stroke="#fff" stroke-opacity=".16" stroke-width="3"/>`).join("")}
  <ellipse cx="400" cy="${RH - 44}" rx="350" ry="30" fill="#6838ef" opacity=".5"/><ellipse cx="400" cy="${RH - 44}" rx="312" ry="24" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="4"/>`;
}
const desk = (t) => `<rect x="118" y="700" width="560" height="26" rx="13" fill="#fff"/><path d="M118 713h560v13a13 13 0 0 1-13 13H131a13 13 0 0 1-13-13Z" fill="#d3c4f8"/><path d="M150 739h22l-8 116h-16ZM624 739h22l2 116h-16Z" fill="#fff"/><rect x="476" y="739" width="142" height="92" rx="10" fill="#fff"/><path d="M476 785h142" stroke="#d9ccfa" stroke-width="4"/><rect x="530" y="757" width="34" height="8" rx="4" fill="${t.deep}"/><rect x="530" y="802" width="34" height="8" rx="4" fill="${t.deep}"/>`;
const MUG = (x, c) => `<rect x="${x}" y="664" width="40" height="38" rx="7" fill="${c}"/><path d="M${x + 40} 673h8a10 10 0 0 1 0 20h-8" fill="none" stroke="${c}" stroke-width="6"/>`;
const mouthD = (i) => `M${TX} ${FY(i) + 470}V${FY(i) + 560}C${TX} ${FY(i) + 660} ${TX - 20} ${FY(i) + 676} ${TX - 118} ${FY(i) + 676}`;
const glassTube = (d, w = 74) => `<path d="${d}" fill="none" stroke="#6838ef" stroke-opacity=".34" stroke-width="${w + 10}"/><path d="${d}" fill="none" stroke="#f3edff" stroke-opacity=".86" stroke-width="${w}"/><path d="${d}" fill="none" stroke="#d3c2ff" stroke-opacity=".6" stroke-width="${w - 16}"/>`;
const shine = (d, x = -21, y = 0) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="7" transform="translate(${x} ${y})"/>`;
const tree = (x, y, s, c = "#c6b1ff", d = "#a88bf7") => `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-13" y="-170" width="26" height="170" fill="#7a5be0"/><circle cy="-270" r="140" fill="${d}"/><circle cx="28" cy="-300" r="100" fill="${c}"/><circle cx="50" cy="-326" r="50" fill="#fff" opacity=".4"/></g>`;
const cloud = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><g fill="#e2d7ff"><rect x="-260" y="14" width="520" height="86" rx="43"/><circle cx="-90" cy="14" r="82"/><circle cx="60" cy="-12" r="112"/></g><g fill="#fff"><rect x="-260" y="0" width="520" height="80" rx="40"/><circle cx="-90" cy="0" r="78"/><circle cx="60" cy="-26" r="108"/></g></g>`;
/** A person at the table, in the agents' own flat style. id lets the mouth change. */
const person = (id, x, y, s, { skin, dark, hair, shirt, cut }) => `<g transform="translate(${x} ${y}) scale(${s})"><g id="${id}"><path d="M-128 210C-128 118-74 84 0 84S128 118 128 210Z" fill="${shirt}"/><path d="M-34 48H34V96C34 116-34 116-34 96Z" fill="${dark}"/>${cut === "bun" ? `<circle cx="4" cy="-112" r="36" fill="${hair}"/>` : ""}${cut === "long" ? `<path d="M-86-10C-96-104 96-104 86-10L92 92H56L50-10H-50L-56 92H-92Z" fill="${hair}"/>` : ""}<circle cx="-70" cy="2" r="15" fill="${skin}"/><circle cx="70" cy="2" r="15" fill="${skin}"/><path d="M-68-26C-68-84 68-84 68-26V14C68 60 32 82 0 82S-68 60-68 14Z" fill="${skin}"/><path d="M-76-6C-84-92-30-104 4-100 62-104 88-66 76-6 66-40 44-52 6-50-34-50-62-40-76-6Z" fill="${hair}"/><circle cx="-26" cy="8" r="6.500" fill="#2a1a3e"/><circle cx="26" cy="8" r="6.500" fill="#2a1a3e"/><path d="M-36-10q10-8 20-3M16-13q10-5 20 3" fill="none" stroke="${hair}" stroke-width="5" stroke-linecap="round"/><circle cx="-42" cy="30" r="11" fill="#ff8f8f" opacity=".28"/><circle cx="42" cy="30" r="11" fill="#ff8f8f" opacity=".28"/><path class="flat" d="M-13 45Q0 40 13 45" fill="none" stroke="#5c2a2a" stroke-width="5" stroke-linecap="round"/><path class="glad" d="M-20 38Q0 62 20 38Z" fill="#fff" stroke="#5c2a2a" stroke-width="4" stroke-linejoin="round"/></g></g>`;
