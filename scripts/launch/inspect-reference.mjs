/**
 * Reads the timing of a reference video, so new marketing videos can move the way it does (docs/setup/launch.md).
 *
 *   node scripts/launch/inspect-reference.mjs path/to/reference.mp4 "Name for this style"
 *
 * It measures; it doesn't guess. ffmpeg finds the cuts, and the file's own hash goes with the result, so a style can
 * always be traced to the file it came from. Only pace is taken: no words, pictures, music or footage. It prints JSON for
 * api.launchCreative.saveStyle, which an admin sends after watching the reference and one finished video side by side.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const round = (value) => Math.round(value * 100) / 100;

/** Three or four scenes from the cuts found: neighbors that are too short are joined, and what is left is fitted to the limits. */
export function scenesFrom(cuts, duration) {
  const edges = [0, ...cuts.filter((at) => at > 0.2 && at < duration - 0.2), duration];
  let lengths = edges.slice(1).map((end, i) => end - edges[i]);
  while (lengths.length > 4 || (lengths.length > 3 && Math.min(...lengths) < 1.5)) {
    const at = lengths.indexOf(Math.min(...lengths));
    const into = at === 0 ? 1 : at === lengths.length - 1 ? at - 1 : lengths[at - 1] <= lengths[at + 1] ? at - 1 : at + 1;
    lengths[into] += lengths[at];
    lengths.splice(at, 1);
  }
  if (lengths.length < 3) return { problem: `Only ${lengths.length} scene${lengths.length === 1 ? "" : "s"} found. This style needs three or four, so its pace has to be set by a person.` };
  lengths = lengths.map((value) => Math.min(8, Math.max(1.5, value)));
  const total = lengths.reduce((sum, value) => sum + value, 0);
  if (total > 30) lengths = lengths.map((value) => Math.max(1.5, (value * 30) / total));
  return { seconds: lengths.map(round) };
}

/**
 * Where one scene gives way to the next: frames that change far more than this video's usual motion, taken together while
 * they follow each other. One frame is a cut; several are a wipe or a slide. Long stretches of movement are neither.
 */
export function transitionsIn(frames) {
  const usual = [...frames].map((row) => row.change).sort((a, b) => a - b)[Math.floor(frames.length / 2)] ?? 0;
  const floor = Math.max(0.02, usual * 6);
  const runs = [];
  for (const { at, change } of frames) {
    if (change < floor) continue;
    const last = runs.at(-1);
    if (last && at - last.end < 0.3) { last.end = at; last.sum += change; } else runs.push({ start: at, end: at, sum: change });
  }
  return runs.filter((row) => row.sum >= 0.1 && row.end - row.start <= 1.5);
}

export function inspect(file, label) {
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate:format=duration", "-of", "json", file], { encoding: "utf8" }));
  const stream = probe.streams?.[0];
  if (!stream) throw new Error("That file has no video in it.");
  const duration = Number(probe.format.duration);
  const [top, bottom] = stream.avg_frame_rate.split("/").map(Number);
  const log = execFileSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-an", "-vf", "scale=270:-2,select='gte(scene,0)',metadata=print:file=-", "-f", "null", "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  const frames = [...log.matchAll(/pts_time:([\d.]+)[^]*?scene_score=([\d.]+)/g)].map((row) => ({ at: Number(row[1]), change: Number(row[2]) }));
  const joined = transitionsIn(frames);
  const longest = Math.max(0, ...joined.map((row) => row.end - row.start));
  const scenes = scenesFrom(joined.map((row) => row.start), duration);
  if (scenes.problem) return { ok: false, problem: scenes.problem, found: { width: stream.width, height: stream.height, seconds: round(duration), cuts: joined.length } };
  const transitionSeconds = Math.min(1.2, round(longest));
  return {
    ok: true,
    found: { width: stream.width, height: stream.height, seconds: round(duration), cuts: joined.length },
    saveStyle: {
      label,
      style: { fps: top / bottom > 27 ? 30 : 24, seconds: scenes.seconds, transition: transitionSeconds > 0.1 ? "wipe" : "cut", transitionSeconds: transitionSeconds > 0.1 ? transitionSeconds : 0, enterSeconds: Math.min(0.55, round(Math.min(...scenes.seconds) / 5)), staggerSeconds: Math.min(0.28, round(Math.min(...scenes.seconds) / 10)) },
      reference: { sha256: createHash("sha256").update(readFileSync(file)).digest("hex"), seconds: round(duration), shots: joined.length + 1, note: basename(file).slice(0, 120) },
      active: false,
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, label = "Reference style"] = process.argv.slice(2);
  if (!file) { console.error("Usage: node scripts/launch/inspect-reference.mjs <video> [name]"); process.exit(1); }
  const answer = inspect(file, label);
  console.log(JSON.stringify(answer, null, 2));
  if (!answer.ok) process.exit(2);
}
