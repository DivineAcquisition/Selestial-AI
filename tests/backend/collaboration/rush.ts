/**
 * One company, and everyone pressing at the same moment, on a real Convex backend. The rest of the suite runs one call after
 * another (convex-test), so this is where two of them really meet: the database runs the one that lost again, against what
 * the winner left. Every step is the product's own public function, called over a connection of that person's own.
 *
 * Then the Inbox's writing help, with the backend killed while the answers are being written: no request may say it is still
 * writing once its credit has gone back, and nothing nobody got may be charged.
 */
import { execFileSync } from "node:child_process";

import type { standins } from "./standins";

type Row = Record<string, unknown> & { _id: string; companyId: string };
type Person = { query: <R>(name: string, args: object) => Promise<R>; mutation: <R>(name: string, args: object) => Promise<R> };
export type FailedJob = { name: string; state: { error?: string } };
type Kit = {
  run: string;
  issuer: string;
  container: string;
  signedIn: (subject: string) => Person;
  inside: <R>(kind: "query" | "mutation", name: string, args: object) => Promise<R>;
  table: (name: string, fields: string[], size?: number) => Promise<Row[]>;
  failedJobs: () => Promise<FailedJob[]>;
  check: (name: string, ok: boolean, detail?: string) => void;
  sleep: (ms: number) => Promise<unknown>;
  outside: ReturnType<typeof standins>;
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const AT_ONCE = 8;

/** Everyone at once: what each was told, or why they were refused. */
const together = <R>(people: Person[], press: (who: Person, n: number) => Promise<R>) =>
  Promise.all(people.map((who, n) => press(who, n).then((value) => ({ ok: true as const, value }), (error: { data?: { message?: string }; message?: string }) => ({ ok: false as const, why: String(error.data?.message ?? error.message).slice(0, 200) }))));

export async function rush(k: Kit) {
  const { check } = k;
  const subject = `rush-${k.run}`;
  /** The same person in as many tabs as there are presses. */
  const tabs = Array.from({ length: AT_ONCE }, () => k.signedIn(subject));
  const owner = tabs[0]!;
  const count = async (name: string, fields: string[] = []) => (await k.table(name, fields)).filter((row) => row.companyId === companyId);

  // ── Starting the company ──
  const terms = await owner.query<{ documentId: string }>("agreements:currentTerms", {});
  const made = await together(tabs, (who) => who.mutation<string>("companies:create", { name: `Rush Cleaning ${k.run}`, timezone: "America/New_York", acceptTerms: terms.documentId, setupKey: `rush-setup-${k.run}` }));
  const ids = new Set(made.map((row) => (row.ok ? row.value : row.why)));
  check("a company created by eight presses is one company", ids.size === 1 && made.every((row) => row.ok), [...ids].join(", "));
  const companyId = made[0]!.ok ? made[0]!.value : "";
  const smsNumber = "+14105552200";
  await k.inside("mutation", "collabStress:prepare", { companyId, smsNumber, agents: [], workflows: false });
  check("with one Owner and one setup", (await count("members")).length === 1 && (await count("companySetups")).length === 1);
  const managers = Array.from({ length: AT_ONCE }, (_, n) => `${subject}-manager-${n}`);
  await k.inside("mutation", "collabStress:office", { companyId, issuer: k.issuer, subjects: managers });
  const office = managers.map((name) => k.signedIn(name));

  // ── Dispatch ──
  const crew: string[] = [];
  for (let n = 0; n < AT_ONCE; n += 1) {
    const cleanerId = await owner.mutation<string>("cleaners:create", { companyId, name: `Rush Cleaner ${n}`, phone: `+1410555${3000 + n}`, engagement: "contractor", skills: [], serviceAreas: ["21230"] });
    await owner.mutation("cleaners:setStatus", { companyId, cleanerId, status: "ready" });
    await owner.mutation("availability:setWeek", { companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })) });
    await owner.mutation("cleaners:setPay", { companyId, cleanerId, pay: { kind: "share", shareBps: 5000 } });
    crew.push(cleanerId);
  }
  const place = async (n: number) => {
    const customerId = await owner.mutation<string>("customers:create", { companyId, name: `Rush Client ${n}`, kind: "home", phone: `+1410555${4000 + n}` });
    const propertyId = await owner.mutation<string>("properties:create", { companyId, customerId, kind: "home", address: { line1: `${n + 1} Light St`, city: "Baltimore", region: "MD", postalCode: "21230" } });
    return { customerId, propertyId };
  };
  const noon = Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 16 * HOUR;
  const visit = async (n: number, startsAt: number) => owner.mutation<string>("jobs:create", { companyId, ...(await place(n)), serviceType: "Standard clean", scope: "Whole home", startsAt, endsAt: startsAt + 2 * HOUR, priceCents: 15_000 });
  const offerTo = (jobId: string, cleanerId: string, who = owner) => who.mutation<string>("assignments:offer", { companyId, jobId, cleanerId, payCents: 7_500, respondBy: Date.now() + 6 * HOUR });
  const anyone = (n: number) => k.signedIn(`${subject}-phone-${n}`);

  const wanted = await visit(1, noon);
  const offers = await together(office, (who, n) => offerTo(wanted, crew[n]!, who));
  const links = async () => k.inside<{ assignmentId: string; cleanerId: string; token: string }[]>("query", "collabStress:offerLinks", { companyId });
  const open = (await links()).filter((link) => offers.some((row) => row.ok && row.value === link.assignmentId));
  const taken = await together(open.map((_, n) => anyone(n)), (who, n) => who.mutation<{ status: string }>("links:acceptOffer", { token: open[n]!.token }));
  const accepted = taken.filter((row) => row.ok && row.value.status === "accepted").length;
  const held = async (jobId: string) => (await count("assignments", ["jobId", "cleanerId", "status"])).filter((row) => row.jobId === jobId && row.status === "accepted").length;
  check(`a visit for one, offered to ${open.length} and accepted by all of them at the same moment, has one cleaner`, open.length > 1 && accepted === 1 && (await held(wanted)) === 1, `${accepted} told yes; the rest: ${[...new Set(taken.map((row) => (row.ok ? row.value.status : row.why)))].join(", ")}`);

  const clashing = await Promise.all([2, 3, 4, 5].map((n) => visit(n, noon + DAY + (n - 2) * 20 * 60_000)));
  const same = await together(office.slice(0, 4), (who, n) => offerTo(clashing[n]!, crew[7]!, who));
  const theirs = (await links()).filter((link) => same.some((row) => row.ok && row.value === link.assignmentId));
  const yes = await together(theirs.map((_, n) => anyone(n)), (who, n) => who.mutation<{ status: string }>("links:acceptOffer", { token: theirs[n]!.token }));
  const booked = (await Promise.all(clashing.map(held))).reduce((sum, n) => sum + n, 0);
  // The second offer is already refused: an open offer holds the cleaner's time as an accepted visit does.
  check("one cleaner offered four visits that overlap, at the same moment, is asked about one and has one", theirs.length === 1 && booked === 1, `${theirs.length} offered, ${booked} held; the rest: ${[...new Set(same.flatMap((row) => (row.ok ? [] : [row.why])))].join(", ")}; told ${yes.map((row) => (row.ok ? row.value.status : row.why)).join(", ")}`);

  const moving = await visit(6, noon + 2 * DAY);
  const seen = await owner.query<{ version: string }>("jobs:reschedulePreview", { companyId, jobId: moving, startsAt: noon + 2 * DAY + HOUR, endsAt: noon + 2 * DAY + 3 * HOUR });
  const moved = await together(office, (who, n) => who.mutation("jobs:reschedule", { companyId, jobId: moving, startsAt: noon + 2 * DAY + (n + 1) * HOUR, endsAt: noon + 2 * DAY + (n + 3) * HOUR, version: seen.version }));
  check("a visit eight people move at once moves once, and the others are told", moved.filter((row) => row.ok).length === 1, [...new Set(moved.map((row) => (row.ok ? "moved" : row.why)))].join(" | "));

  // ── Money ──
  const billed = await together(tabs, (who) => who.mutation<{ invoiceId: string }>("finance:createInvoice", { companyId, jobId: wanted }));
  const invoices = (await count("invoices", ["jobId", "totals", "revision", "status"])).filter((row) => row.jobId === wanted);
  check("a visit billed by eight presses has one invoice", invoices.length === 1 && billed.every((row) => row.ok && row.value.invoiceId === invoices[0]!._id), `${invoices.length}; ${[...new Set(billed.map((row) => (row.ok ? row.value.invoiceId : row.why)))].join(", ")}`);
  const invoiceId = invoices[0]!._id;
  const sent = await together(tabs, (who) => who.mutation("finance:issueInvoice", { companyId, invoiceId, revision: invoices[0]!.revision, dueDate: null }));
  const owed = (invoices[0]!.totals as { totalCents: number }).totalCents;
  const paid = await together(tabs, (who) => who.mutation<{ repeated?: boolean }>("finance:recordPayment", { companyId, invoiceId, amountCents: owed, method: "check", receivedOn: new Date(Date.now() - 12 * HOUR).toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey: `rush-check-${k.run}` }));
  const payments = (await count("payments", ["invoiceId", "amountCents", "status"])).filter((row) => row.invoiceId === invoiceId);
  const balance = ((await count("invoices", ["totals"])).find((row) => row._id === invoiceId)!.totals as { balanceCents: number; paidCents: number });
  check("a check recorded by eight presses is one payment for what was owed", owed === 15_000 && payments.length === 1 && balance.paidCents === owed && balance.balanceCents === 0, `${payments.length} payments, ${balance.paidCents} paid of ${owed}; ${[...new Set([...sent, ...paid].map((row) => (row.ok ? "ok" : row.why)))].join(" | ")}`);

  // ── Chat ──
  const said = await together(tabs, (who) => who.mutation("chat:send", { companyId, text: "What needs me today?", clientKey: `rush-chat-${k.run}` }));
  const messages = (await count("chatMessages", ["role"])).filter((row) => row.role === "user");
  check("a question sent by eight presses is asked once", messages.length === 1, `${messages.length}; ${[...new Set(said.map((row) => (row.ok ? "ok" : row.why)))].join(" | ")}`);

  // ── Writing help, with the backend killed under it ──
  const phone = "+14105554001";
  await k.inside("mutation", "inbound:telnyx", { eventId: `evt-rush-${k.run}`, to: smsNumber, from: phone, body: "Can you come an hour later on Friday?", receivedAt: Date.now() });
  const [conversation] = await count("smsConversations");
  if (!conversation) throw new Error("the text made no conversation");
  const conversationId = conversation._id;
  type Assist = Row & { state: string; problem: string | null; executionId: string | null; createdAt: number };
  const assists = async () => (await count("inboxAssists", ["state", "problem", "executionId", "createdAt", "result"])) as Assist[];
  const ended = async (within: number) => {
    const until = Date.now() + within;
    while (Date.now() < until && (await assists()).some((row) => row.state === "running")) await k.sleep(1000);
    return assists();
  };
  const askAll = () => together(office, (who) => who.mutation<string>("inbox:assist", { companyId, conversationId, kind: "suggest" }));
  k.outside.writer.takes = 1500;
  await askAll();
  const calm = await ended(60_000);
  check("eight people asking for a reply at once each get one", calm.length === AT_ONCE && calm.every((row) => row.state === "done"), [...new Set(calm.map((row) => `${row.state} ${row.problem ?? ""}`))].join(" | "));

  k.outside.writer.takes = 45_000;
  const before = k.outside.writer.asked;
  await askAll();
  for (let i = 0; i < 40 && k.outside.writer.asked < before + AT_ONCE; i += 1) await k.sleep(250);
  const writing = (await assists()).filter((row) => row.state === "running");
  execFileSync("docker", ["kill", "-s", "KILL", k.container], { stdio: "ignore" });
  await k.sleep(1500);
  execFileSync("docker", ["start", k.container], { stdio: "ignore" });
  console.log(`     the backend was killed with ${writing.length} answers being written, and started again`);
  k.outside.writer.takes = 1500;
  check("the answers were being written when it was killed", writing.length === AT_ONCE);
  const executions = async () => (await count("aiExecutions", ["task", "state", "settlement", "charged", "lockId", "lockExpiresAt"])).filter((row) => row.task === "inbox_reply_assist");
  const mine = new Set(writing.map((row) => row.executionId));
  const until = Math.max(...(await executions()).filter((row) => mine.has(row._id)).map((row) => Number(row.lockExpiresAt)));
  // Asked again meanwhile: nobody waits for the sweep to work.
  await askAll();
  const again = (await ended(90_000)).filter((row) => !calm.some((one) => one._id === row._id) && !writing.some((one) => one._id === row._id));
  check("asking again straight away works", again.length === AT_ONCE && again.every((row) => row.state === "done"), [...new Set(again.map((row) => `${row.state} ${row.problem ?? ""}`))].join(" | "));
  while (Date.now() < until + 2000) await k.sleep(5000);
  await k.inside("mutation", "stuckWork:sweep", {});
  const lost = async () => (await assists()).filter((row) => writing.some((one) => one._id === row._id));
  // Its passes follow one another for a quarter of a minute.
  for (let i = 0; i < 30 && (await lost()).some((row) => row.state === "running"); i += 1) await k.sleep(1000);
  const left = await lost();
  check("once their credit has gone back, none of the lost ones still says it is writing", left.length === AT_ONCE && left.every((row) => row.state !== "running"), [...new Set(left.map((row) => `${row.state}: ${row.problem ?? "an answer"}`))].join(" | "));

  const settledBy = Date.now() + 120_000;
  const unsettled = async () => (await executions()).filter((row) => row.lockId && !["confirmed", "released", "none", "expired"].includes(String(row.settlement)));
  while (Date.now() < settledBy && (await unsettled()).length) {
    await k.inside("mutation", "billing:sweep", {}).catch(() => undefined);
    await k.sleep(4000);
  }
  const ledger = await executions();
  const given = (await assists()).filter((row) => row.state === "done");
  const charged = ledger.filter((row) => Number(row.charged ?? 0) > 0);
  const locks = [...k.outside.billing.state.locks.entries()].filter(([id]) => ledger.some((row) => row.lockId === id));
  const confirmed = locks.filter(([, lock]) => lock.finalized === "confirm");
  const stillHeld = locks.filter(([, lock]) => lock.finalized === null && lock.expiresAt > Date.now());
  check("every answer that came was charged once, and nothing else was", charged.length === given.length && confirmed.length === given.length && given.every((row) => charged.some((one) => one._id === row.executionId)), `${given.length} answers, ${charged.length} charged here, ${confirmed.length} at the billing service`);
  check("no credit is still held", stillHeld.length === 0 && (await unsettled()).length === 0, `${ledger.map((row) => `${row.state}/${row.settlement}`).filter((value, n, all) => all.indexOf(value) === n).join(", ")}`);
  const failed = await k.failedJobs();
  const why = failed.map((row) => `${row.name}: ${String(row.state.error ?? "").replace(/\s+/g, " ").slice(0, 90)}`);
  console.log(`     background steps that failed: ${failed.length} (${[...new Set(why)].map((words) => `${why.filter((one) => one === words).length} × ${words}`).join(" | ") || "none"})`);
}
