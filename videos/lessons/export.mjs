#!/usr/bin/env node
/**
 * Turns a rendered lesson into the files the app and reviewers use.  node export.mjs 01 <rendered.mp4> <version> [poster second]
 *
 *   public/tutorials/<guide>/v<version>/   tutorial.mp4 (smaller, for streaming), poster.jpg, captions.vtt, transcript.txt
 *   docs/tutorials/lessons/                the numbered transcript for customers
 *
 * It never writes over a version that is already there: a changed video is a new version.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
const [n, film, version, poster = "3.2"] = process.argv.slice(2), root = fileURLToPath(new URL("../../", import.meta.url)), build = fileURLToPath(new URL(`build/${n}/`, import.meta.url));
const { default: lesson } = await import(`./lesson-${n}.mjs`);
const to = `${root}public/tutorials/${lesson.id}/v${version}/`, slug = lesson.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
if (existsSync(to + "tutorial.mp4")) throw new Error(`${to} is already there. Use the next version.`);
mkdirSync(to, { recursive: true }); mkdirSync(`${root}docs/tutorials/lessons`, { recursive: true });
const part = build + "export.mp4"; // a stopped export leaves nothing behind in public/
const ff = (...args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args], { stdio: "inherit" });
ff("-i", film, "-vf", "fps=30", "-c:v", "libx264", "-preset", "medium", "-crf", "25", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", part); renameSync(part, to + "tutorial.mp4");
ff("-ss", poster, "-i", film, "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "3", to + "poster.jpg");
copyFileSync(build + "captions.vtt", to + "captions.vtt");
copyFileSync(build + "transcript.txt", to + "transcript.txt");
copyFileSync(build + "transcript.txt", `${root}docs/tutorials/lessons/${n}-${slug}.txt`);
console.log(to, "seconds:", execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", to + "tutorial.mp4"]).toString().trim());
