/**
 * The handle every paid AI adapter is given (docs/economics/11-ai-ceiling.md). It is made in an action, for one piece of
 * work, by `paidAi(ctx, …)`, and is the only thing that can send a request to a provider that bills: before each send it
 * asks the ledger for the most that exact request can cost, and after it, it says what it did cost.
 *
 * Every HTTP attempt is its own send. An SDK's retry, the OpenRouter stand-in and a second model each ask again, so nothing
 * is ever sent on an earlier attempt's permission. If the ledger can't be reached, the answer is no.
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { boundMessages, hasDocument, type Bound } from "./bounds";
import type { Payer, Reserved, ReserveInput } from "./ledger";
import { deniedWords, type DenyReason, type WorkClass } from "./policy";
import { messagesCost, turnedAway, type Used } from "./settle";
import { tariffFor, tokenMicros } from "./tariffs";

const MINUTE = 60_000;
/** The most the ledger may take around one send: waiting for room, and writing the cost down. SDK clocks are given this much longer. */
export const LEDGER_WAIT_MS = 30_000;

/** Marks a request the ledger has allowed. The backend's own fetch refuses any billable request without it (lib/presenter/identity.ts). */
export const AUTHORIZED: unique symbol = Symbol.for("selestial.ai.authorized") as never;
export const markAuthorized = (init: RequestInit | undefined, attemptId: string): RequestInit => ({ ...init, [AUTHORIZED]: attemptId }) as RequestInit;

export class BudgetDenied extends Error {
  constructor(
    readonly reason: DenyReason,
    readonly words: string,
  ) {
    super(words);
    this.name = "BudgetDenied";
  }
}

/** The denial inside an error, through whatever wrapped it (an SDK reports a refused send as its own error). */
export function budgetDenial(error: unknown): BudgetDenied | null {
  if (error instanceof BudgetDenied) return error;
  const inner = (error as { error?: { error?: { type?: unknown; reason?: unknown; message?: unknown } } } | null)?.error?.error;
  if (inner?.type === DENIED_TYPE && typeof inner.message === "string") return new BudgetDenied(inner.reason as DenyReason, inner.message);
  const cause = (error as { cause?: unknown } | null)?.cause;
  return cause instanceof Error && cause !== error ? budgetDenial(cause) : null;
}

export const DENIED_HEADER = "x-selestial-ai-denied";
const DENIED_TYPE = "ai_ceiling";
/** An answer the SDK understands and never retries, in place of the request that wasn't sent. */
function deniedResponse(denied: BudgetDenied): Response {
  return new Response(JSON.stringify({ type: "error", error: { type: DENIED_TYPE, reason: denied.reason, message: denied.words } }), { status: 422, headers: { "content-type": "application/json", "x-should-retry": "false", [DENIED_HEADER]: denied.reason } });
}

export type Ticket = {
  readonly attemptId: Id<"aiSpendAttempts">;
  readonly micros: number;
  settle: (micros: number, evidence: string, more?: { used?: Partial<Used> & { seconds?: number; characters?: number }; requestId?: string }) => Promise<void>;
  leave: (why: string, more?: { atMostMicros?: number; requestId?: string }) => Promise<void>;
  release: (evidence: string) => Promise<void>;
};

export type PaidAi = {
  readonly [PAID]: true;
  /** Why the last send wasn't allowed, for the words a person reads. Null once one is. */
  readonly denied: BudgetDenied | null;
  /** Asks for one send. Throws BudgetDenied when it isn't allowed. */
  attempt: (bound: Bound, options?: { leaseMs?: number; signal?: AbortSignal | null }) => Promise<Ticket>;
  /** `inner` for an Anthropic-shaped endpoint: every request to it is allowed, sent and counted. */
  messagesFetch: (inner?: typeof fetch, options?: { timeoutMs?: number }) => typeof fetch;
};
declare const PAID: unique symbol;

export type PaidWork = {
  payer: Payer;
  /** Whose cost it is in the reports: "recruiter", "chat". */
  agent: string;
  /** What it is: "recruiter.applicant_file_read". */
  what: string;
  /** Selestial's own idea, or something a person or an event asked for. */
  work?: WorkClass;
  /** The piece of work, when it has an identity that outlives this action. */
  task?: string;
  /** Never sent twice: a picture, a video. */
  once?: boolean;
  leaseMs?: number;
  /** How long to wait for room other calls are holding. */
  waitMs?: number;
};

type Runner = Pick<ActionCtx, "runMutation">;
/**
 * Opens a company's month and counts what came before the ceiling, for the one adapter that sets its room aside inside its
 * own mutation (convex/higgsfieldJobs.ts). `paidAi` does this by itself.
 */
export async function openMonth(ctx: Runner, payer: { companyId: Id<"companies"> }): Promise<void> {
  let state: string = await ctx.runMutation(internal.aiBudget.openMonth, payer);
  while (state === "counting") state = await ctx.runMutation(internal.aiBudget.countStep, { payer });
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function urlOf(input: Parameters<typeof fetch>[0]): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

async function fingerprintOf(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function paidAi(ctx: Runner, input: PaidWork): PaidAi {
  const task = input.task ?? `call:${crypto.randomUUID()}`;
  const run = crypto.randomUUID().slice(0, 8);
  let sends = 0;
  let denied: BudgetDenied | null = null;
  const lease = input.leaseMs ?? 10 * MINUTE;
  /** The provider's own token count for a request with a PDF, kept so the stand-in provider needn't be asked for one it can't give. */
  const counts = new Map<string, number>();

  const refuse = async (reason: DenyReason, bound: Bound, detail?: string): Promise<never> => {
    denied = new BudgetDenied(reason, deniedWords(reason, Date.now()));
    try {
      await ctx.runMutation(internal.aiBudget.noteDenied, { payer: input.payer, reason, agent: input.agent, what: input.what, provider: bound.provider, model: bound.model, boundMicros: bound.ok ? bound.micros : null, ...(detail ? { detail: detail.slice(0, 200) } : {}) });
    } catch {
      // The refusal stands whether or not it could be written down.
    }
    throw denied;
  };

  const attempt = async (bound: Bound, options: { leaseMs?: number; fingerprint?: string; signal?: AbortSignal | null } = {}): Promise<Ticket> => {
    if (!bound.ok) return refuse("blocked", bound, `${bound.code}: ${bound.why}`);
    sends += 1;
    const ask: Omit<ReserveInput, "payer"> & { payer: Payer } = {
      payer: input.payer,
      key: `${task}:${run}:${sends}`,
      task,
      ...(input.once ? { once: true } : {}),
      claim: true,
      agent: input.agent,
      what: input.what,
      work: input.work ?? "customer",
      provider: bound.provider,
      model: bound.model,
      fingerprint: options.fingerprint ?? "",
      tariff: bound.tariff,
      boundMicros: bound.micros,
      leaseMs: options.leaseMs ?? lease,
    };
    const until = Date.now() + (input.waitMs ?? 10_000);
    // A database that is only busy is waited for a little longer than room is: the answer may well be yes.
    const patience = Date.now() + LEDGER_WAIT_MS - 5_000;
    for (let turn = 0; ; turn += 1) {
      // Whoever asked has given up, so there is nothing left to ask permission for.
      if (options.signal?.aborted) throw abortedError(options.signal);
      let answer: Reserved;
      try {
        answer = await ctx.runMutation(internal.aiBudget.reserve, ask);
      } catch (error) {
        // Many calls landing on one company at once can make the database give up on one of them. That is not a yes.
        if (Date.now() < patience && turn < 12) {
          await sleep(100 * 2 ** Math.min(turn, 5) * (0.5 + Math.random()));
          continue;
        }
        console.error("AI ceiling: the ledger could not be asked, so nothing was sent.", error);
        return refuse("unavailable", bound);
      }
      if (answer.ok) {
        denied = null;
        const pass = ticket(answer.attemptId, bound.micros);
        // Given up while the ledger was answering: nothing was sent, so nothing can have been billed.
        if (options.signal?.aborted) {
          await pass.release("never_sent");
          throw abortedError(options.signal);
        }
        return pass;
      }
      if (answer.reason === "reconciling" && answer.detail === "counting") {
        if ((await ctx.runMutation(internal.aiBudget.countStep, { payer: input.payer })) !== "held") continue;
      }
      if (answer.reason === "busy" && Date.now() < until) {
        await sleep(Math.min(2_000, 250 * 2 ** turn) * (0.5 + Math.random()));
        continue;
      }
      return refuse(answer.reason, bound, answer.detail);
    }
  };

  /** Ends are written down with a few tries: one that is lost leaves the whole amount set aside, never free. */
  const write = async (send: () => Promise<unknown>) => {
    for (let turn = 0; turn < 6; turn += 1) {
      try {
        await send();
        return;
      } catch (error) {
        if (turn === 5) console.error("AI ceiling: what a call cost could not be written down. Its whole amount stays set aside.", error);
        else await sleep(100 * 2 ** turn * (0.5 + Math.random()));
      }
    }
  };
  const ticket = (attemptId: Id<"aiSpendAttempts">, micros: number): Ticket => ({
    attemptId,
    micros,
    settle: (cost, evidence, more) => write(() => ctx.runMutation(internal.aiBudget.settle, { attemptId, micros: cost, evidence, ...(more?.used ? { used: more.used } : {}), ...(more?.requestId ? { requestId: more.requestId } : {}) })),
    leave: (why, more) => write(() => ctx.runMutation(internal.aiBudget.leave, { attemptId, why, ...(more?.atMostMicros !== undefined ? { atMostMicros: more.atMostMicros } : {}), ...(more?.requestId ? { requestId: more.requestId } : {}) })),
    release: (evidence) => write(() => ctx.runMutation(internal.aiBudget.release, { attemptId, evidence })),
  });

  const messagesFetch = (inner?: typeof fetch, options: { timeoutMs?: number } = {}): typeof fetch => {
    const send = inner ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    return async (request, init) => {
      const url = new URL(urlOf(request));
      const provider = url.hostname === "openrouter.ai" ? ("openrouter" as const) : ("anthropic" as const);
      // The SDK sends its body as text. Anything else can't be read, so it can't be limited, so it isn't sent.
      let body: unknown = null;
      const text = typeof init?.body === "string" ? init.body : "";
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      const fingerprint = await fingerprintOf(text);
      let counted: number | null = null;
      if (hasDocument(body)) {
        const same = await fingerprintOf(JSON.stringify([(body as { messages?: unknown }).messages, (body as { system?: unknown }).system ?? null, (body as { tools?: unknown }).tools ?? null]));
        counted = counts.get(same) ?? null;
        if (counted === null && provider === "anthropic") {
          counted = await countTokens(send, url, init, body as Record<string, unknown>);
          if (counted !== null) counts.set(same, counted);
        }
      }
      let pass: Ticket;
      try {
        pass = await attempt(boundMessages(provider, body, Date.now(), counted), { fingerprint, signal: init?.signal });
      } catch (error) {
        if (error instanceof BudgetDenied) return deniedResponse(error);
        throw error;
      }
      const model = (body as { model: string }).model;
      let response: Response;
      // The provider's time is counted from the send, not from when the ledger was first asked.
      const limit = timed(init?.signal, options.timeoutMs);
      try {
        response = await send(request, markAuthorized({ ...init, ...(limit.signal ? { signal: limit.signal } : {}) }, pass.attemptId));
      } catch (error) {
        await pass.leave(init?.signal?.aborted ? "aborted_before_answer" : "no_answer");
        throw error;
      } finally {
        limit.stop();
      }
      const requestId = response.headers.get("request-id") ?? response.headers.get("x-request-id") ?? undefined;
      if (!response.ok) {
        if (turnedAway(response.status)) await pass.release(`http_${response.status}`);
        else await pass.leave(`http_${response.status}`, { requestId });
        return response;
      }
      const type = response.headers.get("content-type") ?? "";
      if (type.includes("text/event-stream") && response.body) return countedStream(response, provider, model, (body as { max_tokens: number }).max_tokens, pass, requestId);
      // Read whole before anything is written down: the work is paid for by now, so giving up while the ledger is busy
      // must not lose it.
      let answered: string;
      try {
        answered = await response.text();
      } catch (error) {
        await pass.leave("answer_broke", { requestId });
        throw error;
      }
      const answer = parsed(answered);
      const cost = messagesCost(provider, model, answer);
      if (cost) await pass.settle(cost.micros, "usage_reported", { used: cost.used, requestId });
      else await pass.leave("no_usage_reported", { requestId });
      return whole(answered, response);
    };
  };

  return {
    get denied() {
      return denied;
    },
    attempt,
    messagesFetch,
  } as PaidAi;
}

const abortedError = (signal: AbortSignal): unknown => signal.reason ?? new DOMException("This operation was aborted", "AbortError");

/** One signal for a send: the caller's own, and a time limit that ends once the answer begins. */
function timed(from: AbortSignal | null | undefined, timeoutMs: number | undefined): { signal: AbortSignal | undefined; stop: () => void } {
  if (!timeoutMs) return { signal: from ?? undefined, stop: () => undefined };
  const own = new AbortController();
  const timer = setTimeout(() => own.abort(new DOMException("The provider took too long to answer.", "TimeoutError")), timeoutMs);
  // The caller may still stop a streamed answer after it has begun, so this one stays.
  if (from?.aborted) own.abort(from.reason);
  else from?.addEventListener("abort", () => own.abort(from.reason), { once: true });
  return { signal: own.signal, stop: () => clearTimeout(timer) };
}

export function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The answer again, already read, so nothing that happens to the connection can take it away. */
export function whole(text: string | ArrayBuffer, from: Response): Response {
  const headers = new Headers(from.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(text, { status: from.status, statusText: from.statusText, headers });
}

/** The provider's own count of a request, which it gives free of charge. Null when it can't be had; the request is then taken as the largest it could be. */
async function countTokens(send: typeof fetch, url: URL, init: RequestInit | undefined, body: Record<string, unknown>): Promise<number | null> {
  const fields = ["model", "messages", "system", "tools", "tool_choice", "thinking", "output_config"];
  try {
    const answer = await send(`${url.origin}/v1/messages/count_tokens`, { ...init, signal: AbortSignal.timeout(30_000), body: JSON.stringify(Object.fromEntries(Object.entries(body).filter(([key]) => fields.includes(key)))) });
    if (!answer.ok) return null;
    const count = ((await answer.json()) as { input_tokens?: unknown }).input_tokens;
    return typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : null;
  } catch {
    return null;
  }
}

/**
 * Passes a streamed answer on as it arrives, reading only its usage. The cost is written down before the last event is
 * handed over, so the work can't finish first. A stream that stops early leaves what it could still have cost set aside:
 * the input it reported, and the whole answer it was allowed.
 */
function countedStream(response: Response, provider: "anthropic" | "openrouter", model: string, maxTokens: number, pass: Ticket, requestId: string | undefined): Response {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let waiting = "";
  let message: { model?: unknown; usage: Record<string, unknown> } | null = null;
  let finished = false;
  let closed = false;

  const read = (line: string) => {
    if (!line.startsWith("data:")) return;
    try {
      const event = JSON.parse(line.slice(5)) as { type?: string; message?: { model?: unknown; usage?: Record<string, unknown> }; usage?: Record<string, unknown> };
      if (event.type === "message_start" && event.message?.usage) message = { model: event.message.model, usage: { ...event.message.usage } };
      // Later usage is cumulative and replaces what came before it, field by field.
      if (event.type === "message_delta" && event.usage && message) message.usage = { ...message.usage, ...Object.fromEntries(Object.entries(event.usage).filter(([, value]) => value !== null && value !== undefined)) };
      if (event.type === "message_stop") finished = true;
    } catch {
      // Not a whole event: the SDK decides what to do with it. Its cost is then unknown, which holds it all.
    }
  };
  const end = async (why: string) => {
    if (closed) return;
    closed = true;
    const cost = message ? messagesCost(provider, model, message) : null;
    if (finished && cost) return pass.settle(cost.micros, "usage_reported", { used: cost.used, requestId });
    const tariff = tariffFor(provider, model) ?? null;
    const input = message ? messagesCost(provider, model, { ...message, usage: { ...message.usage, output_tokens: 0, iterations: undefined } }) : null;
    // Several models may have been tried by the provider in one answer; then only the whole amount is safe.
    const single = message !== null && !Array.isArray(message.usage.iterations) && tariff !== null && tariff.fallbacks.length === 0;
    return pass.leave(why, { requestId, ...(single && input && tariff ? { atMostMicros: input.micros + tokenMicros(maxTokens, Math.max(tariff.output, tariff.long?.output ?? 0)) } : {}) });
  };

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          if (waiting) read(waiting);
          await end("stream_ended_early");
          controller.close();
          return;
        }
        waiting += decoder.decode(value, { stream: true });
        const lines = waiting.split("\n");
        waiting = lines.pop() ?? "";
        for (const line of lines) read(line.trimEnd());
        if (finished) await end("usage_reported");
        controller.enqueue(value);
      } catch (error) {
        await end("stream_broke");
        controller.error(error);
      }
    },
    async cancel(reason) {
      await end("stopped_by_reader");
      await reader.cancel(reason).catch(() => undefined);
    },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** A handle that allows nothing, for code that only asks whether a model is set up. A send on it is refused. */
export const noSpend: PaidAi = {
  denied: null,
  attempt: async () => {
    throw new BudgetDenied("unavailable", deniedWords("unavailable", Date.now()));
  },
  messagesFetch: () => async () => deniedResponse(new BudgetDenied("unavailable", deniedWords("unavailable", Date.now()))),
} as unknown as PaidAi;
