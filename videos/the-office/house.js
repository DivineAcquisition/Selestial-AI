/* eslint-disable @typescript-eslint/no-unused-vars -- film.js uses these: both are plain scripts on one page */
/* The townhouse: a tall cutaway drawn in the brand's violets. One floor for each agent, a glass tube down the side that carries the
   work, and a front that opens like a doll's house. World units are pixels at a zoom of 1. */
const RW = 900, RH = 900, SLAB = 44, FLOORS = 4, FY = (i) => i * (RH + SLAB), TX = 806, GROUND = FY(FLOORS) + 6;
const THEMES = [
  { id: "sales", name: "Sales", wall: ["#f6f1ff", "#d8c8ff"], deep: "#7a50f5", soft: "#c3adff", floor: "#8a63f2", rug: "#6838ef" },
  { id: "dispatch", name: "Dispatch", wall: ["#fff8e9", "#fbdfa6"], deep: "#e09a2b", soft: "#f8cd7d", floor: "#d39a4a", rug: "#6838ef" },
  { id: "recruiter", name: "Recruiter", wall: ["#effcf6", "#b7ebd5"], deep: "#2fa87a", soft: "#8fdcbd", floor: "#4fae88", rug: "#6838ef" },
  { id: "customer-care", name: "Care", wall: ["#eff5ff", "#bdd4ff"], deep: "#4a7ff0", soft: "#9dc0ff", floor: "#6a97ee", rug: "#6838ef" },
];
const rng = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
const svg = (x, y, w, h, body, z = 0, extra = "") => `<svg style="left:${x}px;top:${y}px;z-index:${z};${extra}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const plant = (x, y, s = 1, pot = "#fff", leaf = "#46c596", dark = "#2fa87a") => `<g transform="translate(${x} ${y}) scale(${s})"><g fill="${leaf}"><path d="M0-40C-46-58-62-104-50-140-14-126 4-86 0-40Z"/><path d="M0-40C46-58 62-104 50-140 14-126-4-86 0-40Z" fill="${dark}"/><path d="M0-40C-20-86-14-138 2-172 20-138 18-86 0-40Z"/></g><path d="M-34-44H34L26 0H-26Z" fill="${pot}"/><path d="M-38-52H38V-36H-38Z" fill="${pot}" stroke="rgba(60,30,150,.14)" stroke-width="2"/></g>`;
/** The back of a room: wall, window on the evening, shelf, lamp, floor. */
function roomBack(t, i) {
  return `<defs><linearGradient id="wl${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.wall[0]}"/><stop offset="1" stop-color="${t.wall[1]}"/></linearGradient><linearGradient id="sk${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a22c4"/><stop offset=".6" stop-color="#9b7bff"/><stop offset="1" stop-color="#ffd9b0"/></linearGradient><linearGradient id="fl${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.floor}"/><stop offset="1" stop-color="${t.deep}"/></linearGradient><radialGradient id="gl${i}"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
  <rect width="${RW}" height="${RH}" fill="url(#wl${i})"/>${Array.from({ length: 9 }, (_, k) => `<path d="M${k * 100 + 50} 0V${RH - 120}" stroke="${t.soft}" stroke-opacity=".28" stroke-width="3"/>`).join("")}
  <circle cx="400" cy="380" r="560" fill="url(#gl${i})" opacity=".75"/>
  <path d="M0 0H${RW}V26H0Z" fill="${t.soft}" opacity=".7"/>
  <path d="M0 ${RH - 120}H${RW}V${RH}H0Z" fill="url(#fl${i})"/><path d="M0 ${RH - 120}H${RW}V${RH - 106}H0Z" fill="#fff" opacity=".85"/>${[0, 1, 2].map((k) => `<path d="M0 ${RH - 80 + k * 28}H${RW}" stroke="#fff" stroke-opacity=".13" stroke-width="3"/>`).join("")}
  <ellipse cx="400" cy="${RH - 44}" rx="350" ry="30" fill="${t.rug}" opacity=".5"/><ellipse cx="400" cy="${RH - 44}" rx="312" ry="24" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="4"/>
  ${plant(66, RH - 104, 1.25, "#fff", i % 2 ? "#46c596" : "#8b66ff", i % 2 ? "#2fa87a" : "#6838ef")}`;
}
/** What stands in front of the agent: the desk and what's on it. */
const desk = (t) => `<rect x="118" y="700" width="560" height="26" rx="13" fill="#fff"/><path d="M118 713h560v13a13 13 0 0 1-13 13H131a13 13 0 0 1-13-13Z" fill="#d9ccfa"/><path d="M150 739h22l-8 116h-16ZM624 739h22l2 116h-16Z" fill="#fff"/><rect x="476" y="739" width="142" height="92" rx="10" fill="#fff"/><path d="M476 785h142" stroke="#d9ccfa" stroke-width="4"/><rect x="530" y="757" width="34" height="8" rx="4" fill="${t.deep}"/><rect x="530" y="802" width="34" height="8" rx="4" fill="${t.deep}"/>
  <rect x="150" y="668" width="40" height="34" rx="7" fill="${t.deep}"/><path d="M190 676h8a9 9 0 0 1 0 18h-8" fill="none" stroke="${t.deep}" stroke-width="6"/><path d="M516 700h132l-10-22H526Z" fill="#cbb8fa"/><rect x="520" y="696" width="124" height="7" rx="3" fill="#fff"/>`;
/** The tube: glass, from the attic to the ground, with a mouth on every desk. */
const mouthD = (i) => `M${TX} ${FY(i) + 470}V${FY(i) + 560}C${TX} ${FY(i) + 660} ${TX - 20} ${FY(i) + 676} ${TX - 118} ${FY(i) + 676}`;
const glass = (d, w = 74) => `<path d="${d}" fill="none" stroke="#5a2fdc" stroke-opacity=".35" stroke-width="${w + 10}"/><path d="${d}" fill="none" stroke="#e8deff" stroke-opacity=".78" stroke-width="${w}"/><path d="${d}" fill="none" stroke="#c9b5ff" stroke-opacity=".55" stroke-width="${w - 16}"/>`;
const shine = (d) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="7" transform="translate(-21 0)"/>`;
function brick(w, h, seed) { let o = ""; for (let i = 0; i < (w * h) / 26000; i++) { const x = Math.floor(rng(seed + i) * w / 58) * 58 + (i % 2) * 29, y = Math.floor(rng(seed + i + 500) * h / 30) * 30; o += `<rect x="${x}" y="${y}" width="46" height="17" rx="4" fill="#fff" opacity="${(.05 + .09 * rng(seed + i + 900)).toFixed(2)}"/>`; } return o; }
const pane = (x, y, w, h, lit) => `<rect x="${x - 14}" y="${y - 14}" width="${w + 28}" height="${h + 28}" rx="16" fill="#fff"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="${lit ? "#ffd98a" : "#2f1a86"}"/>${lit ? "" : `<path d="M${x + 14} ${y + h - 10}L${x + w * .55} ${y + 10}h${w * .2}L${x + w * .34} ${y + h - 10}Z" fill="#fff" opacity=".1"/>`}<path d="M${x + w / 2} ${y}V${y + h}M${x} ${y + h * .45}H${x + w}" stroke="#fff" stroke-width="9"/><rect x="${x - 26}" y="${y + h + 12}" width="${w + 52}" height="20" rx="8" fill="#e5daff"/>`;
/** Half of the front, hinged on its outer edge. */
function front(side) {
  const w = RW / 2 + 30, h = FY(FLOORS); let o = `<defs><linearGradient id="fr${side}" x1="${side}" y1="0" x2="${1 - side}" y2="1"><stop offset="0" stop-color="#8c62ff"/><stop offset="1" stop-color="#5a2cdc"/></linearGradient><clipPath id="fc${side}"><rect width="${w}" height="${h}"/></clipPath></defs><rect width="${w}" height="${h}" fill="url(#fr${side})"/><g clip-path="url(#fc${side})">${brick(w, h, side * 77 + 3)}</g>`;
  for (let i = 0; i < FLOORS; i++) { o += pane(side ? 90 : 130, FY(i) + 230, 230, 330, false); o += `<rect y="${FY(i) + RH - 8}" width="${w}" height="34" fill="#e9dfff"/><rect y="${FY(i) + RH + 26}" width="${w}" height="8" fill="#3a1a9c" opacity=".35"/>`; }
  return o;
}
