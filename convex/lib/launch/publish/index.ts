/** Which code carries out each kind of piece, and how each kind is taken back. */
import type { Doc } from "../../../_generated/dataModel";
import { changePublicApply, changeStatus } from "../../../hiringNeeds";
import { settingsRow } from "../../booking/settings";
import { byMember, recordEvent } from "../../events";
import { controlWorkflow } from "../../workflows/custom/store";
import { canonical } from "../../services/store";
import type { Undo } from "../schema";
import { publishAgreement } from "./agreements";
import { noticeCare, publishSupport } from "./care";
import { publishCreative } from "./creative";
import { publishPlan, publishRules } from "./dispatch";
import type { Access, Env, Outcome } from "./env";
import { publishForm } from "./forms";
import { publishApplication } from "./hiring";
import { publishResearch } from "./prospector";
import { noticeQuality, publishQuality } from "./quality";
import { publishProgram } from "./retention";
import { publishService, undoService } from "./services";
import { publishStarter } from "./workflows";

export const HANDLERS: Record<string, (env: Env) => Promise<Outcome>> = {
  service: publishService, agreement: publishAgreement, form: publishForm, apply: publishApplication, workflow: publishStarter, native: publishStarter,
  standard: publishQuality, notice_quality: noticeQuality, care_address: publishSupport, notice_care: noticeCare,
  dispatch_rules: publishRules, dispatch_plan: publishPlan, program: publishProgram, creative: publishCreative, prospector: publishResearch,
};

/**
 * Takes one change back, as long as it is still this launch's. Bookings, applications, signed agreements, messages and the
 * record of what happened are never touched, and something a person changed since is left as they have it.
 */
export async function takeBack(ctx: Access, change: Undo): Promise<string | null> {
  const get = async <T extends "bookingExperiences" | "hiringNeeds" | "customWorkflows" | "qualityStandards" | "agreementTemplates" | "launchCreatives" | "staffingPlans">(table: T): Promise<Doc<T> | null> => {
    const id = ctx.db.normalizeId(table, change.id);
    const row = id ? await ctx.db.get(id) : null;
    return row && (row as unknown as { companyId: string }).companyId === ctx.companyId ? (row as Doc<T>) : null;
  };
  const now = Date.now();
  switch (change.table) {
    case "services":
      return change.how === "made" && (await undoService(ctx, change.id)) ? "Archived. Visits already booked keep it." : null;
    case "bookingExperiences": {
      const row = await get("bookingExperiences");
      if (!row || row.status !== "published") return null;
      await ctx.db.patch(row._id, { status: "unpublished", updatedAt: now });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "booking_experience.unpublished", actor: byMember(ctx), subject: { table: "bookingExperiences", id: row._id }, data: { via: "launch" } });
      return "Taken down. Bookings and requests already made are kept.";
    }
    case "hiringNeeds": {
      const row = await get("hiringNeeds");
      if (!row || row.status === "closed") return null;
      if (row.publicApply && !(change.before as { publicApply?: boolean } | undefined)?.publicApply) await changePublicApply(ctx, row, { publicApply: false });
      if (row.status === "open" && (change.before as { status?: string } | undefined)?.status !== "open") await changeStatus(ctx, (await ctx.db.get(row._id))!, "paused");
      return "Closed to new applicants. Applications already in are kept.";
    }
    case "customWorkflows": {
      const row = await get("customWorkflows");
      if (!row || row.state !== "live") return null;
      await controlWorkflow(ctx, row, change.how === "made" ? "stop" : "pause");
      return change.how === "made" ? "Stopped." : "Paused again, as it was.";
    }
    case "qualityStandards": {
      const row = await get("qualityStandards");
      if (!row || row.status !== "published") return null;
      if (row.level === "company") return "Kept: every company has one standard in force. Change it in Quality.";
      await ctx.db.patch(row._id, { status: "retired", endedAt: now, updatedAt: now });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "quality_standard.retired", actor: byMember(ctx), subject: { table: "qualityStandards", id: row._id }, data: { via: "launch" } });
      return "Retired. Visits already reviewed keep the standard they had.";
    }
    case "agreementTemplates": {
      const row = await get("agreementTemplates");
      if (!row || row.status === "archived") return null;
      const settings = await settingsRow(ctx, ctx.companyId);
      if (settings?.agreements.some((rule) => rule.templateId === row._id)) await ctx.db.patch(settings._id, { agreements: settings.agreements.filter((rule) => rule.templateId !== row._id), revision: settings.revision + 1, updatedAt: now });
      await ctx.db.patch(row._id, { status: "archived", defaultFor: [], updatedAt: now });
      return "Archived. Agreements already signed keep their own words.";
    }
    case "companies": {
      const before = change.before as { dispatch: Doc<"companies">["dispatch"] | null; dispatchPolicy: Doc<"companies">["dispatchPolicy"] | null; after: { dispatch: unknown; dispatchPolicy: unknown } };
      const company = (await ctx.db.get(ctx.companyId))!;
      if (canonical({ dispatch: company.dispatch, dispatchPolicy: company.dispatchPolicy }) !== canonical(before.after)) return "Kept: you changed these rules since.";
      await ctx.db.patch(ctx.companyId, { dispatch: before.dispatch ?? undefined, dispatchPolicy: before.dispatchPolicy ?? undefined });
      return "Put back as they were.";
    }
    case "launchCreatives": {
      const row = await get("launchCreatives");
      const asset = row?.assetId ? await ctx.db.get(row.assetId) : null;
      if (!asset || asset.archivedAt !== undefined) return null;
      if (asset.selectedFor?.length || asset.adApproval?.state === "approved") return "Kept: you already chose it for a campaign.";
      await ctx.db.patch(asset._id, { archivedAt: now });
      return "Archived in Creative Studio.";
    }
    case "staffingPlans": {
      const row = await get("staffingPlans");
      if (row) await ctx.db.delete(row._id);
      return row ? "Removed." : null;
    }
    case "emailSenders":
      return "Kept: customers may already have this address.";
    case "retentionPrograms":
      return "Kept as a draft. It isn't running.";
    default:
      return null;
  }
}
