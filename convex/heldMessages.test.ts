/**
 * @vitest-environment edge-runtime
 *
 * Messages that wait: each reason apart, never a recipient, never sent once their moment has passed, never twice, and
 * always asked the sending policy again (docs/sms/held-messages.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, readyMessaging, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { holdKind } from "./heldMessages";
import { addSuppression } from "./lib/compliance/permissions";
import { heldTooLong, HELD_FOR_PERSON_MS, HELD_MS } from "./lib/messaging/heldAge";

vi.setConfig({ testTimeout: 30_000 });
const DAY = 86_400_000;
const NOON = Date.UTC(2026, 11, 21, 18);

async function held(t: T, companyId: Id<"companies">, fields: Partial<Doc<"messages">> = {}) {
  return t.run((ctx) => ctx.db.insert("messages", { companyId, purpose: "reminder", to: "+15125550123", body: "See you tomorrow at 9.", status: "held", attempts: 0, dedupeKey: `k${Math.random()}`, queuedAt: Date.now() - DAY, ...fields } as never)) as Promise<Id<"messages">>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
});
afterEach(() => vi.useRealTimers());

describe("why a message waits", () => {
  it.each([
    [{ refusal: "quiet_hours" }, "quiet_hours"],
    [{ refusal: "not_registered" }, "registration"],
    [{ refusal: "sender_not_ready", problem: "Texting needs carrier registration approval. It was submitted and is waiting." }, "registration"],
    [{ refusal: "sender_not_ready", problem: "Texting needs the business name texts are sent as." }, "sender"],
    [{ refusal: "no_permission" }, "consent"],
    [{ refusal: "messaging_paused", holdReason: "messaging_paused" }, "paused_by_owner"],
    [{ holdReason: "messaging_balance", refusal: "quiet_hours" }, "company_funds"],
    [{ holdReason: "provider_paused", refusal: "quiet_hours" }, "provider"],
    [{ refusal: "inbox_disconnected" }, "inbox"],
    [{ refusal: "workflow_held", holdReason: "workflow_held" }, "workflow_hold"],
    [{}, "other"],
  ] as [Partial<Doc<"messages">>, string][])("%o is %s", (row, kind) => {
    expect(holdKind(row as Doc<"messages">)).toBe(kind);
  });

  it("is shown to staff by reason and age, without a recipient or a word of the message", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await held(t, companyId, { refusal: "quiet_hours", queuedAt: NOON - 11 * DAY });
    await held(t, companyId, { refusal: "quiet_hours" });
    await held(t, companyId, { refusal: "messaging_paused", holdReason: "messaging_paused" });
    await staffWith(t, { subject: "staff-a", email: "staff-a@example.com", name: "Ops" }, []);
    expect(await refusal(as.query(api.heldMessages.overview, {}))).toBe("Not found.");
    const view = await t.withIdentity(person("staff-a")).query(api.heldMessages.overview, {});
    expect(view.total).toBe(3);
    expect(view.groups[0]).toMatchObject({ kind: "quiet_hours", count: 2, tooOld: 1, companies: 1, oldestAt: NOON - 11 * DAY });
    expect(view.groups[1]).toMatchObject({ kind: "paused_by_owner", who: "The Owner" });
    expect(JSON.stringify(view)).not.toMatch(/5550123|tomorrow|Alpha/);
  });
});

describe("a held message's age", () => {
  it("is three days, and a week when a person was told it goes on resume", () => {
    const row = { queuedAt: NOON - HELD_MS - 1, holdReason: undefined, refusal: "quiet_hours" };
    expect(heldTooLong(row, NOON)).toBe(true);
    expect(heldTooLong({ ...row, queuedAt: NOON - HELD_MS + 1 }, NOON)).toBe(false);
    expect(heldTooLong({ ...row, holdReason: "messaging_paused" }, NOON)).toBe(false);
    expect(heldTooLong({ ...row, holdReason: "messaging_paused", queuedAt: NOON - HELD_FOR_PERSON_MS - 1 }, NOON)).toBe(true);
  });

  it("closes an old one unsent at its next look, and a second look changes nothing", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await readyMessaging(t, companyId);
    // The Owner's own test text: allowed whoever it goes to, so only its age is left to decide.
    const id = await held(t, companyId, { refusal: "quiet_hours", queuedAt: NOON - 11 * DAY, purpose: "texting_test" });
    await t.action(internal.messaging.deliver, { messageId: id });
    const closed = await t.run((ctx) => ctx.db.get(id));
    expect(closed).toMatchObject({ status: "not_sent", refusal: "too_late" });
    await t.action(internal.messaging.deliver, { messageId: id });
    expect(await t.run((ctx) => ctx.db.get(id))).toEqual(closed);
  });

  it("a STOP that came while it waited still decides, before its age does", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await readyMessaging(t, companyId);
    await t.run((ctx) => addSuppression(ctx as unknown as MutationCtx, { companyId, channel: "sms", address: "+15125550123", scope: "all", reason: "stop_keyword", at: NOON, actor: { kind: "system" } } as never));
    const id = await held(t, companyId, { refusal: "quiet_hours" });
    await t.action(internal.messaging.deliver, { messageId: id });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ status: "not_sent", refusal: "suppressed" });
  });
});
