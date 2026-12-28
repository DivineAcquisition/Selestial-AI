/**
 * The backend the booking journey's real website talks to: the app's own server functions, run by convex-test, behind
 * the two doors Convex's own clients use (its HTTP calls, and its live connection over a WebSocket). The site, its
 * server actions, its share cards and its live queries therefore run unchanged. Everything stays on this machine, over
 * TLS with a throwaway certificate because the site's server only calls a backend over https.
 *
 * It is not Convex: it has no conflict retries, indexes run in memory, and nobody is signed in. What it proves is the
 * site and the functions together, not Convex's own service.
 */
import { createServer, type Server } from "node:https";
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

import { makeFunctionReference } from "convex/server";
import { convexToJson, jsonToConvex } from "convex/values";

import type { T } from "../harness";

const { WebSocketServer } = createRequire(path.join(process.cwd(), "package.json"))("ws") as { WebSocketServer: new (options: { noServer: true }) => { handleUpgrade: (request: IncomingMessage, socket: unknown, head: Buffer, done: (ws: Socket) => void) => void; close: () => void } };
type Socket = { on: (event: "message" | "close", listener: (data: Buffer) => void) => void; send: (data: string) => void; close: () => void; terminate: () => void; readyState: number };

const STORAGE = "https://some-deployment.convex.cloud/api/storage/";
/** How often open pages are asked again. Real Convex sends changes instead; a crowd (tests/stress) asks less often, or asking is all this machine does. */
const POLL_MS = Number(process.env.BOOKING_POLL_MS ?? 150);

export type Backend = {
  url: string;
  t: T;
  /** Every call the site made, for a check to count. */
  calls: { kind: string; name: string; args: Record<string, unknown> }[];
  /** Functions whose answer is lost once, after they ran: a dropped connection. */
  loseAnswer: Set<string>;
  /** Functions that don't answer until released. */
  hold: Map<string, Promise<void>>;
  close: () => Promise<void>;
};

const u64 = (n: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(n));
  return bytes.toString("base64");
};
const failure = (error: unknown) => {
  const data = (error as { data?: unknown }).data;
  return { message: error instanceof Error ? error.message : String(error), ...(data !== undefined ? { data: typeof data === "string" ? (JSON.parse(data) as unknown) : data } : {}) };
};
const nameOf = (udfPath: string) => udfPath.replace(/\.js:/, ":");
const body = (request: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    request.on("error", reject);
  });

export async function serveBackend(t: T, tls: { key: string; cert: string }, port: number): Promise<Backend> {
  const backend: Backend = { url: `https://127.0.0.1:${port}`, t, calls: [], loseAnswer: new Set(), hold: new Map(), close: async () => undefined };
  // convex-test runs one mutation at a time; so does this.
  let writing: Promise<unknown> = Promise.resolve();
  const oneAtATime = <R>(run: () => Promise<R>): Promise<R> => {
    const next = writing.then(run, run);
    writing = next.catch(() => undefined);
    return next;
  };
  const encode = (value: unknown) => JSON.parse(JSON.stringify(convexToJson((value ?? null) as never)).replaceAll(STORAGE, `${backend.url}/api/storage/`)) as unknown;
  const call = async (kind: "query" | "mutation" | "action", udfPath: string, args: unknown) => {
    const name = nameOf(udfPath);
    const input = jsonToConvex((args ?? {}) as never) as never;
    if (kind !== "query") backend.calls.push({ kind, name, args: input as Record<string, unknown> });
    await backend.hold.get(name);
    const run = () => (kind === "query" ? backend.t.query(makeFunctionReference<"query">(name), input) : kind === "mutation" ? backend.t.mutation(makeFunctionReference<"mutation">(name), input) : backend.t.action(makeFunctionReference<"action">(name), input));
    return encode(await (kind === "mutation" ? oneAtATime(run) : run()));
  };

  const server: Server = createServer(tls, (request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", backend.url);
      const kind = /^\/api\/(query|mutation|action)$/.exec(url.pathname)?.[1] as "query" | "mutation" | "action" | undefined;
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", "*");
      if (request.method === "OPTIONS") return response.writeHead(204).end();
      if (kind) {
        const { path: udfPath, args } = JSON.parse(await body(request)) as { path: string; args: unknown[] };
        response.setHeader("content-type", "application/json");
        try {
          const value = await call(kind, udfPath, args[0]);
          return response.end(JSON.stringify({ status: "success", value, logLines: [] }));
        } catch (error) {
          const seen = failure(error);
          response.writeHead(560);
          return response.end(JSON.stringify({ status: "error", errorMessage: seen.message, ...(seen.data !== undefined ? { errorData: seen.data } : {}), logLines: [] }));
        }
      }
      if (url.pathname.startsWith("/api/storage/")) {
        const id = url.pathname.slice("/api/storage/".length);
        const file = await backend.t.run(async (ctx) => {
          const row = (await ctx.db.system.query("_storage").collect()).find((r) => r.sha256 === id || r._id === id);
          const blob = row ? await ctx.storage.get(row._id) : null;
          return row && blob ? { type: row.contentType ?? "application/octet-stream", bytes: await blob.arrayBuffer() } : null;
        });
        response.writeHead(file ? 200 : 404, { "content-type": file?.type ?? "text/plain" });
        return response.end(file ? Buffer.from(file.bytes) : "Not found");
      }
      response.writeHead(404).end();
    })().catch((error: unknown) => {
      if (!response.headersSent) response.writeHead(500);
      response.end(String(error));
    });
  });

  // ── The live connection ─────────────────────────────────────────────────────────────────────────
  let clock = 1;
  const sockets = new Set<Socket>();
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    if (!/^\/api\/[^/]+\/sync$/.test(new URL(request.url ?? "/", backend.url).pathname)) return socket.destroy();
    wss.handleUpgrade(request, socket, head, (ws) => {
      sockets.add(ws);
      const queries = new Map<number, { name: string; args: unknown; seen: string | null }>();
      let version = { querySet: 0, ts: 0, identity: 0 };
      const wire = (v: typeof version) => ({ querySet: v.querySet, identity: v.identity, ts: u64(v.ts) });
      const send = (message: object) => ws.readyState === 1 && ws.send(JSON.stringify(message));
      const changed = async () => {
        const out: object[] = [];
        for (const [queryId, query] of queries) {
          let update: object;
          try {
            update = { type: "QueryUpdated", queryId, value: await call("query", query.name, query.args), logLines: [], journal: null };
          } catch (error) {
            const seen = failure(error);
            update = { type: "QueryFailed", queryId, errorMessage: seen.message, ...(seen.data !== undefined ? { errorData: seen.data } : {}), logLines: [], journal: null };
          }
          const json = JSON.stringify(update);
          if (json === query.seen) continue;
          query.seen = json;
          out.push(update);
        }
        return out;
      };
      const move = async (to: Partial<typeof version>, extra: object[] = [], always = true) => {
        const modifications = [...extra, ...(await changed())];
        if (!always && !modifications.length) return;
        const from = version;
        version = { ...version, ...to, ts: Math.max((clock += 1), to.ts ?? 0) };
        send({ type: "Transition", startVersion: wire(from), endVersion: wire(version), modifications });
      };
      let turn: Promise<unknown> = Promise.resolve();
      const queue = (run: () => Promise<unknown>) => (turn = turn.then(run).catch(() => undefined));
      ws.on("message", (raw) => {
        const message = JSON.parse(raw.toString()) as { type: string; newVersion: number; baseVersion: number; requestId: number; udfPath: string; args: unknown[]; modifications: { type: "Add" | "Remove"; queryId: number; udfPath: string; args: unknown[] }[] };
        if (message.type === "Authenticate") queue(() => move({ identity: message.baseVersion + 1 }));
        else if (message.type === "ModifyQuerySet")
          queue(async () => {
            const removed: object[] = [];
            for (const row of message.modifications) {
              if (row.type === "Add") queries.set(row.queryId, { name: row.udfPath, args: row.args[0], seen: null });
              else {
                queries.delete(row.queryId);
                removed.push({ type: "QueryRemoved", queryId: row.queryId });
              }
            }
            await move({ querySet: message.newVersion }, removed);
          });
        else if (message.type === "Mutation" || message.type === "Action") {
          const kind = message.type === "Mutation" ? "mutation" : "action";
          const answer = (rest: object) => send({ type: `${message.type}Response`, requestId: message.requestId, logLines: [], ...rest });
          void call(kind, message.udfPath, message.args[0]).then(
            (result) => {
              // The answer never arrives: the connection drops, and Convex's client asks again when it is back.
              if (backend.loseAnswer.delete(nameOf(message.udfPath))) return ws.terminate();
              const ts = (clock += 1);
              answer({ success: true, result, ts: u64(ts) });
              queue(() => move({ ts }));
            },
            (error: unknown) => {
              const seen = failure(error);
              answer({ success: false, result: seen.message, ...(seen.data !== undefined ? { errorData: seen.data } : {}) });
            },
          );
        }
      });
      let busy = false;
      const poll = setInterval(() => {
        if (busy) return;
        busy = true;
        queue(() => move({}, [], false)).finally(() => (busy = false));
      }, POLL_MS);
      const ping = setInterval(() => send({ type: "Ping" }), 10_000);
      ws.on("close", () => {
        clearInterval(poll);
        clearInterval(ping);
        sockets.delete(ws);
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  backend.close = async () => {
    for (const ws of sockets) ws.terminate();
    wss.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return backend;
}
