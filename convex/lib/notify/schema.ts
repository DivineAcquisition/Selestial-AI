/**
 * Notifications to the people who run a company (convex/lib/notify/catalog.ts). The notices themselves
 * are rows in the shared outbox (`messages`, purpose "member_notice"), so they are planned, sent, retried
 * and tracked exactly like every other message. Only what is particular to them lives here.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { noticeCategoryValidator } from "./catalog";

/**
 * major: big features and account changes only, a few times a year. monthly: those, and a recap on the first Monday.
 * weekly: those, and a digest on Fridays.
 */
export const PRODUCT_FREQUENCIES = ["major", "monthly", "weekly"] as const;
export type ProductFrequency = (typeof PRODUCT_FREQUENCIES)[number];
export const productFrequencyValidator = v.union(v.literal("major"), v.literal("monthly"), v.literal("weekly"));

export const notifyTables = {
  /**
   * One person's choices, per company. A category with no entry follows its default. A locked category
   * (security, and account for the Owner) is sent whatever is stored.
   */
  notificationPreferences: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    email: v.array(v.object({ category: noticeCategoryValidator, on: v.boolean(), at: v.number(), via: v.union(v.literal("settings"), v.literal("unsubscribe_link"), v.literal("one_click"), v.literal("complaint")) })),
    /**
     * Texts to the person's own confirmed phone (convex/myPhone.ts), per category: off unless they turn one
     * on. Selestial's own texts, never charged to the company.
     */
    sms: v.optional(v.array(v.object({ category: noticeCategoryValidator, on: v.boolean(), at: v.number() }))),
    /** When texts wait until morning for this person (company clock). Absent: 9 PM to 7 AM. Critical ones go anyway. */
    smsQuiet: v.optional(v.object({ start: v.string(), end: v.string() })),
    /**
     * How often product news comes, once the "product" category is on (lib/releases/rules.ts wants). Absent: only major
     * announcements, which is all the category promised before there was a choice. `developers` adds API changes.
     */
    productNews: v.optional(v.object({ frequency: productFrequencyValidator, developers: v.boolean(), at: v.number() })),
    /**
     * The release notes this person has been shown in Help & Support, by id, or that were there before they first looked
     * (convex/releaseFeed.ts). Absent: they haven't looked yet, and nothing counts as new for them.
     */
    releaseNotesSeen: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  }).index("by_company_member", ["companyId", "memberId"]),

  /**
   * Addresses Selestial's own notices must not go to: the mail provider said they bounce, the person
   * marked a notice as spam, or the provider itself suppressed them. Kept per address, across companies,
   * because it's the same inbox whichever company the notice is about. A person can clear it by
   * confirming the address works (a later delivery does not clear it by itself).
   */
  noticeSuppressions: defineTable({
    address: v.string(),
    reason: v.union(v.literal("bounce"), v.literal("complaint"), v.literal("provider")),
    at: v.number(),
    /** The notice that led to it. */
    messageId: v.optional(v.id("messages")),
    clearedAt: v.optional(v.number()),
  }).index("by_address", ["address"]),
};
