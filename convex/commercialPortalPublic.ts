/**
 * The facility portal as a client's contact opens it: a private link, no sign-in and no account (docs/commercial/05-expand.md).
 *
 * The link is the only authorization. It names one grant, and everything shown or asked is checked against that grant's own
 * sites and sections on every call, so changing anything in the address or in a request opens nothing else.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { bookingSettingsOf } from "./lib/booking/settings";
import { salesLinkMutation, salesLinkQuery } from "./lib/builders";
import { withholdAccess } from "./lib/clientCare/read";
import { addEntry, openRequest } from "./lib/clientCare/requests";
import { careSettings } from "./lib/clientCare/settings";
import { agreements, invoices, openDoor, reports, requests, schedule, siteName } from "./lib/commercial/portal";
import { KEY } from "./lib/commercial/supplies";
import { readProfile } from "./lib/compliance/profile";
import { fileUrl } from "./lib/files/intake";
import { allow } from "./lib/rateLimit";
import { seriousReason } from "./lib/retention/cases";

type Ctx = QueryCtx | MutationCtx;
async function resolve(ctx: Ctx, publicId: string): Promise<{ grant: Doc<"portalGrants">; company: Doc<"companies"> } | null> {
  const grant = await ctx.db
    .query("portalGrants")
    .withIndex("by_publicId", (q) => q.eq("publicId", publicId))
    .unique();
  const company = grant ? await ctx.db.get(grant.companyId) : null;
  return grant && company ? { grant, company } : null;
}

export const view = salesLinkQuery({
  kind: "facility",
  resolve,
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    if (!ctx.link) return null;
    const { grant, company } = ctx.link;
    const now = Date.now();
    const settings = await bookingSettingsOf(ctx, company);
    const contactUs = await readProfile(ctx, company._id);
    const brand = { name: settings.profile.displayName, color: settings.profile.brandColor, logoUrl: settings.profile.logo ? await fileUrl(ctx, settings.profile.logo) : null, phone: settings.profile.phone ?? contactUs.identity.supportPhone ?? null, email: settings.profile.email ?? contactUs.identity.supportEmail ?? null };
    const door = await openDoor(ctx, grant, now);
    if (!door) return null;
    if (door.state === "closed") return { state: "closed" as const, why: door.why, brand };
    const can = grant.can;
    // The page says when it is being read, to the minute, so its lists move on as visits pass.
    const at = Math.abs(args.asOf - now) < 3_600_000 ? args.asOf : now;
    return {
      state: "open" as const,
      brand,
      person: door.contact.name,
      client: door.customer.name,
      expiresAt: grant.expiresAt,
      can,
      sites: door.sites.map((site) => ({ id: site._id, name: siteName(site), address: [site.address.line1, site.address.city].filter(Boolean).join(", ") })),
      schedule: can.schedule ? await schedule(ctx, door, at) : null,
      reports: can.reports ? await reports(ctx, door) : null,
      agreements: can.agreements ? await agreements(ctx, door) : null,
      invoices: can.invoices ? await invoices(ctx, door) : null,
      requests: can.requests ? await requests(ctx, door) : null,
    };
  },
});

const no = (why: string) => ({ ok: false as const, why });
const KIND = {
  request: { category: "general", outcome: "An answer", words: "Asked in the portal" },
  issue: { category: "complaint", outcome: "The issue put right", words: "Reported an issue in the portal" },
  extra: { category: "extra", outcome: "A price for the extra work", words: "Asked about extra work in the portal" },
} as const;

/** A request, an issue or a question about extra work. It becomes one Care request, and starts, prices and promises nothing. */
export const ask = salesLinkMutation({
  kind: "facility",
  resolve,
  args: { siteId: v.id("properties"), kind: v.union(v.literal("request"), v.literal("issue"), v.literal("extra")), words: v.string(), visitId: v.optional(v.id("jobs")), urgent: v.boolean(), key: v.string() },
  handler: async (ctx, args) => {
    const { grant, company } = ctx.link;
    const now = Date.now();
    const door = await openDoor(ctx, grant, now);
    if (!door || door.state !== "open" || !grant.can.requests) return no("This page can't take requests any more. Please contact the company directly.");
    const site = door.sites.find((row) => row._id === args.siteId);
    if (!site) return no("Choose one of your sites.");
    if (!KEY.test(args.key)) return no("Reload the page and try again.");
    const seen = await ctx.db
      .query("portalRequests")
      .withIndex("by_grant_key", (q) => q.eq("grantId", grant._id).eq("key", args.key))
      .unique();
    if (seen) return { ok: true as const };
    const words = args.words.trim();
    if (words.length < 5) return no("Say what you need in a few words.");
    if (words.length > 1_500) return no("That is too long. Please shorten it.");
    if (withholdAccess(words).withheld) return no("Please leave out door codes, alarm codes and where keys are kept. The company will ask for them safely.");
    const job = args.visitId ? await ctx.db.get(args.visitId) : null;
    if (args.visitId && (!job || job.companyId !== company._id || job.propertyId !== site._id)) return no("Choose one of the visits at this site.");
    if (!(await allow(ctx, `portal:${grant._id}`, 20, 3_600_000))) return no("That is a lot of requests in an hour. Please call the company.");
    const kind = KIND[args.kind];
    const serious = seriousReason(words);
    const contact = door.contact;
    const request = await openRequest(
      ctx,
      {
        companyId: company._id,
        customerId: door.customer._id,
        authority: { as: "contact", contactId: contact._id, name: contact.name, roles: contact.roles.filter((role) => role === "primary" || role === "billing" || role === "signer" || role === "site"), propertyIds: door.sites.map((row) => row._id) },
        conversation: contact.email ? { channel: "email", address: contact.email } : { channel: "sms", address: contact.phone ?? "" },
        propertyId: site._id,
        ...(job ? { jobId: job._id } : {}),
        category: kind.category,
        summary: `${kind.words}: "${words.replace(/\s+/g, " ").slice(0, 140)}" (${contact.name}, ${siteName(site)})`,
        requestedOutcome: kind.outcome,
        ask: { detail: words.slice(0, 400), ...(serious ? { serious } : {}) },
        urgency: serious || args.urgent ? "urgent" : "normal",
        ...(serious || args.urgent ? { urgencyReason: serious ?? "The client marked it urgent." } : {}),
        reader: "portal",
        origin: "portal",
        nextCheckAt: now + careSettings(company).respondWithinMinutes * 60_000,
      },
      { kind: "portal_contact", grantId: grant._id },
    );
    await addEntry(ctx, request, { kind: "received", text: `${contact.name} wrote in the portal about ${siteName(site)}: "${words.slice(0, 600)}"`, actor: { kind: "portal_contact", grantId: grant._id } });
    await ctx.db.insert("portalRequests", { companyId: company._id, grantId: grant._id, propertyId: site._id, kind: args.kind, words, requestId: request._id, key: args.key, createdAt: now });
    return { ok: true as const };
  },
});
