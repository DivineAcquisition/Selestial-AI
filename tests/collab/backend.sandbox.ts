/**
 * The local sandbox's backend: the product's own Convex functions in convex-test, answered over HTTP to pages in a browser
 * on this computer. No deployment, no keys and no network: the model, texting, email and billing are the tests' stand-ins,
 * and the clock is the scene's own (March 2027). Started and stopped by ./run.mjs; it is never part of a build.
 */
import { createServer, type IncomingMessage } from "node:http";

import { ConvexError, convexToJson, jsonToConvex, type JSONValue, type Value } from "convex/values";
import { makeFunctionReference } from "convex/server";
import { expect, it, vi } from "vitest";

import { mockAgentLLM } from "../../convex/agents/runtime/providers/mock";
import { setAutumnTransportForTests } from "../../convex/lib/billing/autumn";
import { mockOutbox } from "../../convex/lib/messaging/provider";
import { collabEnv } from "../collabHarness";
import { fakeAutumn } from "../fakeAutumn";
import { SCENES, scriptSelestial, setClock, soon, type Scene, type SceneName } from "./scenes";

const realSetInterval = globalThis.setInterval.bind(globalThis);
const realNow = Date.now.bind(Date);

it("serves the sandbox until it is stopped", async () => {
  const restore = collabEnv();
  process.env.CHAT_MODEL = "mock";
  process.env.SANDBOX_PAGE = "1";
  let scene: Scene | null = null;
  let name: SceneName = "recurring";
  let version = 1;
  let live = true;
  // convex-test runs one thing at a time, as this does: a page's reads and the agents' work never overlap.
  let queue: Promise<unknown> = Promise.resolve();
  const next = <R>(work: () => Promise<R>): Promise<R> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };
  const load = async (which: SceneName) => {
    vi.clearAllTimers();
    // Each scene is a new world: what the billing and message stand-ins remember of the last one goes with it.
    setAutumnTransportForTests(fakeAutumn().fetch);
    mockOutbox.length = 0;
    mockAgentLLM.seen = [];
    setClock(which);
    name = which;
    scene = await SCENES[which]();
    version++;
  };

  /** One due step of the agents' work, so a page sees it happen rather than all at once. */
  const step = async () => {
    if (!scene) return;
    const { t } = scene;
    await t.finishInProgressScheduledFunctions();
    const due = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending" && row.scheduledTime <= Date.now() + 2 * 60_000).map((row) => row.scheduledTime));
    if (!due.length) return;
    vi.advanceTimersByTime(Math.max(1, Math.min(...due) - Date.now() + 1));
    await t.finishInProgressScheduledFunctions();
    version++;
  };
  let stepping = false;
  const ticker = realSetInterval(() => {
    if (!live || stepping || !scene) return;
    stepping = true;
    void next(step).finally(() => (stepping = false));
  }, 450);

  const body = (request: IncomingMessage) => new Promise<Record<string, unknown>>((resolve, reject) => {
    let text = "";
    request.on("data", (part) => (text += String(part)));
    request.on("end", () => {
      try {
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (error) {
        reject(error);
      }
    });
  });

  let stop: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => (stop = resolve));
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://sandbox").pathname;
    const reply = (value: unknown) => {
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(value));
    };
    const fail = (error: unknown) => reply({ error: error instanceof ConvexError ? { data: convexToJson(error.data as Value) } : { message: String((error as Error)?.message ?? error) } });
    void (async () => {
      if (path === "/version") return reply({ version, now: Date.now() });
      if (path === "/stop") return (reply({ ok: true }), stop());
      const input = await body(request);
      if (path === "/scene") {
        await next(() => load(input.scene as SceneName));
        live = input.live !== false;
      }
      if (path === "/scene" || path === "/about") return reply({ scene: name, companyId: scene!.companyId, companyName: scene!.companyName, timezone: scene!.timezone, start: scene!.start, events: Object.keys(scene!.events ?? {}), ids: scene!.ids ?? {}, now: Date.now(), version });
      // The checks move the clock themselves; a person's page moves on its own.
      if (path === "/settle") return next(async () => (await soon(scene!.t, Number(input.ms ?? 120_000)), version++, reply({ version })));
      if (path === "/step") return next(async () => (await step(), reply({ version })));
      if (path === "/event") return next(async () => {
        await scene!.events![String(input.event)]!();
        version++;
        reply({ version });
      });
      if (path === "/call") {
        const who = scene!.people[(input.as as keyof Scene["people"]) ?? "owner"];
        const args = jsonToConvex((input.args ?? {}) as JSONValue) as Record<string, Value>;
        const fn = String(input.name);
        return next(async () => {
          try {
            if (fn === "chat:send") scriptSelestial(scene!.ids?.objectiveId);
            const kind = input.kind as "query" | "mutation" | "action";
            const value = kind === "query" ? await who.query(makeFunctionReference<"query">(fn), args) : kind === "mutation" ? await who.mutation(makeFunctionReference<"mutation">(fn), args) : await who.action(makeFunctionReference<"action">(fn), args);
            if (kind !== "query") version++;
            reply({ value: convexToJson((value ?? null) as Value), version });
          } catch (error) {
            fail(error);
          }
        });
      }
      response.writeHead(404).end();
    })().catch(fail);
  });
  const port = Number(process.env.COLLAB_SANDBOX_PORT ?? 0);
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address();
  // Read by run.mjs, which waits for this line.
  process.stderr.write(`COLLAB_SANDBOX_READY ${typeof address === "object" && address ? address.port : port} ${realNow()}\n`);
  await stopped;
  clearInterval(ticker as never);
  server.close();
  server.closeAllConnections?.();
  restore();
  delete process.env.CHAT_MODEL;
  expect(version).toBeGreaterThan(0);
});
