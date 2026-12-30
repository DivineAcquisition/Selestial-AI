/**
 * Telnyx and Resend, answered on this machine under their own names over HTTPS. The backend's container finds them here, so
 * the product's own adapters, retries, timeouts, signed webhooks and idempotency keys are what runs. What they took is the
 * run's independent record: it is kept here, outside the product, and compared with what each person should have been sent.
 */
import { createHmac, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import path from "node:path";

import { SITE_URL_, WORK, type Saved } from "./container";

export type Handed = { channel: "sms" | "email"; /** The product's own message id, from its idempotency key. */ key: string; to: string; from: string; subject: string; body: string; html: string; at: number; result: "taken" | "again" | "refused" | "down"; id: string };

export function providers(keys: Saved, now: () => number) {
  const handed: Handed[] = [];
  const unread: string[] = [];
  const known = new Map<string, { id: string; raw: string }>();
  /** Reports the carrier still owes: numbers ending 0004. */
  const owed: Handed[] = [];
  const state = { down: false, /** Every nth text's answer is lost after it was taken. */ loseEvery: 0, slowMs: [5, 40] as [number, number], webhooks: 0, webhookRetries: 0, repeats: 2, refusedWebhooks: [] as string[] };
  let open = 0;
  let pendingHooks = 0;
  let asked = 0;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** One signed event, tried again until the backend answers, as both services do. */
  async function post(at: string, headers: () => Record<string, string>, body: string) {
    pendingHooks += 1;
    try {
      for (let i = 0; i < 120; i += 1) {
        const answer = await fetch(`${SITE_URL_}${at}`, { method: "POST", headers: { "content-type": "application/json", ...headers() }, body }).catch(() => null);
        if (answer?.ok) return void (state.webhooks += 1);
        if (answer && answer.status < 500) return void state.refusedWebhooks.push(`${at} ${answer.status}`);
        state.webhookRetries += 1;
        await wait(250);
      }
      state.refusedWebhooks.push(`${at}: never taken`);
    } finally {
      pendingHooks -= 1;
    }
  }
  const telnyx = (event: { id: string; type: string; payload: object }) => {
    const body = JSON.stringify({ data: { record_type: "event", id: event.id, event_type: event.type, occurred_at: new Date(now()).toISOString(), payload: event.payload } });
    return post("/webhooks/telnyx", () => {
      const timestamp = String(Math.floor(now() / 1000));
      return { "telnyx-timestamp": timestamp, "telnyx-signature-ed25519": sign(null, Buffer.from(`${timestamp}|${body}`), keys.privateKey).toString("base64") };
    }, body);
  };
  const resend = (id: string, type: string, emailId: string) => {
    const body = JSON.stringify({ type, created_at: new Date(now()).toISOString(), data: { email_id: emailId } });
    return post("/webhooks/resend", () => {
      const timestamp = String(Math.floor(now() / 1000));
      return { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${createHmac("sha256", Buffer.from(keys.emailSecret.slice(6), "base64")).update(`${id}.${timestamp}.${body}`).digest("base64")}` };
    }, body);
  };
  /** The delivery report, more than once, as webhooks repeat themselves. */
  async function report(row: Handed, times = state.repeats) {
    const id = `evt-${row.id}`;
    const one = () => (row.channel === "sms" ? telnyx({ id, type: "message.finalized", payload: { id: row.id, to: [{ phone_number: row.to, status: "delivered" }], from: { phone_number: row.from }, parts: 1 } }) : resend(id, "email.delivered", row.id));
    await Promise.all(Array.from({ length: times }, one));
  }

  type Answer = { status: number; body: unknown; headers?: Record<string, string> } | null;
  async function answer(host: string, url: string, headers: Record<string, string | undefined>, raw: string): Promise<Answer> {
    await wait(state.slowMs[0] + Math.random() * (state.slowMs[1] - state.slowMs[0]));
    const text = host.startsWith("api.telnyx.com") && url === "/v2/messages";
    // Selestial's own hourly look at its account.
    if (host.startsWith("api.telnyx.com") && url === "/v2/balance") return { status: state.down ? 503 : 200, body: { data: { record_type: "balance", balance: "500.00", available_credit: "500.00", credit_limit: "0.00", currency: "USD" } } };
    if (!text && !(host.startsWith("api.resend.com") && url === "/emails")) {
      unread.push(`${host}${url}`);
      return { status: 404, body: { message: "Not stood in for." } };
    }
    const body = JSON.parse(raw) as { to: string | string[]; from: string; text: string; subject?: string; html?: string };
    const key = (headers["idempotency-key"] ?? "").replace(/^selestial-/, "");
    const row: Handed = { channel: text ? "sms" : "email", key, to: Array.isArray(body.to) ? body.to[0]! : body.to, from: body.from, subject: body.subject ?? "", body: body.text, html: body.html ?? "", at: now(), result: "taken", id: randomUUID() };
    if (state.down) {
      handed.push({ ...row, result: "down" });
      return { status: 503, body: { errors: [{ code: "50000" }] } };
    }
    const before = known.get(`${row.channel}:${key}`);
    if (before) {
      if (before.raw !== raw) return { status: text ? 422 : 409, body: { errors: [{ code: "10027" }] } };
      handed.push({ ...row, result: "again", id: before.id });
      return text ? { status: 200, headers: { "idempotent-replayed": "true" }, body: { data: { id: before.id, parts: 1, to: [{ status: "queued" }] } } } : { status: 200, body: { id: before.id } };
    }
    const tail = text ? row.to.slice(-4) : "";
    if (tail === "0001" || tail === "0007") {
      handed.push({ ...row, result: "refused" });
      return { status: 400, body: { errors: [{ code: tail === "0001" ? "40001" : "40300" }] } };
    }
    known.set(`${row.channel}:${key}`, { id: row.id, raw });
    handed.push(row);
    asked += 1;
    const lost = tail === "0006" || (state.loseEvery > 0 && text && asked % state.loseEvery === 0);
    if (tail === "0004") owed.push(row);
    else setTimeout(() => void report(row), 5 + Math.random() * 60);
    if (lost) return null;
    return text ? { status: 200, body: { data: { id: row.id, parts: Math.ceil(row.body.length / 153), to: [{ status: "queued" }] } } } : { status: 200, body: { id: row.id } };
  }

  const server = createServer({ key: readFileSync(path.join(WORK, "tls/leaf.key")), cert: readFileSync(path.join(WORK, "tls/leaf.crt")) }, (request, response) => {
    const chunks: Buffer[] = [];
    open += 1;
    response.on("close", () => (open -= 1));
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => void answer(String(request.headers.host ?? ""), request.url ?? "/", request.headers as Record<string, string>, Buffer.concat(chunks).toString("utf8")).then(
      (out) => {
        if (!out) return void request.socket.destroy();
        // One connection for each request: one kept open and closed here at the wrong moment would look like a lost answer.
        response.writeHead(out.status, { "content-type": "application/json", connection: "close", ...out.headers });
        response.end(JSON.stringify(out.body));
      },
      (error: Error) => {
        unread.push(error.message.slice(0, 200));
        response.writeHead(500).end("{}");
      },
    ));
  });
  return {
    handed,
    owed,
    unread,
    state,
    report,
    /** Nothing being answered, and no report on its way. */
    quiet: () => open === 0 && pendingHooks === 0,
    /** A text from a person's phone to a company's number, signed as Telnyx signs it. */
    textIn: async (from: string, to: string, text: string, times = 1) => {
      const id = `in-${randomUUID()}`;
      await Promise.all(Array.from({ length: times }, () => telnyx({ id, type: "message.received", payload: { id, from: { phone_number: from }, to: [{ phone_number: to }], text, parts: 1 } })));
    },
    /** What reached this number or address, in order. */
    to: (address: string, since = 0) => handed.filter((row) => row.to === address && row.result === "taken" && row.at >= since),
    start: () => new Promise<void>((resolve, reject) => server.once("error", reject).listen(443, "0.0.0.0", resolve)),
    stop: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
export type Providers = ReturnType<typeof providers>;
