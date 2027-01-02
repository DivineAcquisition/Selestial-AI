/**
 * The ad renderer, run for real: FFmpeg and sharp draw small ads from files made here, over its own HTTP interface on this
 * machine. What it promises Convex is checked on the files themselves: size, length, sound and what is in the picture.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { planProblem, probe } from "./render.mjs";
import { renderServer } from "./server.mjs";

const TOKEN = "test-token-that-is-long-enough-0001";
const ready = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const svg = (text, w = 1080, h = 1080) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><text x="80" y="900" font-family="Inter" font-size="80" font-weight="700" fill="#ffffff" text-anchor="start">${text}</text></svg>`;
const RED = "assetred0000001";
const BLUE = "assetblue000001";
const CLIP = "assetclip000001";
const VOICE = "assetvoice00001";
const image = (file, over = {}) => ({ file, x: 0, y: 0, w: 1080, h: 1080, focusX: 0.5, focusY: 0.5, ...over });
const frame = (over = {}) => ({ kind: "still", durationMs: 0, motion: "none", background: "#000000", images: [image(RED)], words: svg("Hello"), ...over });
const still = (over = {}) => ({ renderer: "selestial-ad-1", name: "r0", kind: "still", width: 1080, height: 1080, fps: 30, durationMs: 0, transitionMs: 0, frames: [frame()], captions: [], audio: null, ...over });

describe("a plan the worker would refuse", () => {
  it.each([
    ["a size it doesn't make", still({ width: 4000 })],
    ["a file name with a path in it", still({ frames: [frame({ images: [image("../../etc/passwd")] })] })],
    ["words that load something", still({ frames: [frame({ words: svg("x").replace("<text", '<image href="file:///etc/passwd"/><text') })] })],
    ["a script", still({ frames: [frame({ words: svg("x").replace("<text", "<script>1</script><text") })] })],
    ["a crop outside the picture", still({ frames: [frame({ images: [image(RED, { focusX: 2 })] })] })],
    ["lengths that don't add up", still({ kind: "video", durationMs: 9_000, frames: [frame({ durationMs: 2_000 })] })],
    ["a caption past the end", still({ kind: "video", durationMs: 2_000, frames: [frame({ durationMs: 2_000 })], captions: [{ startMs: 1_000, endMs: 5_000, svg: svg("x") }] })],
    ["a color that isn't one", still({ frames: [frame({ background: "red;-i /etc/passwd" })] })],
  ])("%s", (_, plan) => {
    expect(planProblem(plan)).not.toBeNull();
  });
  it("and one it takes", () => expect(planProblem(still())).toBeNull());
});

describe.skipIf(!ready)("rendering", () => {
  let server;
  let port;
  let root;
  const files = {};
  const lines = [];
  beforeAll(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), "worker-test-"));
    files[RED] = await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#ff0000" } }).jpeg().toBuffer();
    files[BLUE] = await sharp({ create: { width: 900, height: 1600, channels: 3, background: "#0000ff" } }).png().toBuffer();
    const make = (name, ...args) => {
      const file = path.join(root, name);
      const done = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, file]);
      if (done.status !== 0) throw new Error(done.stderr.toString());
      return file;
    };
    const { readFileSync } = await import("node:fs");
    files[CLIP] = readFileSync(make("clip.mp4", "-f", "lavfi", "-i", "color=c=lime:s=360x640:r=24:d=1", "-f", "lavfi", "-i", "sine=f=440:d=1", "-pix_fmt", "yuv420p", "-c:a", "aac"));
    files[VOICE] = readFileSync(make("voice.mp3", "-f", "lavfi", "-i", "sine=f=300:d=2"));
    server = renderServer({ token: TOKEN, root, log: (line) => lines.push(line) });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  }, 60_000);
  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    rmSync(root, { recursive: true, force: true });
  });
  const call = (method, url, body, token = TOKEN) =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path: url, headers: { Authorization: `Bearer ${token}` } }, (res) => {
        const parts = [];
        res.on("data", (part) => parts.push(part));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          resolve({ status: res.statusCode, bytes, json: res.headers["content-type"] === "application/json" ? JSON.parse(bytes.toString()) : null });
        });
      });
      req.on("error", reject);
      req.end(body);
    });
  async function render(key, plans) {
    const opened = await call("PUT", `/renders/${key}`, JSON.stringify({ plans }));
    expect(opened.status).toBe(200);
    for (const id of opened.json.needs) expect((await call("PUT", `/renders/${key}/files/${id}`, files[id])).status).toBe(200);
    expect((await call("POST", `/renders/${key}/start`)).status).toBe(202);
    for (;;) {
      const { json } = await call("GET", `/renders/${key}`);
      if (json.state === "done" || json.state === "failed") return json;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it("asks for a token", async () => {
    expect((await call("GET", "/renders/jobkey00001", undefined, "wrong")).status).toBe(401);
    expect(() => renderServer({ token: "short" })).toThrow(/32/);
  });

  it("draws a picture with its words, and two real photos side by side without changing them", async () => {
    const pair = still({ name: "r1", frames: [frame({ kind: "pair", background: "#ffffff", images: [image(RED, { w: 536 }), image(BLUE, { x: 544, w: 536 })], words: svg("Before and after") })] });
    const done = await render("jobkey00002", [still(), pair]);
    expect(done).toMatchObject({ state: "done", outputs: [{ name: "r0.png", width: 1080, height: 1080 }, { name: "r1.png", width: 1080 }] });
    const { bytes } = await call("GET", "/renders/jobkey00002/outputs/r1.png");
    const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    expect(info).toMatchObject({ width: 1080, height: 1080 });
    expect(at(100, 200)[0]).toBeGreaterThan(250);
    expect(at(900, 200)).toEqual([0, 0, 255]);
    const words = await sharp((await call("GET", "/renders/jobkey00002/outputs/r0.png")).bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([...Array(400).keys()].some((x) => words.data[((870 * 1080 + 80 + x) * words.info.channels) + 1] > 200)).toBe(true);
  }, 60_000);

  it("puts a clip, a picture, captions and a voice into one video of the right size and length", async () => {
    const tall = (over) => image(over.file, { w: 1080, h: 1920, ...over });
    const plan = still({
      kind: "video", height: 1920, durationMs: 3_600, transitionMs: 400, audio: VOICE,
      frames: [frame({ kind: "clip", durationMs: 2_000, images: [tall({ file: CLIP })], words: svg("Clip", 1080, 1920) }), frame({ durationMs: 2_000, motion: "push_in", images: [tall({ file: BLUE })], words: svg("Picture", 1080, 1920) })],
      captions: [{ startMs: 100, endMs: 900, svg: svg("caption", 1080, 1920) }],
    });
    const done = await render("jobkey00003", [plan]);
    expect(done).toMatchObject({ state: "done", outputs: [{ name: "r0.mp4", contentType: "video/mp4", width: 1080, height: 1920 }] });
    const file = path.join(root, "out.mp4");
    writeFileSync(file, (await call("GET", "/renders/jobkey00003/outputs/r0.mp4")).bytes);
    const real = await probe(file);
    expect(real).toMatchObject({ width: 1080, height: 1920, codec: "h264", audio: "aac" });
    expect(Math.abs(real.durationMs - 3_600)).toBeLessThan(120);
    expect(Math.abs(real.audioSeconds - 3.6)).toBeLessThan(0.15);
  }, 60_000);

  it("finds the same render again, fails a bad file on its own, and deletes what it held", async () => {
    const plans = [still()];
    await render("jobkey00004", plans);
    const again = await call("PUT", "/renders/jobkey00004", JSON.stringify({ plans }));
    expect(again.json.needs).toEqual([]);
    expect((await call("GET", "/renders/jobkey00004")).json.state).toBe("done");
    await call("DELETE", "/renders/jobkey00004");
    expect((await call("GET", "/renders/jobkey00004")).status).toBe(404);
    const good = files[RED];
    files[RED] = Buffer.from("not a picture");
    expect((await render("jobkey00005", plans)).state).toBe("failed");
    files[RED] = good;
    expect(lines.join("\n")).not.toMatch(/Hello|assetred/);
    for (const key of ["jobkey00002", "jobkey00003", "jobkey00005"]) await call("DELETE", `/renders/${key}`);
    expect(readdirSync(root).filter((name) => name.startsWith("ad-"))).toEqual([]);
  }, 60_000);
});
