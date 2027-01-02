/**
 * The services the agents' work calls, answered on this machine under their own names over HTTPS: the model (openrouter.ai,
 * and api.anthropic.com for the Inbox's writing help) and billing (api.useautumn.com). The backend's container is told to find them here, so the product's own
 * adapters, timeouts, retries and error handling are what runs. Nothing is forwarded to the real services, except the
 * model's calls in the `live` phase, up to a spending limit.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:https";

import type { LLMMessage, LLMTool } from "../../../convex/agents/runtime/provider";
import type { MockTurn } from "../../../convex/agents/runtime/providers/mock";
import { agentIn, calledBefore, dispatch, goalOf, requestIn, sales, type Shown } from "../../collabScript";
import { fakeAutumn } from "../../fakeAutumn";

type Wire = { role: string; content: string | { text: string }[] | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string };

/** OpenAI's shape back to the runtime's own, which the shared script reads. */
function shownFrom(body: { messages: Wire[]; tools?: { function: { name: string; description: string; parameters: Record<string, unknown> } }[] }): Shown {
  const messages: LLMMessage[] = [];
  const words = (content: Wire["content"]) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join(""));
  for (const row of body.messages.slice(1).map((one) => ({ ...one, content: words(one.content) }))) {
    if (row.role === "user") messages.push({ role: "user", text: row.content ?? "" });
    else if (row.role === "assistant") messages.push({ role: "assistant", text: row.content ?? "", toolCalls: (row.tool_calls ?? []).map((call) => ({ id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) })) });
    else {
      const result = { id: row.tool_call_id ?? "", content: (row.content ?? "").replace(/^Error: /, ""), isError: (row.content ?? "").startsWith("Error: ") };
      const last = messages.at(-1);
      if (last?.role === "tool") last.results.push(result);
      else messages.push({ role: "tool", results: [result] });
    }
  }
  const tools: LLMTool[] = (body.tools ?? []).map((tool) => ({ name: tool.function.name, description: tool.function.description, input_schema: tool.function.parameters }));
  return { system: words(body.messages[0].content), messages, tools };
}

const refIn = (text: string, table: string) => new RegExp(`${table}:(\\w+)`).exec(text)?.[1] ?? "";

/** Marketing in a workflow of the company's own: asks Dispatch, and writes it up once Dispatch has answered. */
function marketing(shown: Shown): MockTurn {
  const goal = goalOf(shown);
  if (goal.includes("was waiting for")) return { text: `Campaign ready. Room: ${/answered: <said by="Dispatch">([^<]*)</.exec(goal)?.[1] ?? "unknown"}` };
  return calledBefore(shown, "ask_agent") ? { text: "Asked Dispatch about room first." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "ROOM: does the schedule have room for more visits next week?" } }] };
}
const room = (shown: Shown): MockTurn => (calledBefore(shown, "reply_to_agent") ? { text: "Sent." } : { toolCalls: [{ name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: day(7), to: day(11) }) } }, { name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer: "Yes, most of it is open." } }] });
const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);

function turnFor(shown: Shown): MockTurn {
  const goal = goalOf(shown);
  const agent = agentIn(shown);
  if (agent === "Sales") return sales(shown, { customerId: refIn(goal, "customers"), propertyId: refIn(goal, "properties") });
  if (agent === "Dispatch") return goal.includes("ROOM:") ? room(shown) : dispatch(shown);
  if (agent === "Marketing") return marketing(shown);
  return { text: "Nothing to do." };
}

export type Faults = {
  /** Shares of model calls that go wrong, each way a provider really can. */
  busy: number;
  broken: number;
  dropped: number;
  garbled: number;
  /** Milliseconds a call takes, from and to. */
  slow: [number, number];
  /** Every call fails while this is set. */
  down: boolean;
};
export const CALM: Faults = { busy: 0, broken: 0, dropped: 0, garbled: 0, slow: [20, 120], down: false };

export function standins(options: { key: string; cert: string; host: string; port: number; random: () => number; live?: number }) {
  const billing = fakeAutumn();
  const faults: Faults = { ...CALM };
  /** Dollars the real model may cost in this run, and what it has. Null: the script answers. */
  const live: { limit: number; spent: number; tokens: number } | null = options.live ? { limit: options.live, spent: 0, tokens: 0 } : null;
  /** The Inbox's writing help: how long an answer takes, and how many were asked for and given. */
  const writer = { takes: 1500, asked: 0, answered: 0 };
  const model = { calls: 0, failed: 0, atOnce: 0, most: 0, byAgent: {} as Record<string, number>, refused: {} as Record<string, number>, unread: [] as string[] };
  let ids = 0;
  const server = createServer({ key: readFileSync(options.key), cert: readFileSync(options.cert) }, (request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => void answer(String(request.headers.host ?? ""), request.url ?? "/", request.headers as Record<string, string>, Buffer.concat(chunks).toString("utf8")).then(
      (out) => {
        if (!out) return void request.socket.destroy();
        response.writeHead(out.status, { "content-type": out.type ?? "application/json" });
        response.end(out.body);
      },
      (error: Error) => {
        model.unread.push(error.message.slice(0, 200));
        response.writeHead(500);
        response.end("{}");
      },
    ));
  });

  /** Null: the connection is cut without an answer. */
  async function answer(host: string, url: string, headers: Record<string, string>, body: string): Promise<{ status: number; body: string; type?: string } | null> {
    if (host.startsWith("api.useautumn.com")) {
      try {
        const out = await billing.fetch(`https://${host}${url}`, { method: "POST", headers, body });
        return { status: out.status, body: await out.text() };
      } catch {
        return null;
      }
    }
    if (live && host.startsWith("openrouter.ai")) {
      model.calls++;
      if (live.spent >= live.limit) {
        model.failed++;
        model.refused["spending limit"] = (model.refused["spending limit"] ?? 0) + 1;
        return { status: 402, body: JSON.stringify({ error: { message: "This run's spending limit is reached.", code: 402 } }) };
      }
      // The key is this machine's proxy's to add: none is held or logged here.
      const out = await fetch(`https://openrouter.ai${url}`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer proxy-injected", ...(headers["anthropic-version"] ? { "anthropic-version": headers["anthropic-version"] } : {}) }, body: JSON.stringify({ ...(JSON.parse(body) as object), usage: { include: true } }) });
      const text = await out.text();
      if (!out.ok) {
        model.failed++;
        const why = `${out.status} ${text.slice(0, 300)}`;
        model.refused[why] = (model.refused[why] ?? 0) + 1;
      }
      const cost = /"cost":\s*([\d.e-]+)/.exec(text);
      live.spent += Number(cost?.[1] ?? 0);
      live.tokens += Number(/"(?:prompt_tokens|input_tokens)":\s*(\d+)/.exec(text)?.[1] ?? 0);
      return { status: out.status, body: text, type: out.headers.get("content-type") ?? undefined };
    }
    if (host.startsWith("api.anthropic.com") && url.startsWith("/v1/messages")) {
      writer.asked++;
      await new Promise((resolve) => setTimeout(resolve, writer.takes));
      writer.answered++;
      const said = JSON.stringify({ ok: true, text: "Thanks for writing. We will look into it and get back to you today.", why: "" });
      return { status: 200, body: JSON.stringify({ id: `msg_${++ids}`, type: "message", role: "assistant", model: "claude-stand-in", content: [{ type: "text", text: said }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 200, output_tokens: 40 } }) };
    }
    if (!host.startsWith("openrouter.ai") || !url.startsWith("/api/v1/chat/completions")) return { status: 404, body: JSON.stringify({ error: { message: `Not stood in for: ${host}${url}` } }) };
    model.calls++;
    model.atOnce++;
    model.most = Math.max(model.most, model.atOnce);
    try {
      await new Promise((resolve) => setTimeout(resolve, faults.slow[0] + options.random() * (faults.slow[1] - faults.slow[0])));
      const roll = options.random();
      const { busy, broken, dropped, garbled } = faults;
      if (faults.down || roll < busy + broken + dropped + garbled) model.failed++;
      if (faults.down) return { status: 503, body: JSON.stringify({ error: { message: "Down", code: 503 } }) };
      if (roll < busy) return { status: 429, body: JSON.stringify({ error: { message: "Rate limited", code: 429 } }) };
      if (roll < busy + broken) return { status: 502, body: JSON.stringify({ error: { message: "Bad gateway", code: 502 } }) };
      if (roll < busy + broken + dropped) return null;
      const shown = shownFrom(JSON.parse(body));
      const agent = agentIn(shown);
      model.byAgent[agent] = (model.byAgent[agent] ?? 0) + 1;
      const turn = turnFor(shown);
      const bad = roll < busy + broken + dropped + garbled;
      const calls = (turn.toolCalls ?? []).map((call) => ({ id: `call_${++ids}`, type: "function", function: { name: call.name, arguments: bad ? '{"cut off' : JSON.stringify(call.input) } }));
      return { status: 200, body: JSON.stringify({ model: "anthropic/claude-stand-in", choices: [{ finish_reason: calls.length ? "tool_calls" : "stop", message: { content: bad && !calls.length ? null : (turn.text ?? null), ...(calls.length ? { tool_calls: calls } : {}) } }], usage: { prompt_tokens: Math.round(body.length / 4), completion_tokens: 80 } }) };
    } finally {
      model.atOnce--;
    }
  }
  return {
    billing,
    faults,
    model,
    writer,
    live,
    set: (next: Partial<Faults>) => void Object.assign(faults, next),
    start: () => new Promise<void>((resolve) => server.listen(options.port, options.host, resolve)),
    stop: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
