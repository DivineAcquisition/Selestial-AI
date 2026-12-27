/**
 * Who may open the facility portal, for which sites, and which sections (docs/commercial/05-expand.md). For Expand, not
 * released. An Owner or Manager decides each one. Making a link sends nothing: a person passes it on.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { commercialVerdict } from "./lib/commercial/access";
import { siteName } from "./lib/commercial/portal";
import { portalSectionsValidator } from "./lib/commercial/schema";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isOwner, type Role } from "./lib/roles";
import { linkToken, linkUrl, newLinkId, salesLinksConfigured } from "./lib/sales/links";
import { optionalText } from "./lib/text";

const { managerQuery, managerMutation } = entitledBuilders({ feature: "commercial_portal" });
const DAY = 86_400_000;
export const DAYS = [30, 90, 180, 365] as const;

const SECTION_WORDS = { schedule: "visits", reports: "reports", agreements: "agreements", invoices: "invoices", requests: "requests" } as const;
const canWords = (can: Doc<"portalGrants">["can"]) => (Object.keys(SECTION_WORDS) as (keyof typeof SECTION_WORDS)[]).filter((key) => can[key]).map((key) => SECTION_WORDS[key]).join(", ");

export const forClient = managerQuery({
  args: { customerId: v.id("customers"), asOf: v.number() },
  handler: async (ctx, args) => {
    const customer = await owned(ctx, args.customerId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_portal");
    if (!verdict.ok) return { allowed: false as const, unreleased: verdict.unreleased, why: verdict.words };
    const sites = (
      await ctx.db
        .query("properties")
        .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
        .take(200)
    ).map((site) => ({ id: site._id, name: siteName(site) }));
    const contacts = (
      await ctx.db
        .query("clientContacts")
        .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
        .take(100)
    ).filter((contact) => contact.status === "active");
    const grants = [];
    for (const row of await ctx.db
      .query("portalGrants")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
      .order("desc")
      .take(100)) {
      const contact = await ctx.db.get(row.contactId);
      const last = row.history.at(-1);
      grants.push({
        id: row._id,
        contactId: row.contactId,
        name: contact?.name ?? "A former contact",
        siteIds: row.propertyIds,
        sites: row.propertyIds.map((id) => sites.find((site) => site.id === id)?.name ?? "A removed site"),
        can: row.can,
        state: row.revoked || contact?.status !== "active" ? ("ended" as const) : row.expiresAt <= args.asOf ? ("expired" as const) : ("open" as const),
        expiresAt: row.expiresAt,
        last: last ? { text: last.text, at: last.at, by: (await ctx.db.get(last.by))?.name ?? "Someone" } : null,
        revision: row.revision,
      });
    }
    return { allowed: true as const, linksReady: salesLinksConfigured(), owner: isOwner(ctx.role), sites, contacts: contacts.map((contact) => ({ id: contact._id, name: contact.name, onlySites: contact.propertyIds })), grants };
  },
});

type Changing = MutationCtx & { companyId: Id<"companies">; member: Doc<"members">; role: Role };

async function checked(ctx: Changing, contactId: Id<"clientContacts">, propertyIds: Id<"properties">[], can: Doc<"portalGrants">["can"], before: Doc<"portalGrants">["can"] | null) {
  const contact = await owned(ctx, contactId);
  if (contact.status !== "active") throw userError("Choose a current contact.");
  if (!contact.email && !contact.phone) throw userError(`Add ${contact.name}'s email or phone first, so an answer can reach them.`);
  if (!propertyIds.length) throw userError("Choose at least one site.");
  if (propertyIds.length > 100 || new Set(propertyIds).size !== propertyIds.length) throw userError("Choose each site once.");
  for (const id of propertyIds) {
    const site = await owned(ctx, id);
    if (site.customerId !== contact.customerId) throw userError("That site is another client's.");
    if (contact.propertyIds.length && !contact.propertyIds.includes(id)) throw userError(`${contact.name} is a contact for other sites only. Change that on their contact record first.`);
  }
  if (!Object.values(can).some(Boolean)) throw userError("Choose at least one thing they can see or do.");
  // Money and contract terms are the Owner's in Selestial, so showing them to someone outside is too.
  if (!isOwner(ctx.role) && ((can.invoices && !before?.invoices) || (can.agreements && !before?.agreements))) throw userError("Only the Owner can share invoices or agreements.");
  return contact;
}

/** Gives one contact access. Asked again for someone who has it, it answers with what they have. */
export const give = managerMutation({
  fullPlan: true,
  args: { contactId: v.id("clientContacts"), propertyIds: v.array(v.id("properties")), can: portalSectionsValidator, days: v.number() },
  handler: async (ctx, args) => {
    if (!(DAYS as readonly number[]).includes(args.days)) throw userError("Choose how long it stays open.");
    const contact = await checked(ctx, args.contactId, args.propertyIds, args.can, null);
    const now = Date.now();
    const live = (
      await ctx.db
        .query("portalGrants")
        .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", contact.customerId))
        .take(200)
    ).find((row) => row.contactId === contact._id && !row.revoked && row.expiresAt > now);
    if (live) return { grantId: live._id, repeated: true };
    const id = await ctx.db.insert("portalGrants", {
      companyId: ctx.companyId,
      customerId: contact.customerId,
      contactId: contact._id,
      propertyIds: args.propertyIds,
      can: args.can,
      publicId: newLinkId(),
      expiresAt: now + args.days * DAY,
      history: [{ at: now, by: ctx.member._id, text: `Opened for ${args.propertyIds.length} ${args.propertyIds.length === 1 ? "site" : "sites"}: ${canWords(args.can)}` }],
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "portal.access_given", actor: byMember(ctx), subject: { table: "portalGrants", id }, data: { sites: args.propertyIds.length } });
    return { grantId: id, repeated: false };
  },
});

const current = (row: Doc<"portalGrants">, revision: number) => {
  if (row.revision !== revision) throw userError("Someone else changed this access after you opened it. Reload to see it.");
  if (row.revoked) throw userError("This access has ended. Give it again to make a new link.");
};

/** Changes what the same link opens, from the next time it is used. */
export const change = managerMutation({
  fullPlan: true,
  args: { grantId: v.id("portalGrants"), revision: v.number(), propertyIds: v.array(v.id("properties")), can: portalSectionsValidator, days: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.grantId);
    current(row, args.revision);
    if (args.days !== null && !(DAYS as readonly number[]).includes(args.days)) throw userError("Choose how long it stays open.");
    await checked(ctx, row.contactId, args.propertyIds, args.can, row.can);
    const now = Date.now();
    await ctx.db.patch(row._id, {
      propertyIds: args.propertyIds,
      can: args.can,
      ...(args.days !== null ? { expiresAt: now + args.days * DAY } : {}),
      history: [...row.history, { at: now, by: ctx.member._id, text: `Changed to ${args.propertyIds.length} ${args.propertyIds.length === 1 ? "site" : "sites"}: ${canWords(args.can)}${args.days !== null ? `, for ${args.days} days` : ""}` }].slice(-50),
      revision: row.revision + 1,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "portal.access_changed", actor: byMember(ctx), subject: { table: "portalGrants", id: row._id }, data: { sites: args.propertyIds.length } });
    return null;
  },
});

/** Closes the link at once, wherever it was forwarded. */
export const end = managerMutation({
  windDown: true,
  fullPlan: true,
  args: { grantId: v.id("portalGrants"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.grantId);
    if (row.revoked) return null;
    const now = Date.now();
    const reason = optionalText(args.reason, "The reason", 200);
    await ctx.db.patch(row._id, { revoked: { at: now, by: ctx.member._id, ...(reason ? { reason } : {}) }, history: [...row.history, { at: now, by: ctx.member._id, text: `Ended${reason ? `: ${reason}` : ""}` }].slice(-50), revision: row.revision + 1, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "portal.access_ended", actor: byMember(ctx), subject: { table: "portalGrants", id: row._id }, data: {} });
    return null;
  },
});

/** The link, to pass on. `fresh` makes a new one and closes the old. Taking it is recorded; the link itself is never stored. */
export const link = managerMutation({
  fullPlan: true,
  args: { grantId: v.id("portalGrants"), revision: v.number(), fresh: v.boolean() },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.grantId);
    current(row, args.revision);
    const now = Date.now();
    if (row.expiresAt <= now) throw userError("This link has expired. Change how long it stays open first.");
    const publicId = args.fresh ? newLinkId() : row.publicId;
    const token = await linkToken("facility", publicId);
    if (!token) throw userError("Private links aren't set up on this deployment.");
    if (args.fresh) await ctx.db.patch(row._id, { publicId, updatedAt: now, revision: row.revision + 1, history: [...row.history, { at: now, by: ctx.member._id, text: "New link made; the old one stopped working" }].slice(-50) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "portal.link_taken", actor: byMember(ctx), subject: { table: "portalGrants", id: row._id }, data: { fresh: args.fresh } });
    return linkUrl("facility", token);
  },
});
