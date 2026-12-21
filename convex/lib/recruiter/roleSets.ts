/**
 * A company's role list (hiringRoleSets): what each role's application link and agreement draft look like
 * now, and the one notice to the Owner once every role in the list is ready (convex/recruiterRoles.ts).
 *
 * The notice is written when it goes (convex/lib/notify/compose.ts, "recruiter_ready" with a role list as its
 * record), from the records as they are then. It is planned once for each set of roles: saving the list again
 * with the same roles plans nothing, and a retry after a failed email plans a new email only, never new roles.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { isClosing } from "../builders";
import { bookingSettingsOf } from "../booking/settings";
import { linksConfigured, siteOrigin } from "../dispatch/links";
import { noticeInApp } from "../activation/notices";
import { notifyMembers } from "../notify/route";
import { availabilityWords, PAY_BASIS_WORDS, type RoleShift } from "./roleDefinition";

export async function roleSetOf(ctx: QueryCtx, companyId: Id<"companies">): Promise<Doc<"hiringRoleSets"> | null> {
  return ctx.db
    .query("hiringRoleSets")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/**
 * The role's public application address, only when a person who opens it can really apply: the company can take
 * applications, its address is set, the role is open to anyone with its own address, application links work, and a
 * form the role names is published. Otherwise why not, in words. The address the public page reads (convex/applyPublic.ts).
 */
export async function applicationLink(ctx: QueryCtx, company: Doc<"companies">, need: Doc<"hiringNeeds">): Promise<{ url: string | null; why: string | null }> {
  if (company.suspendedAt || isClosing(company)) return { url: null, why: "Your account can't take applications right now." };
  const settings = await bookingSettingsOf(ctx, company);
  if (!settings.handle) return { url: null, why: "Your application address isn't set yet. Choose it in Recruiter setup, or in Booking rules." };
  if (need.status !== "open") return { url: null, why: need.status === "draft" ? "A draft: publish it to open the application." : need.status === "paused" ? "Paused: nobody can apply until you reopen it." : "Closed." };
  if (!need.publicApply || !need.slug) return { url: null, why: "Only people you send a link to can apply. Turn on public applications to share one address." };
  if (!linksConfigured()) return { url: null, why: "Application links aren't available right now." };
  if (need.formId) {
    const form = await ctx.db.get(need.formId);
    if (!form || form.companyId !== company._id || form.publishedVersion === undefined || form.archivedAt !== undefined) return { url: null, why: "The role's application form isn't published." };
  }
  return { url: `${siteOrigin()}/apply/${settings.handle}/${need.slug}`, why: null };
}

export type RoleFacts = {
  key: string;
  needId: Id<"hiringNeeds">;
  title: string;
  status: Doc<"hiringNeeds">["status"];
  engagement: Doc<"hiringNeeds">["engagement"];
  openings: number;
  schedule: string | null;
  payBasis: string | null;
  link: { url: string | null; why: string | null };
  agreement: { id: Id<"agreements">; docType: string; title: string; workflow: string } | null;
};

/** Each role in the list as the records say now. A role deleted or of another company is left out. */
export async function roleFacts(ctx: QueryCtx, company: Doc<"companies">, set: Doc<"hiringRoleSets">): Promise<RoleFacts[]> {
  const out: RoleFacts[] = [];
  for (const entry of set.roles) {
    const need = await ctx.db.get(entry.needId);
    if (!need || need.companyId !== company._id) continue;
    const agreement = entry.agreementId ? await ctx.db.get(entry.agreementId) : null;
    const live = agreement && agreement.companyId === company._id && !agreement.archivedAt ? agreement : null;
    out.push({
      key: entry.key,
      needId: need._id,
      title: need.title,
      status: need.status,
      engagement: need.engagement,
      openings: need.openings,
      schedule: need.schedule ? availabilityWords({ days: need.schedule.days, shift: need.schedule.shift as RoleShift }) : null,
      payBasis: need.payBasis ? PAY_BASIS_WORDS[need.payBasis] : null,
      link: await applicationLink(ctx, company, need),
      agreement: live ? { id: live._id, docType: live.docType, title: live.title, workflow: live.workflow } : null,
    });
  }
  return out;
}

/** The notice's key for the roles as they are: the same roles, the same key, whatever else changed. */
export const noticeKeyFor = (set: Pick<Doc<"hiringRoleSets">, "roles">) => `roles:${set.roles.map((r) => String(r.needId)).sort().join(",")}`;

/** Ready to tell the Owner: every role's application can be opened and every role has its agreement draft. */
export const allReady = (facts: RoleFacts[], set: Pick<Doc<"hiringRoleSets">, "roles">) => facts.length === set.roles.length && facts.length > 0 && facts.every((f) => f.link.url !== null && f.agreement !== null);

/**
 * Plans the one notice once every role is ready, and only once for these roles. Called after the list is saved
 * and whenever one of its roles is opened, so whichever comes last sends it.
 */
export async function noticeIfReady(ctx: MutationCtx, companyId: Id<"companies">): Promise<"planned" | "already" | "not_ready"> {
  const set = await roleSetOf(ctx, companyId);
  const company = await ctx.db.get(companyId);
  if (!set || !company) return "not_ready";
  const key = noticeKeyFor(set);
  if (set.notice?.key === key) return "already";
  const facts = await roleFacts(ctx, company, set);
  if (!allReady(facts, set)) return "not_ready";
  const planned = await notifyMembers(ctx, { companyId, event: "recruiter_ready", ref: set._id, key, also: [set.createdBy] });
  await ctx.db.patch(set._id, { notice: { key, attempt: 0, messageIds: planned.planned.map((p) => p.messageId), at: Date.now() } });
  await noticeInApp(ctx, {
    companyId,
    kind: "batch_finished",
    agent: "recruiter",
    headline: facts.length === 1 ? "Your role's application is live" : `Your ${facts.length} roles' applications are live`,
    summary: facts.map((f) => `${f.title}: application live, ${f.engagement === "employee" ? "offer letter" : "contractor agreement"} draft ready for review.`).join(" "),
    target: { table: "companies", id: companyId, label: "Recruiter roles", href: "/app/agents/recruiter/hiring-setup#roles" },
    key: `recruiter_roles_ready:${key}`,
  });
  return "planned";
}

/** Where the notice's emails are now: going, gone, or stopped, and whether a person may send it again. */
export async function noticeState(ctx: QueryCtx, set: Doc<"hiringRoleSets">): Promise<{ state: "not_sent_yet" | "going" | "sent" | "failed" | "unknown"; problem: string | null; canRetry: boolean; attempt: number }> {
  if (!set.notice || set.notice.key !== noticeKeyFor(set)) return { state: "not_sent_yet", problem: null, canRetry: false, attempt: set.notice?.attempt ?? 0 };
  const messages = (await Promise.all(set.notice.messageIds.map((id) => ctx.db.get(id)))).filter((m): m is Doc<"messages"> => m !== null);
  const attempt = set.notice.attempt;
  if (!messages.length) return { state: "failed", problem: "No email could be planned: check that an Owner has an email address and email notices turned on.", canRetry: true, attempt };
  if (messages.some((m) => m.status === "sent" || m.status === "delivered")) return { state: "sent", problem: null, canRetry: false, attempt };
  if (messages.some((m) => m.status === "queued" || m.status === "held" || m.status === "sending")) return { state: "going", problem: null, canRetry: false, attempt };
  // A send that was started and never settled may have gone: a second copy is not sent until someone checks.
  if (messages.some((m) => m.status === "unconfirmed")) return { state: "unknown", problem: "It isn't known whether the email went. It is checked with the email provider before anything is sent again.", canRetry: false, attempt };
  return { state: "failed", problem: messages.find((m) => m.problem)?.problem ?? "The email didn't go.", canRetry: true, attempt };
}
