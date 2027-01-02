/**
 * Email branding's one table (docs/email/08-branding.md). Each save is a new row and no row is ever edited: the newest is
 * how the company's email looks now, and a message keeps the id of the one its first attempt used
 * (`messages.brandingId`), so a retry looks exactly like the first try. No row means the company never set any.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const brandingChoicesValidator = v.object({
  logoSource: v.union(v.literal("company"), v.literal("custom"), v.literal("none")),
  /** The uploaded logo, only with "custom". The file is registered in bookingImages, and deleted with the company. */
  logo: v.optional(v.id("_storage")),
  accent: v.optional(v.string()),
  button: v.optional(v.string()),
  header: v.union(v.literal("light"), v.literal("dark")),
  layout: v.union(v.literal("classic"), v.literal("banner"), v.literal("letter")),
  logoAlign: v.union(v.literal("left"), v.literal("center")),
});

export const emailBrandingTables = {
  emailBranding: defineTable({
    companyId: v.id("companies"),
    /** Counts saves from 1, so a page opened before a newer save can't overwrite it. */
    revision: v.number(),
    choices: brandingChoicesValidator,
    savedBy: v.id("members"),
    savedAt: v.number(),
  }).index("by_company_revision", ["companyId", "revision"]),
};
