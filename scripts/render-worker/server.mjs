/**
 * Selestial's ad renderer: puts approved pictures, clips, words and narration together into finished ads. Convex calls it
 * (convex/lib/ai/renderWorker.ts); nobody else can. It never calls out: every file is handed to it, so it can run with no
 * way to reach the internet. See scripts/render-worker/README.md.
 *
 *   PUT    /renders/<key>              {plans}: opens a render, or finds the one already open under that key. {needs: [file ids]}
 *   PUT    /renders/<key>/files/<id>   one file's bytes
 *   POST   /renders/<key>/start        starts it, once
 *   GET    /renders/<key>              {state: waiting | working | done | failed, outputs}
 *   GET    /renders/<key>/outputs/<name>
 *   DELETE /renders/<key>              deletes everything it holds for it
 *   GET    /healthz
 *
 * Each render has its own folder, made for it and deleted after it. Nothing is shared or kept between renders, so one
 * company's files can't reach another's ad. Logs carry the key and a result, never a word, a name or a file.
 *
 * Environment: RENDER_TOKEN (required, 32+ characters), PORT (8080), MAX_FILE_BYTES (200 MiB), JOBS (2 at a time),
 * KEEP_MINUTES (30).
 */
import { timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

import { draw, filesIn, planProblem } from "./render.mjs";

const same = (given, expected) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function renderServer({ token, maxFileBytes = 200 * 1024 * 1024, jobs = 2, keepMs = 30 * 60_000, root = os.tmpdir(), log = console.log }) {
  if (!token || token.length < 32) throw new Error("RENDER_TOKEN must be set, at least 32 characters.");
  const renders = new Map();
  const line = [];
  let working = 0;

  const drop = async (key) => {
    const row = renders.get(key);
    if (!row) return;
    renders.delete(key);
    row.stop.abort();
    await rm(row.dir, { recursive: true, force: true });
  };
  const next = () => {
    while (working < jobs && line.length) {
      const key = line.shift();
      const row = renders.get(key);
      if (!row || row.state !== "waiting") continue;
      working += 1;
      row.state = "working";
      const began = Date.now();
      (async () => {
        const outputs = [];
        for (const plan of row.plans) outputs.push(...(await draw(plan, row.dir, { signal: row.stop.signal })));
        for (const output of outputs) output.size = (await stat(output.file)).size;
        row.outputs = outputs;
        row.state = "done";
      })()
        .catch((error) => {
          row.state = "failed";
          log(`render ${key} failed after ${Date.now() - began}ms: ${error.message}${error.tail ? ` (${error.tail.split("\n").filter(Boolean).at(-1)?.slice(0, 200)})` : ""}`);
        })
        .finally(() => {
          working -= 1;
          if (row.state === "done") log(`render ${key} done in ${Date.now() - began}ms: ${row.outputs.length} files`);
          next();
        });
    }
  };
  const timer = setInterval(() => {
    for (const [key, row] of renders) if (Date.now() - row.at > keepMs && row.state !== "working") void drop(key);
  }, 60_000);
  timer.unref();

  const send = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const body = async (req, max) => {
    const parts = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > max) throw Object.assign(new Error("too large"), { status: 413 });
      parts.push(part);
    }
    return Buffer.concat(parts);
  };

  const server = createServer((req, res) => {
    (async () => {
      if (req.method === "GET" && req.url === "/healthz") return send(res, 200, { ok: true, working, waiting: line.length });
      const auth = req.headers.authorization ?? "";
      if (!auth.startsWith("Bearer ") || !same(auth.slice(7), token)) {
        req.resume();
        return send(res, 401, { error: "not allowed" });
      }
      const [, renderKey, part, name] = /^\/renders\/([a-z0-9]{8,64})(?:\/(files|outputs|start)(?:\/([a-zA-Z0-9.-]{1,80}))?)?$/i.exec(req.url ?? "") ?? [];
      if (!renderKey) return send(res, 404, { error: "not found" });
      const row = renders.get(renderKey);
      if (req.method === "PUT" && !part) {
        const { plans } = JSON.parse((await body(req, 4 * 1024 * 1024)).toString("utf8"));
        if (!Array.isArray(plans) || !plans.length || plans.length > 4) return send(res, 422, { error: "plans" });
        const problem = plans.map(planProblem).find(Boolean) ?? (new Set(plans.map((plan) => plan.name)).size !== plans.length ? "names" : null);
        if (problem) return send(res, 422, { error: problem });
        const same = row && JSON.stringify(row.plans) === JSON.stringify(plans);
        // The same key with a different plan is a new try at the same ad: what was there is dropped.
        if (row && !same) await drop(renderKey);
        const open = same ? row : { plans, at: Date.now(), dir: await mkdtemp(path.join(root, "ad-")), have: new Set(), state: "waiting", started: false, outputs: [], stop: new AbortController() };
        renders.set(renderKey, open);
        return send(res, 200, { needs: open.state === "waiting" && !open.started ? filesIn(plans).filter((id) => !open.have.has(id)) : [] });
      }
      if (!row) {
        req.resume();
        return send(res, 404, { error: "not found" });
      }
      if (req.method === "DELETE" && !part) {
        await drop(renderKey);
        return send(res, 200, { ok: true });
      }
      if (req.method === "GET" && !part) return send(res, 200, { state: row.state, outputs: row.state === "done" ? row.outputs.map(({ name, contentType, size, width, height, durationMs }) => ({ name, contentType, size, width, height, durationMs })) : [] });
      if (req.method === "PUT" && part === "files" && name) {
        if (row.started || !filesIn(row.plans).includes(name)) {
          req.resume();
          return send(res, 409, { error: "not wanted" });
        }
        let size = 0;
        const file = path.join(row.dir, name);
        await pipeline(req, async function* (source) {
          for await (const chunk of source) {
            size += chunk.length;
            if (size > maxFileBytes) throw Object.assign(new Error("too large"), { status: 413 });
            yield chunk;
          }
        }, createWriteStream(file));
        if (!size) return send(res, 422, { error: "empty" });
        row.have.add(name);
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && part === "start") {
        req.resume();
        if (row.started) return send(res, 200, { ok: true });
        if (filesIn(row.plans).some((id) => !row.have.has(id))) return send(res, 409, { error: "files missing" });
        row.started = true;
        line.push(renderKey);
        next();
        return send(res, 202, { ok: true });
      }
      if (req.method === "GET" && part === "outputs" && name) {
        const output = row.state === "done" ? row.outputs.find((candidate) => candidate.name === name) : null;
        if (!output) return send(res, 404, { error: "not found" });
        res.writeHead(200, { "Content-Type": output.contentType, "Content-Length": output.size, "Cache-Control": "no-store" });
        return pipeline(createReadStream(output.file), res);
      }
      req.resume();
      return send(res, 405, { error: "not here" });
    })().catch((error) => {
      if (!res.headersSent) send(res, error.status ?? 500, { error: "failed" });
      else res.destroy();
    });
  });
  server.on("close", () => {
    clearInterval(timer);
    for (const key of [...renders.keys()]) void drop(key);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const number = (name, fallback) => (Number.isInteger(Number(process.env[name])) && Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
  const port = number("PORT", 8080);
  renderServer({ token: process.env.RENDER_TOKEN, maxFileBytes: number("MAX_FILE_BYTES", 200 * 1024 * 1024), jobs: number("JOBS", 2), keepMs: number("KEEP_MINUTES", 30) * 60_000 }).listen(port, () => console.log(`ad renderer on ${port}`));
}
