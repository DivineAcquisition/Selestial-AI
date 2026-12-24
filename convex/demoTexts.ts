/**
 * Permission to text about one booked sales call, and whether Selestial's number may be used for it at all
 * (docs/sales/demo-follow-up.md, "Appointment texts"). Texting is optional and separate from booking: a phone number on
 * the booking form is not permission, and neither is an email choice, an ad choice or an earlier booking.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { serverMutation, staffMutation } from "./lib/builders";
import { phoneRef } from "./lib/demo/answers";
import { keyHash } from "./lib/demo/booking";
import { byUid, currentOf } from "./lib/demo/chain";
import { chainFor, closeStep, consentOf, isOpen, note, recordConsent, stepsOf, textOffer } from "./lib/demo/sequence/engine";
import { demoSmsSender, saveSettings, sequenceSettings } from "./lib/demo/sequence/settings";
import { checkNumber } from "./lib/demo/sequence/telnyxNumber";
import { userError } from "./lib/errors";
import { normalPhone } from "./lib/growth/policy";
import { telnyxWebhookUrl } from "./lib/messaging/telnyx";
import { allow } from "./lib/rateLimit";

const HOUR = 60 * 60_000;

export type TextChoice = { status: "on" } | { status: "off" } | { status: "different_number" } | { status: "invalid" } | { status: "limited" };

/** The checkbox on the confirmation page. The number typed there must be the one on the booking; it is never shown or prefilled. */
export const choose = serverMutation({
  args: { key: v.string(), agreed: v.boolean(), phone: v.optional(v.string()), visitorKey: v.string() },
  handler: async (ctx, args): Promise<TextChoice> => {
    if (!(await allow(ctx, `demo-texts:${args.visitorKey.slice(0, 64)}`, 10, HOUR))) return { status: "limited" };
    const link = args.key.trim().slice(0, 80);
    const key = link
      ? await ctx.db
          .query("demoBookingKeys")
          .withIndex("by_hash", (q) => q.eq("hash", keyHash(link)))
          .unique()
      : null;
    if (!key || key.kind !== "confirm" || key.expiresAt < Date.now()) return { status: "invalid" };
    // Tries at the number are counted per link too, so a link can't be used to find it out.
    if (!(await allow(ctx, `demo-texts-key:${key._id}`, 10, 24 * HOUR))) return { status: "limited" };
    const first = await byUid(ctx, key.uid);
    const booking = first ? await currentOf(ctx, first) : null;
    if (!booking || booking.status !== "accepted") return { status: "invalid" };
    const chain = await chainFor(ctx, booking);
    if (!chain) return { status: "invalid" };
    if (!args.agreed) {
      const standing = await consentOf(ctx, chain, booking);
      if (standing) {
        await ctx.db.patch(standing._id, { revokedAt: Date.now(), revokedWhy: "Turned off on the confirmation page" });
        for (const step of await stepsOf(ctx, chain._id)) if (isOpen(step) && step.channel === "sms") await closeStep(ctx, step, "suppressed", "They turned texts off");
        await note(ctx, chain._id, "opt_out", "Turned appointment texts off on the confirmation page");
      }
      return { status: "off" };
    }
    if (!(await textOffer(ctx, booking))) return { status: "invalid" };
    const phone = normalPhone(args.phone);
    if (!phone) return { status: "invalid" };
    if (booking.prep?.phoneRef !== phoneRef(phone)) return { status: "different_number" };
    return (await recordConsent(ctx, chain, booking, phone, "confirmation_page")) ? { status: "on" } : { status: "invalid" };
  },
});

// ── The number ───────────────────────────────────────────────────────────────────────────────────

/** Staff ask Telnyx about the configured number. Reads only: nothing is bought, filed, changed or sent. */
export const checkTelnyx = staffMutation({
  capability: "growth.senders",
  args: {},
  handler: async (ctx) => {
    if (!demoSmsSender()) throw userError("Set DEMO_SMS_FROM and DEMO_SMS_PROFILE_ID on the deployment first.");
    await ctx.scheduler.runAfter(0, internal.demoTexts.readNumber, {});
    await note(ctx, null, "settings", "Asked Telnyx about the number for appointment texts", ctx.staff._id);
    return null;
  },
});

export const readNumber = internalAction({
  args: {},
  handler: async (ctx) => {
    const sender = demoSmsSender();
    if (!sender) return;
    const mock = process.env.MESSAGING_PROVIDER?.trim().toLowerCase() === "mock";
    const items = mock ? [{ id: "account", ok: true, words: "Test provider: no real number is used" }] : await checkNumber(fetch, { ...sender, webhookUrl: telnyxWebhookUrl() });
    await ctx.runMutation(internal.demoTexts.saveCheck, { ...sender, items });
  },
});

export const saveCheck = internalMutation({
  args: { from: v.string(), profileId: v.string(), items: v.array(v.object({ id: v.string(), ok: v.boolean(), words: v.string() })) },
  handler: async (ctx, args) => {
    const settings = await sequenceSettings(ctx);
    await saveSettings(ctx, { sms: { ...settings.sms, check: { at: Date.now(), ...args } } });
  },
});

/** A person compared the registered use case and opt-in with what these texts are, in Telnyx. Software can't read that. */
export const confirmUseCase = staffMutation({
  capability: "growth.senders",
  args: { confirmed: v.boolean() },
  handler: async (ctx, args) => {
    const settings = await sequenceSettings(ctx);
    await saveSettings(ctx, { sms: { ...settings.sms, useCaseConfirmedAt: args.confirmed ? Date.now() : undefined, useCaseConfirmedBy: args.confirmed ? ctx.staff._id : undefined }, updatedBy: ctx.staff._id });
    await note(ctx, null, "settings", args.confirmed ? "Confirmed that the registered use case covers appointment texts" : "Took back the use case confirmation", ctx.staff._id);
    return null;
  },
});
