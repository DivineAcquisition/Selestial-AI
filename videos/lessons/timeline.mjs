#!/usr/bin/env node
/**
 * Puts footage and narration on one clock. Writes build/<n>/timeline.js (for film.js and score.py), captions.vtt and
 * transcript.txt. The narration sets the pace: a sentence waits for the moment it describes, and the picture holds
 * until a sentence is over. A new voice only needs this step and a render, not a new recording.
 *
 *   node timeline.mjs 01 --say     the sentences to speak, for voice.py
 *   node timeline.mjs 01
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const n = process.argv[2], dir = fileURLToPath(new URL(`build/${n}/`, import.meta.url));
const { default: lesson } = await import(`./lesson-${n}.mjs`);
if (process.argv.includes("--say")) {
  execFileSync("mkdir", ["-p", dir]);
  writeFileSync(dir + "say.json", JSON.stringify(lesson.beats.flatMap((b) => b.say.map((text, i) => ({ key: `${b.id}.${i}`, text, say: lesson.pronounce }))), null, 1));
  process.exit();
}
const voice = JSON.parse(readFileSync(dir + "voice.json")), ops = new Map(JSON.parse(readFileSync(dir + "ops.json")).map((b) => [b.id, b.ops]));
const GAP = 0.32, LEAD = 0.45, TAIL = 0.55;
const out = { n: lesson.n, id: lesson.id, title: lesson.title, shots: [], moves: [], clicks: [], keys: [], looks: [], rings: [], cards: [], steps: [], vo: [], beats: [] };
let t = 0, step = 0, z = { x: 720, y: 405, z: 1 };
const steps = lesson.beats.filter((b) => b.step).length;
for (const [index, beat] of lesson.beats.entries()) {
  const start = t, list = beat.card ? [] : ops.get(beat.id);
  if (!list) throw new Error(`No footage for "${beat.id}". Run capture.mjs again.`);
  const starts = []; let free = start + (index === 0 ? 0.7 : beat.card ? 0.6 : LEAD), next = 0;
  const speak = (at) => { const v = voice[`${beat.id}.${next}`]; const s = Math.max(at, free); out.vo.push({ t: s, d: v.s, file: v.file, text: beat.say[next] }); starts.push(s); free = s + v.s + GAP; next++; };
  // Sentences nobody waits for are spoken as soon as the one before is over.
  const flush = (upto) => { while (next < upto) speak(0); };
  if (beat.step) { step++; out.steps.push({ t, n: step, of: steps, label: beat.step }); }
  let open = null;
  const close = () => { if (open) { open.t1 = t; open = null; } };
  for (const o of list) {
    if (o.op === "wait") t += o.s;
    else if (o.op === "say") { flush(o.i); speak(Math.max(t, 0)); t = Math.max(t, starts[o.i] + (o.offset ?? 0)); }
    else if (o.op === "shot") out.shots.push({ t, file: o.file, fade: o.fade });
    else if (o.op === "key") out.keys.push(t);
    else if (o.op === "move") { out.moves.push({ t, d: o.s, x: o.x, y: o.y }); t += o.s; }
    else if (o.op === "click") { out.clicks.push({ t, x: o.x, y: o.y }); close(); }
    else if (o.op === "look") { const same = Math.abs(o.x - z.x) + Math.abs(o.y - z.y) < 2 && Math.abs(o.z - z.z) < 0.01; if (!same) { out.looks.push({ t, d: o.dur, x: o.x, y: o.y, z: o.z }); z = o; t += o.dur * 0.55; } }
    else if (o.op === "ring") { if (!o.keep) close(); open = { t: t + 0.05, t1: Infinity, x: o.x, y: o.y, w: o.w, h: o.h, label: o.label, side: o.side, dim: o.dim, radius: o.radius }; out.rings.push(open); }
    else if (o.op === "unring") for (const r of out.rings) if (r.t1 === Infinity) { r.t1 = t; open = null; }
  }
  flush(beat.say.length);
  t = Math.max(t + 0.1, free - GAP + (beat.card ? (index === lesson.beats.length - 1 ? 2.6 : 0.7) : TAIL), start + (beat.min ?? 0));
  for (const r of out.rings) if (r.t1 === Infinity) r.t1 = t;
  if (beat.card) out.cards.push({ id: beat.card, t: start, t1: t, s: starts.map((s) => s - start) });
  out.beats.push({ id: beat.id, t: start, t1: t });
}
out.duration = +t.toFixed(3);
out.looks.sort((a, b) => a.t - b.t);
const html = Object.fromEntries(Object.entries(lesson.cards).map(([k, v]) => [k, v.replaceAll("@agents/", "../../public/agents/").replaceAll("@brand/", "../../public/brand/")]));
writeFileSync(dir + "timeline.js", `window.LESSON=${JSON.stringify({ ...out, html })};`);
writeFileSync(dir + "timeline.json", JSON.stringify(out));
// Captions: a cue is at most two short lines, split where the sentence breathes.
const stamp = (s) => { const ms = Math.round(s * 1000); return `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`; };
const chunks = (text) => {
  const words = text.split(" "), parts = []; let line = "";
  for (const [i, w] of words.entries()) { const more = line ? line + " " + w : w; if (more.length > 74 || (line.length > 34 && /[.,:?!]$/.test(line) && words.slice(i).join(" ").length > 14)) { parts.push(line); line = w; } else line = more; }
  return [...parts, line];
};
let vtt = "WEBVTT\n";
for (const v of out.vo) { const parts = chunks(v.text), all = parts.join("").length; let at = v.t; for (const p of parts) { const d = (v.d * p.length) / all; vtt += `\n${stamp(at)} --> ${stamp(Math.min(at + d + 0.12, at + d + GAP))}\n${p}\n`; at += d; } }
writeFileSync(dir + "captions.vtt", vtt.replace(/(-->) (\S+)\n([^\n]+)\n\n(\S+)/g, (m, a, end, text, next) => `${a} ${end > next ? next : end}\n${text}\n\n${next}`));
writeFileSync(dir + "transcript.txt", lesson.beats.map((b) => b.say.join(" ")).join("\n\n") + "\n");
console.log(`${lesson.title}: ${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}, ${out.shots.length} pictures, ${out.vo.length} sentences`);
for (const b of out.beats) { const said = out.vo.filter((v) => v.t >= b.t && v.t < b.t1).reduce((s, v) => s + v.d, 0); console.log(`  ${b.t.toFixed(1).padStart(6)}  ${b.id.padEnd(12)} ${(b.t1 - b.t).toFixed(1)}s, ${said.toFixed(1)}s spoken`); }
