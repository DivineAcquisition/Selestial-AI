/**
 * Serves the journey's bundle and answers its calls with the app's real server functions, run by convex-test with
 * stand-ins for Autumn and Stripe. Each browser is one signed-in person (its "journey" cookie). It also keeps what a run
 * must be able to show afterwards: every failed call, and every request a page tried to make anywhere else.
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import path from "node:path";
import { makeFunctionReference } from "convex/server";
import { convexToJson, jsonToConvex } from "convex/values";

import { person, type T } from "../harness";

const root = path.resolve(import.meta.dirname, "../..");
/** Where convex-test says its files are. A browser is given the same address on this machine, so a real upload and a real download work. */
const STORAGE = "https://some-deployment.convex.cloud/api/storage/";
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" };
const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Selestial</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css">
<style>@font-face { font-family: "Inter Variable"; src: url("/font.woff2") format("woff2"); font-weight: 100 900; font-display: block; }
:root { --font-sans: "Inter Variable"; --font-mono: ui-monospace, monospace; }</style></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div id="root"></div><script type="module" src="/app.js"></script></body></html>`;

export type Refusal = { kind: string; name: string; message: string; asked: boolean };
export type Bridge = {
  url: string;
  /** The company this run is about; swapped by a test that starts another. */
  t: T;
  refusals: Refusal[];
  calls: { kind: string; name: string; args: unknown; by: string }[];
  /** Makes the next call to a function fail once, before or after it ran, as a dropped connection would. */
  lose: { name: string; when: "before" | "after" } | null;
  /** Reads that fail, or are never answered, until taken out: a backend that is struggling. "refused" is the server saying no to this person. */
  broken: Map<string, "fails" | "silent" | "busy once" | "refused">;
  /** Every read asked for since this was last emptied. */
  asked: Set<string>;
  /** Holds every call to a function until it is released. */
  hold: Map<string, Promise<void>>;
  close: () => Promise<void>;
};

const read = (request: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    request.on("error", reject);
  });
const bytesOf = (request: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => resolve(Buffer.concat(parts)));
    request.on("error", reject);
  });
/** One stored file, by the address convex-test gave it, whole or the part a video player asks for. */
async function stored(t: T, sha256: string, range: string | undefined) {
  const file = await t.run(async (ctx) => {
    const row = (await ctx.db.system.query("_storage").collect()).find((r) => r.sha256 === sha256);
    const blob = row ? await ctx.storage.get(row._id) : null;
    return row && blob ? { type: row.contentType ?? "application/octet-stream", bytes: await blob.arrayBuffer() } : null;
  });
  if (!file) return null;
  const body = Buffer.from(file.bytes);
  const asked = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
  const from = asked ? Number(asked[1]) : 0;
  const to = asked?.[2] ? Math.min(Number(asked[2]), body.length - 1) : body.length - 1;
  return { status: asked ? 206 : 200, headers: { "content-type": file.type, "accept-ranges": "bytes", "content-length": String(to - from + 1), ...(asked ? { "content-range": `bytes ${from}-${to}/${body.length}` } : {}) }, body: body.subarray(from, to + 1) };
}
const failure = (error: unknown) => {
  const data = (error as { data?: unknown }).data;
  // A message meant for a person travels as ConvexError data; anything else is a fault, and the screen says so generically.
  return { message: error instanceof Error ? error.message : String(error), ...(data !== undefined ? { data: typeof data === "string" ? JSON.parse(data) : data } : {}) };
};

export async function startBridge(t: T): Promise<Bridge> {
  const out = process.env.JOURNEY_BUNDLE!;
  const bridge: Bridge = { url: "", t, refusals: [], calls: [], lose: null, broken: new Map(), asked: new Set(), hold: new Map(), close: async () => undefined };
  const noted = (kind: string, name: string, error: unknown) => {
    const seen = failure(error);
    bridge.refusals.push({ kind, name, message: (seen.data as { message?: string } | undefined)?.message ?? seen.message, asked: seen.data !== undefined });
    return seen;
  };
  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://x");
      const json = (body: unknown) => {
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify(body).replaceAll(STORAGE, `${bridge.url}/api/storage/`));
      };
      if (url.pathname === "/api/storage/upload") {
        const bytes = await bytesOf(request);
        return json({ storageId: await bridge.t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(bytes)], { type: request.headers["content-type"] }))) });
      }
      if (url.pathname.startsWith("/api/storage/")) {
        const file = await stored(bridge.t, url.pathname.slice("/api/storage/".length), request.headers.range);
        response.writeHead(file?.status ?? 404, file?.headers);
        return response.end(file?.body);
      }
      if (url.pathname.startsWith("/__journey/")) {
        const who = /(?:^|; )journey=([\w-]+)/.exec(request.headers.cookie ?? "")?.[1] ?? "nobody";
        const as = bridge.t.withIdentity(person(who));
        const kind = url.pathname.slice("/__journey/".length);
        const body = JSON.parse(await read(request));
        if (kind === "queries") {
          const rows = [];
          for (const row of body as { key: string; name: string; args: never }[]) {
            bridge.asked.add(row.name);
            const broken = bridge.broken.get(row.name);
            if (broken) {
              // As Convex says it when a read took too long: the next asking is answered.
              if (broken === "busy once") {
                bridge.broken.delete(row.name);
                rows.push({ key: row.key, error: { message: `[CONVEX Q(${row.name})] [Request ID: 1] Server Error\nFunction execution timed out (maximum duration: 1s)` } });
              }
              if (broken === "refused") rows.push({ key: row.key, error: { message: "Not allowed.", data: { code: "not_allowed", message: "Not allowed." } } });
              if (broken === "fails") rows.push({ key: row.key, error: { message: "The server did not answer in time." } });
              continue;
            }
            try {
              rows.push({ key: row.key, json: JSON.stringify(convexToJson(((await as.query(makeFunctionReference<"query">(row.name), jsonToConvex(row.args) as never)) ?? null) as never)) });
            } catch (error) {
              rows.push({ key: row.key, error: noted("query", row.name, error) });
            }
          }
          return json(rows);
        }
        if (kind === "public") {
          // A public page's own server: it adds the shared secret and the visitor's key, and the visitor is nobody.
          const sent = body as { name: string; args: never };
          try {
            const value = await bridge.t.mutation(makeFunctionReference<"mutation">(sent.name), { ...(jsonToConvex(sent.args) as object), secret: process.env.PUBLIC_FORM_SECRET, visitorKey: "journey-visitor" } as never);
            return json({ json: JSON.stringify(convexToJson((value ?? null) as never)) });
          } catch (error) {
            return json({ error: noted("mutation", sent.name, error) });
          }
        }
        const { name, args } = body as { name: string; args: never };
        bridge.calls.push({ kind, name, args, by: who });
        await bridge.hold.get(name);
        const lost = bridge.lose?.name === name ? bridge.lose.when : null;
        if (lost) bridge.lose = null;
        if (lost === "before") return json({ error: { message: "The connection dropped." } });
        try {
          const value = kind === "mutation" ? await as.mutation(makeFunctionReference<"mutation">(name), jsonToConvex(args) as never) : await as.action(makeFunctionReference<"action">(name), jsonToConvex(args) as never);
          if (lost === "after") return json({ error: { message: "The connection dropped." } });
          return json({ json: JSON.stringify(convexToJson((value ?? null) as never)) });
        } catch (error) {
          return json({ error: noted(kind, name, error) });
        }
      }
      const file = url.pathname === "/font.woff2" ? path.join(root, "src/fonts/InterVariable.woff2") : [path.join(out, path.normalize(url.pathname)), path.join(root, "public", path.normalize(url.pathname))].find((at) => path.extname(at) && existsSync(at));
      if (file) {
        response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
        return response.end(readFileSync(file));
      }
      response.writeHead(200, { "content-type": "text/html" });
      response.end(HTML);
    })().catch((error: unknown) => {
      // The browser left part way, or an answer had already begun: a second set of headers would end the whole run.
      if (response.headersSent || response.destroyed) return void response.destroy();
      response.writeHead(500);
      response.end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  bridge.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  bridge.close = () => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
  return bridge;
}
