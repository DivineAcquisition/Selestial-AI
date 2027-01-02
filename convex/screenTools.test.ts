/**
 * What a person can get done by asking in chat (docs/chat/04-screen-actions.md): the screens' own writes, reached from
 * Company Chat and from an agent's own chat. Each test asks for something that used to end in "go to that page", and
 * checks the record it made, that anything reaching someone outside waited for approval, and that the screen's own
 * refusals still hold.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, AREA, company, dispatchCleaner, dispatchJob, dispatchPlace, drainScheduled, HOUR, JOB_END, JOB_START, NOW, PRICE, readyMessaging, start, withLinkSecret, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { mockChat } from "./lib/chat/model";

type Setup = { t: T; as: ReturnType<T["withIdentity"]>; companyId: Id<"companies">; ask: (tool: string, input: Record<string, unknown>) => Promise<Doc<"chatActionSteps">>; approve: (step: Doc<"chatActionSteps">) => Promise<Doc<"chatActionSteps">> };
let keys = 0;

async function setup(role: "owner" | "office" = "owner"): Promise<Setup> {
  const t = start();
  const owner = await company(t, "owner", "Elm Cleaning");
  const as = role === "owner" ? owner.as : await addMember(t, owner.as, owner.companyId, "office", "office");
  const { companyId } = owner;
  billing.seed(companyId, { plan: "expand", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId });
  const latest = (tool: string) => t.run(async (ctx) => (await ctx.db.query("chatActionSteps").collect()).filter((row) => row.tool === tool).at(-1)!);
  return {
    t,
    as,
    companyId,
    ask: async (tool, input) => {
      mockChat.script = [{ toolCalls: [{ name: tool, input }] }, { text: "Done." }];
      await as.mutation(api.chat.send, { companyId, text: "Please.", clientKey: `k-${(keys += 1)}` });
      for (let i = 0; i < 6; i += 1) await drainScheduled(t);
      return latest(tool);
    },
    approve: async (step) => {
      await as.mutation(api.chat.decideStep, { companyId, stepId: step._id, approve: true });
      for (let i = 0; i < 6; i += 1) await drainScheduled(t);
      return (await t.run((ctx) => ctx.db.get(step._id)))!;
    },
  };
}
const data = (step: Doc<"chatActionSteps">) => JSON.parse(step.result ?? "{}") as Record<string, unknown>;
const all = (t: T, table: "jobs" | "customers" | "properties" | "assignments" | "invoices" | "payments" | "messages" | "salesOpportunities" | "cleaners" | "expenses" | "permissions" | "events") => t.run((ctx) => ctx.db.query(table).collect()) as Promise<Record<string, unknown>[]>;
const at = (time: string) => `2027-03-02T${time}`;

describe("What the screens do, asked for in chat", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    process.env.LINK_ORIGIN = "https://link.selestial.test";
    process.env.EMAIL_PROVIDER = "mock";
    mockChat.script = [];
    mockChat.seen = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["CHAT_MODEL", "LINK_ORIGIN", "EMAIL_PROVIDER"]) delete process.env[name];
    mockChat.script = [];
  });

  it("adds a client with their home, and asks before adding someone already on file", async () => {
    const s = await setup("office");
    const input = { name: "Dana Whitfield", type: "person", kind: "home", email: "dana@example.com", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA } };
    const added = await s.ask("add_client", input);
    expect(added.status).toBe("done");
    expect(await all(s.t, "customers")).toHaveLength(1);
    expect(await all(s.t, "properties")).toMatchObject([{ customerId: data(added).customerId, address: { postalCode: AREA } }]);

    const again = await s.ask("add_client", input);
    expect(again.status).toBe("refused");
    expect(JSON.stringify(again)).toContain("already on file");
    expect(await all(s.t, "customers")).toHaveLength(1);

    const property = data(added).propertyId;
    await s.ask("save_property", { customerId: data(added).customerId, propertyId: property, bedrooms: 3, parking: "Street" });
    await s.ask("save_property", { customerId: data(added).customerId, propertyId: property, pets: "One cat" });
    // What isn't given stays as it was.
    expect(await all(s.t, "properties")).toMatchObject([{ details: { bedrooms: 3, pets: "One cat" }, parking: "Street" }]);
  });

  it("says what is connected and what isn't, with the button that connects it, as the Integrations page does", async () => {
    const s = await setup();
    const member = (await s.t.run((ctx) => ctx.db.query("members").collect()))[0];
    await s.t.run((ctx) => ctx.db.insert("mailboxConnections", { companyId: s.companyId, provider: "gmail", address: "office@elm.example", sources: [], processFrom: NOW, status: "expired", failures: 0, createdBy: member._id, createdAt: NOW } as never));
    const whole = await s.ask("list_integrations", {});
    expect(whole.summary).toBe("Nothing is connected yet; needs attention: Gmail");
    const told = data(whole) as { needsAttention: { id: string; next: string; meanwhile: string }[]; notBuiltYet: { id: string }[] };
    expect(told.needsAttention).toMatchObject([{ id: "gmail", account: "Reconnect needed", next: expect.stringContaining("reconnects it"), meanwhile: expect.stringContaining("Inbox monitoring") }]);
    expect(told.notBuiltYet.map((row) => row.id)).toContain("xero");
    expect(await s.ask("list_integrations", { app: "gmail" })).toMatchObject({ status: "done", link: { href: "/app/settings/connected-apps?tool=gmail", label: "Reconnect Gmail" } });
    expect(await s.ask("list_integrations", { app: "quo" })).toMatchObject({ link: { href: "/app/settings/connected-apps/quo", label: "Connect Quo (formerly OpenPhone)" } });
    // One Selestial doesn't offer yet can be asked for, once.
    expect(data(await s.ask("request_integration", { app: "xero" }))).toMatchObject({ alreadyAsked: false });
    expect(data(await s.ask("list_integrations", { app: "xero" }))).toMatchObject({ standing: "not_built", next: expect.stringContaining("already asked") });
    expect((await s.ask("request_integration", { app: "gmail" })).status).toBe("refused");
  });

  it("books, moves, staffs and cancels a visit, each only once approved", async () => {
    const s = await setup();
    await readyMessaging(s.t, s.companyId);
    const serviceKey = await publish(s.as, s.companyId, homeSpec());
    const place = await dispatchPlace(s.as, s.companyId);
    const rosa = await dispatchCleaner(s.as, s.companyId, "Rosa Vega");
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["dispatch"] }));

    const book = await s.ask("book_visit", { customerId: place.customerId, serviceKey, startsAt: at("10:00"), minutes: 120, quote: { bedrooms: 2, bathrooms: 1 } });
    expect(book.status).toBe("awaiting_approval");
    // The price is the engine's, and trying the booking out left nothing behind.
    expect(book.preview?.lines.join(" ")).toContain("$140.00");
    expect(await all(s.t, "jobs")).toHaveLength(0);
    const booked = await s.approve(book);
    expect(booked.status).toBe("done");
    expect(await all(s.t, "jobs")).toMatchObject([{ startsAt: JOB_START, endsAt: JOB_END, priceCents: 14000, status: "scheduled" }]);
    const jobId = data(booked).jobId as Id<"jobs">;

    // Dispatch is paused: the person's own offer still goes.
    const offer = await s.ask("change_visit_crew", { jobId, cleanerId: rosa, change: "offer" });
    expect(offer.preview?.lines.join(" ")).toContain("Pay: $70.00");
    expect(await all(s.t, "assignments")).toHaveLength(0);
    await s.approve(offer);
    expect(await all(s.t, "assignments")).toMatchObject([{ cleanerId: rosa, status: "offered", payCents: 7000 }]);
    const twice = await s.ask("change_visit_crew", { jobId, cleanerId: rosa, change: "offer" });
    expect(twice).toMatchObject({ status: "refused" });

    const move = await s.ask("move_visit", { jobId, startsAt: at("13:00"), tellClient: "told" });
    expect(move.preview?.lines.join(" ")).toMatch(/1:00 PM|1 PM|13:00/);
    await s.approve(move);
    expect(await all(s.t, "jobs")).toMatchObject([{ startsAt: JOB_START + 3 * HOUR, endsAt: JOB_END + 3 * HOUR }]);

    const cancel = await s.ask("cancel_visit", { jobId, reason: "They are away.", tellClient: "none" });
    expect(cancel.status).toBe("awaiting_approval");
    await s.approve(cancel);
    expect(await all(s.t, "jobs")).toMatchObject([{ status: "cancelled" }]);
  });

  it("says why a booking can't be made before asking anyone to approve it", async () => {
    const s = await setup();
    const serviceKey = await publish(s.as, s.companyId, homeSpec());
    const place = await dispatchPlace(s.as, s.companyId);
    const asked = { customerId: place.customerId, serviceKey, minutes: 120 };
    expect(await s.ask("book_visit", { ...asked, startsAt: at("10:00"), quote: { bedrooms: 2 } })).toMatchObject({ status: "refused", summary: expect.stringContaining("This price needs") });
    expect(await s.ask("book_visit", { ...asked, startsAt: "2027-03-02", quote: { bedrooms: 2, bathrooms: 1 } })).toMatchObject({ status: "refused", summary: "Ask what time it starts." });

    // Outside the area: refused, then fixed here, then booked.
    await s.approve(await s.ask("set_service_area", { addZips: ["77001"] }));
    const outside = await s.ask("book_visit", { ...asked, startsAt: at("10:00"), quote: { bedrooms: 2, bathrooms: 1 } });
    expect(outside.status).toBe("refused");
    await s.approve(await s.ask("set_service_area", { addZips: [AREA] }));
    expect((await s.ask("book_visit", { ...asked, startsAt: at("10:00"), quote: { bedrooms: 2, bathrooms: 1 } })).status).toBe("awaiting_approval");
    expect(await all(s.t, "jobs")).toHaveLength(0);
  });

  it("asks again when the visit changed after the preview", async () => {
    const s = await setup();
    const place = await dispatchPlace(s.as, s.companyId);
    const jobId = await dispatchJob(s.as, s.companyId, place);
    const cancel = await s.ask("cancel_visit", { jobId, reason: "They are away.", tellClient: "none" });
    await s.t.run((ctx) => ctx.db.patch(jobId, { startsAt: JOB_START + HOUR, endsAt: JOB_END + HOUR }));
    expect((await s.approve(cancel)).status).not.toBe("done");
    expect(await all(s.t, "jobs")).toMatchObject([{ status: "scheduled" }]);
  });

  it("writes, sends and settles an invoice", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const place = await dispatchPlace(s.as, s.companyId);
      await s.t.run((ctx) => ctx.db.patch(place.customerId, { email: "dana@example.com" }));
      const jobId = await dispatchJob(s.as, s.companyId, place);

      const draft = await s.ask("create_invoice", { jobId });
      expect(draft).toMatchObject({ status: "done" });
      expect(await all(s.t, "invoices")).toMatchObject([{ status: "draft", totals: { totalCents: PRICE } }]);
      const invoice = data(draft).invoiceId as string;

      // Nobody recorded that Dana may be emailed: said before anyone is asked to approve, and cleared here.
      const stopped = await s.ask("send_invoice", { invoice, channel: "email" });
      expect(stopped).toMatchObject({ status: "refused", summary: expect.stringContaining("no recorded permission") });
      const agreed = await s.ask("record_message_permission", { who: "customer", id: place.customerId, channel: "email", about: "operational", permission: "granted", how: "verbal", proof: "On the phone on March 1, noted on their file." });
      expect(agreed.preview?.lines.join(" ")).toContain("On the phone on March 1");
      await s.approve(agreed);

      const send = await s.ask("send_invoice", { invoice, channel: "email" });
      expect(send.status, send.summary).toBe("awaiting_approval");
      expect(send.preview?.lines.join("\n")).toMatch(/dana@example\.com[\s\S]*\$160\.00/);
      // Trying it out issued nothing and queued nothing.
      expect(await all(s.t, "invoices")).toMatchObject([{ status: "draft" }]);
      expect((await all(s.t, "messages")).filter((row) => row.purpose === "invoice_sent")).toHaveLength(0);
      expect((await s.approve(send)).status).toBe("done");
      expect((await all(s.t, "messages")).filter((row) => row.purpose === "invoice_sent")).toHaveLength(1);
      expect(await all(s.t, "invoices")).toMatchObject([{ status: "open" }]);

      const over = await s.ask("record_payment", { invoice, amountDollars: 200, method: "check" });
      expect(over).toMatchObject({ status: "refused", summary: expect.stringContaining("still owed") });
      const pay = await s.ask("record_payment", { invoice, amountDollars: 160, method: "check", reference: "1042" });
      expect(await all(s.t, "payments")).toHaveLength(0);
      await s.approve(pay);
      expect(await all(s.t, "payments")).toMatchObject([{ amountCents: PRICE, source: "manual", method: "check" }]);
      expect(await all(s.t, "invoices")).toMatchObject([{ status: "paid" }]);

      expect(data(await s.ask("log_expense", { amountDollars: 42.5, vendor: "Ace Supply", category: "Supplies", jobId }))).toMatchObject({ recorded: true });
      expect(await all(s.t, "expenses")).toMatchObject([{ amountCents: 4250, status: "recorded" }]);
    });
  });

  it("keeps money and settings with the Owner", async () => {
    const s = await setup("office");
    for (const [tool, input] of [
      ["create_invoice", { customerId: "x", lines: [{ description: "Clean", dollarsEach: 1 }] }],
      ["set_agent_permission", { action: "sales.follow_up", level: "execute" }],
      ["resume_agent", { agent: "sales" }],
      ["set_service_area", { addZips: ["77001"] }],
    ] as const) {
      const step = await s.ask(tool, input);
      expect(step?.status ?? "refused", tool).not.toMatch(/done|awaiting_approval/);
    }
    expect(await all(s.t, "invoices")).toHaveLength(0);
  });

  it("fills in what stops a lead's quote, and keeps consent to what was said", async () => {
    const s = await setup();
    const serviceKey = await publish(s.as, s.companyId, homeSpec());
    const added = await s.ask("add_lead", { name: "Maria Lopez", phone: "+15125550170", kind: "residential", inquiry: "Weekly clean", channel: "sms" });
    expect(JSON.stringify(data(added))).toContain("No permission to message them");
    const opportunityId = data(added).opportunityId as string;
    const bad = await s.ask("update_lead", { opportunityId, serviceKey, facts: [{ key: "bedrooms", value: "a few" }] });
    expect(bad).toMatchObject({ status: "refused", summary: "Bedrooms needs a number." });
    const filled = await s.ask("update_lead", { opportunityId, serviceKey, facts: [{ key: "bedrooms", value: "3" }, { key: "bathrooms", value: "2" }], address: { line1: "9 Oak St", city: "Austin", region: "TX", postalCode: AREA } });
    expect(filled.status).toBe("done");
    const [row] = await all(s.t, "salesOpportunities");
    expect(row).toMatchObject({ serviceKey, facts: expect.arrayContaining([expect.objectContaining({ key: "bedrooms", value: 3, status: "confirmed" }), expect.objectContaining({ key: "postalCode", value: AREA })]) });
    // Won is never something chat can say.
    expect(await s.ask("update_lead", { opportunityId, stage: "won" })).toMatchObject({ status: "refused", summary: expect.stringContaining("confirmed booking") });
  });

  it("adds a cleaner with their hours, and says which visits fall in their time away", async () => {
    const s = await setup();
    const added = await s.ask("add_cleaner", { name: "Luis Ortega", engagement: "employee", zips: [AREA], hours: [{ day: "tuesday", from: "08:00", to: "16:00" }] });
    expect(added.status).toBe("done");
    expect(await s.t.run((ctx) => ctx.db.query("availabilityWindows").collect())).toMatchObject([{ weekday: 2, startMinute: 480, endMinute: 960 }]);

    const rosa = await dispatchCleaner(s.as, s.companyId, "Rosa Vega");
    const place = await dispatchPlace(s.as, s.companyId);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["dispatch"] }));
    const jobId = await dispatchJob(s.as, s.companyId, place);
    const assignmentId = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId, cleanerId: rosa, respondBy: NOW + HOUR, payCents: 8000 });
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId, answer: "accepted" });
    const away = await s.ask("set_cleaner_availability", { cleanerId: rosa, awayFrom: "2027-03-02" });
    expect(data(away)).toMatchObject({ stillOnVisits: [jobId] });
    const dropped = await s.ask("change_visit_crew", { jobId, cleanerId: rosa, change: "cannot_come", reason: "She is away." });
    await s.approve(dropped);
    expect((await s.t.run((ctx) => ctx.db.get(assignmentId)))?.status).toBe("cancelled");
  });

  it("turns a permission or an agent back on only with the Owner's approval, and pauses at once", async () => {
    const s = await setup();
    await s.ask("pause_agent", { agent: "sales" });
    expect((await s.t.run((ctx) => ctx.db.get(s.companyId)))?.pausedAgents).toContain("sales");
    const resume = await s.ask("resume_agent", { agent: "sales" });
    expect((await s.t.run((ctx) => ctx.db.get(s.companyId)))?.pausedAgents).toContain("sales");
    await s.approve(resume);
    expect((await s.t.run((ctx) => ctx.db.get(s.companyId)))?.pausedAgents).not.toContain("sales");

    const change = await s.ask("set_agent_permission", { action: "retention.reactivation_offer", level: "off" });
    expect(change.preview?.summary).toMatch(/to Off$/);
    expect((await all(s.t, "permissions")).filter((row) => row.action === "retention.reactivation_offer" && row.level === "off")).toHaveLength(0);
    await s.approve(change);
    expect((await all(s.t, "permissions")).find((row) => row.action === "retention.reactivation_offer")).toMatchObject({ level: "off" });
    expect(await s.ask("set_agent_permission", { action: "sales.discount_out_of_band", level: "execute" })).toMatchObject({ status: "refused" });
  });

  it("takes a template service from example amounts to one the Owner can publish", async () => {
    const s = await setup();
    const started = await s.ask("start_service_draft", { name: "Carpet cleaning", category: "specialty", templateId: "sp-carpet" });
    expect(started.status).toBe("done");
    const { toConfirm } = data(started) as { toConfirm: { templateAmounts: string[]; requirements: string[] } };
    expect(toConfirm.templateAmounts.length).toBeGreaterThan(0);
    expect(toConfirm.requirements.length).toBeGreaterThan(0);
    const serviceId = data(started).serviceId as string;
    const some = await s.ask("edit_service_draft", { service: serviceId, changes: { amountsConfirmed: true, confirmRequirements: [toConfirm.requirements[0], "Something else"] } });
    expect(data(some)).toMatchObject({ notFound: ['requirement "Something else"'], toConfirm: { requirements: toConfirm.requirements.slice(1) } });
    const rest = await s.ask("edit_service_draft", { service: serviceId, changes: { confirmRequirements: toConfirm.requirements } });
    expect(data(rest)).toMatchObject({ blockers: [] });
    expect(data(rest).toConfirm).toBeUndefined();
  });

  it("works from an agent's own chat, with the same approval", async () => {
    process.env.AGENT_LLM_PROVIDER = "mock";
    try {
      const s = await setup();
      const place = await dispatchPlace(s.as, s.companyId);
      const jobId = await dispatchJob(s.as, s.companyId, place);
      resetMockAgentLLM();
      const args = JSON.stringify({ jobId, reason: "They are away.", tellClient: "none" });
      mockAgentLLM.script = [{ toolCalls: [{ name: "use_app_action", input: { tool: "add_client", arguments: JSON.stringify({ name: "Ana Ruiz", type: "person", kind: "home" }) } }] }, { toolCalls: [{ name: "use_app_action", input: { tool: "cancel_visit", arguments: args } }] }, { text: "Waiting for you." }];
      await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "dispatch", text: "Add Ana Ruiz as a client and cancel Dana's visit tomorrow." });
      for (let i = 0; i < 10; i += 1) await drainScheduled(s.t);
      // A plain record is made at once; a cancellation waits for the person.
      expect((await all(s.t, "customers")).map((row) => row.name)).toContain("Ana Ruiz");
      const approval = (await s.t.run((ctx) => ctx.db.query("approvals").collect())).find((row) => row.proposal?.kind === "agent_runtime")!;
      expect(approval.summary).toContain("Cancel Dana Whitfield's");
      expect(approval.authorizes).toContain("The client isn't told.");
      expect(await all(s.t, "jobs")).toMatchObject([{ status: "scheduled" }]);
      await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
      for (let i = 0; i < 4; i += 1) await drainScheduled(s.t);
      expect(await all(s.t, "jobs")).toMatchObject([{ status: "cancelled" }]);
    } finally {
      delete process.env.AGENT_LLM_PROVIDER;
      resetMockAgentLLM();
    }
  });

  it("runs only what is listed, only for an active member, and undoes a rehearsal", async () => {
    const s = await setup();
    const member = (await s.t.run((ctx) => ctx.db.query("members").collect()))[0];
    const call = (extra: Record<string, unknown>) => s.t.mutation(internal.chatScreens.perform, { companyId: s.companyId, memberId: member._id, screen: "clients.create", args: { type: "person", name: "Dana", kind: "home" }, rehearse: false, ...extra } as never);
    await expect(call({ screen: "companies.close" })).rejects.toThrow("isn't something chat can do");
    await expect(call({ screen: "constructor" })).rejects.toThrow("isn't something chat can do");
    await expect(call({ rehearse: true })).rejects.toThrow("chat_rehearsed");
    expect(await all(s.t, "customers")).toHaveLength(0);
    const other = await company(s.t, "other", "Oak Cleaning");
    await expect(call({ companyId: other.companyId })).rejects.toThrow("no longer have access");
    await s.t.run((ctx) => ctx.db.patch(member._id, { status: "removed" as never }));
    await expect(call({})).rejects.toThrow("no longer have access");
  });
});
