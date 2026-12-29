/**
 * @vitest-environment edge-runtime
 *
 * A customer's yes to texts is for one number (the owner's decision, December 28, 2026). When the number on their record
 * changes, texts stop until they agree on the new one, whoever or whatever changed it.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { currentPermission, setPermission } from "./lib/compliance/permissions";
import { fileInquiry } from "./lib/sales/intake";

const OLD = "+15125550142";
const NEW = "+15125550143";
type S = Awaited<ReturnType<typeof setup>>;

describe("a customer's yes to texts and their number", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  /** A customer with a main contact, who agreed to texts and emails about their visits. */
  async function agreed() {
    const s = await setup(["Lena"]);
    const made = await s.as.mutation(api.clients.create, { companyId: s.companyId, type: "person", name: "Dana Whitfield", kind: "home", contact: { name: "Dana Whitfield", email: "dana@example.com", phone: "(512) 555-0142" }, addAnyway: true });
    if (!made.created) throw new Error("not created");
    const customerId = made.customerId;
    for (const channel of ["sms", "email"] as const)
      await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: customerId }, channel, category: "operational", status: "granted", source: "onboarding" });
    const contact = await s.t.run(async (ctx) => (await ctx.db.query("clientContacts").collect()).find((row) => row.customerId === customerId)!);
    return { ...s, customerId, contact };
  }
  const permission = (s: S, customerId: Id<"customers">, channel: "sms" | "email" = "sms") => s.t.run((ctx) => currentPermission(ctx, s.companyId, { kind: "customer", id: customerId }, channel, "operational"));
  const mayText = (s: S, customerId: Id<"customers">, to: string) => s.as.query(api.consent.check, { companyId: s.companyId, channel: "sms", to, recipient: { kind: "customer", id: customerId }, category: "operational", origin: "manual" });

  it("ends when their number is edited, says why, and counts again once they agree on the new one", async () => {
    const s = await agreed();
    expect((await permission(s, s.customerId))?.status).toBe("granted");
    // The same number, written another way.
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.customerId, phone: "512.555.0142" });
    expect((await permission(s, s.customerId))?.status).toBe("granted");

    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.customerId, phone: NEW });
    expect(await permission(s, s.customerId)).toMatchObject({ status: "withdrawn", numberChanged: true, evidence: expect.stringContaining("0142") });
    expect(await mayText(s, s.customerId, NEW)).toMatchObject({ ok: false, code: "no_permission", words: expect.stringContaining("phone number changed") });
    // Email is another address: their yes to it stands. And nobody is marked as having said STOP.
    expect((await permission(s, s.customerId, "email"))?.status).toBe("granted");
    expect(await s.t.run((ctx) => ctx.db.query("suppressions").collect())).toEqual([]);

    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.customerId }, channel: "sms", category: "operational", status: "granted", source: "verbal", evidence: "Said yes on the phone" });
    const now = await permission(s, s.customerId);
    expect(now?.status).toBe("granted");
    expect(now?.numberChanged).toBeUndefined();
  });

  it("ends when the main contact's number changes, or someone else becomes the main contact", async () => {
    const s = await agreed();
    const save = (over: Record<string, unknown>) => s.as.mutation(api.clients.saveContact, { companyId: s.companyId, customerId: s.customerId, contactId: s.contact._id, name: "Dana Whitfield", email: "dana@example.com", phone: OLD, roles: ["primary"], propertyIds: [], ...over } as never);
    await save({ email: "dana.w@example.com" });
    expect((await permission(s, s.customerId))?.status).toBe("granted");
    await save({ phone: NEW });
    expect((await permission(s, s.customerId))?.status).toBe("withdrawn");

    const other = await agreed();
    // A second contact changes nothing about where texts go.
    const second = { companyId: other.companyId, customerId: other.customerId, name: "Sam Whitfield", phone: NEW, propertyIds: [] };
    const { contactId } = await other.as.mutation(api.clients.saveContact, { ...second, roles: ["billing"] });
    expect((await permission(other, other.customerId))?.status).toBe("granted");
    await other.as.mutation(api.clients.saveContact, { ...second, contactId, roles: ["primary"] });
    expect((await permission(other, other.customerId))?.status).toBe("withdrawn");
  });

  it("a STOP stays a STOP: a new number doesn't turn it into something else", async () => {
    const s = await agreed();
    await s.t.run((ctx) => setPermission(ctx, { companyId: s.companyId, recipient: { kind: "customer", id: s.customerId }, channel: "sms", category: "operational", status: "withdrawn", source: "text_reply", stopKeyword: true, recordedBy: { kind: "recipient" }, at: Date.now(), actor: { kind: "system" } }));
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.customerId, phone: NEW });
    const row = await permission(s, s.customerId);
    expect(row).toMatchObject({ status: "withdrawn", stopKeyword: true });
    expect(row?.numberChanged).toBeUndefined();
  });

  it("a yes given for another number is not taken as one for the number on record", async () => {
    const s = await setup(["Lena"]);
    const made = await s.as.mutation(api.clients.create, { companyId: s.companyId, type: "person", name: "Dana Whitfield", kind: "home", contact: { name: "Dana Whitfield", email: "dana@example.com", phone: OLD }, addAnyway: true });
    if (!made.created) throw new Error("not created");
    const ask = (key: string, phone: string) =>
      s.t.run(async (ctx) =>
        fileInquiry(ctx, (await ctx.db.get(s.companyId))!, {
          contact: { name: "Dana Whitfield", email: "dana@example.com", phone },
          customerId: made.customerId,
          kind: "residential",
          source: { kind: "form" },
          inquiry: "A deep clean, please.",
          receivedAt: Date.now(),
          channel: "email",
          consent: [{ channel: "sms", source: "web_form", evidence: "Checked the box" }],
          dedupeKey: key,
          actor: { kind: "system" },
        } as never),
      );
    await ask("one", NEW);
    expect(await permission(s, made.customerId)).toBeNull();
    await ask("two", "512-555-0142");
    expect((await permission(s, made.customerId))?.status).toBe("granted");
  });

  it("every place that changes a customer's number ends the old yes", () => {
    // Places that only add a customer, blank one out at their request, or fill in the key for the number already there.
    const others = new Set(["clientImports.ts", "sales.ts", "textingPublic.ts", "googleAds.ts", "lib/sales/intake.ts", "lib/booking/handoff.ts", "lib/clients/directory.ts", "lib/trust/erase.ts"]);
    const root = path.resolve("convex");
    const writes = (readdirSync(root, { recursive: true }) as string[])
      .filter((file) => file.endsWith(".ts") && !file.includes("_generated") && !/\.test\.ts$/.test(file) && !/(^|\/)(growth|prospects?)/.test(file))
      .filter((file) => /phoneKey(:| =) ?phoneKeyOf|patch\([^;\n]*phoneKey/.test(readFileSync(path.join(root, file), "utf8")));
    const missing = writes.filter((file) => !others.has(file) && !readFileSync(path.join(root, file), "utf8").includes("await customerNumberChanged("));
    expect(writes.length).toBeGreaterThan(8);
    expect(missing).toEqual([]);
  });
});
