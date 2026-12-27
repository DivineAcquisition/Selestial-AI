/**
 * Leads from a Meta instant form, imported from the file an Owner or Manager downloads from Meta. Each lead becomes
 * one inquiry through the same step as a lead Meta delivers itself (lib/marketing/leadIntake.ts), once per Meta lead id, so Sales
 * works it like any other inquiry and the campaign counts it once. A lead is credited to the campaign its own Meta campaign
 * id was launched as; the campaign the file was imported from takes only the leads that name none of them. Nothing
 * about permission to text or email is assumed from the file: Meta's form consent isn't recorded here.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireWorkspace } from "./lib/marketing/access";
import { fileMetaLead } from "./lib/marketing/leadIntake";
import { LEAD_LIMITS, parseMetaLeads } from "./lib/marketing/leads";
import { campaignsLaunchedAs } from "./lib/marketing/records";
import { SERVICE_KINDS } from "./lib/sales/agentSchema";
import { literals } from "./lib/statuses";

const { managerMutation } = entitledBuilders({ agent: "marketing" });

export const importLeads = managerMutation({
  fullPlan: true,
  args: { campaignId: v.optional(v.id("marketingCampaigns")), fileName: v.string(), text: v.string(), kind: literals(SERVICE_KINDS) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const chosen = args.campaignId ? await owned(ctx, args.campaignId) : null;
    if (args.text.length > LEAD_LIMITS.bytes) throw userError(`The file is larger than ${LEAD_LIMITS.bytes / 1024} KB. Download fewer leads at a time.`);
    const parsed = parseMetaLeads(args.text);
    if (!parsed.leads.length && parsed.problems.length) throw userError(parsed.problems[0]);
    // A lead's own Meta campaign id finds the campaign it was launched as, whichever campaign's page the file was
    // imported from. The chosen campaign is credited only with leads that have no id, or an id that matches none of
    // the company's launched campaigns. One indexed read per distinct id in the file.
    const byExternal = new Map<string, Doc<"marketingCampaigns"> | null>();
    const launchedAs = async (externalId: string | undefined): Promise<Doc<"marketingCampaigns"> | null> => {
      if (!externalId) return null;
      if (!byExternal.has(externalId)) {
        const found = await campaignsLaunchedAs(ctx, ctx.companyId, externalId);
        byExternal.set(externalId, found.find((c) => c._id === chosen?._id) ?? found[0] ?? null);
      }
      return byExternal.get(externalId) ?? null;
    };
    const now = Date.now();
    let added = 0;
    let duplicates = 0;
    let matched = 0;
    for (const lead of parsed.leads) {
      const campaign = (await launchedAs(lead.campaignId)) ?? chosen;
      if (campaign) matched += 1;
      const out = await fileMetaLead(ctx, ctx.company, {
        leadId: lead.id,
        how: "import",
        name: lead.name,
        ...(lead.email ? { email: lead.email } : {}),
        ...(lead.phone ? { phone: lead.phone } : {}),
        ...(lead.postalCode ? { postalCode: lead.postalCode } : {}),
        ...(lead.city ? { city: lead.city } : {}),
        answers: lead.answers,
        kind: args.kind,
        ...(lead.formName ? { formName: lead.formName } : {}),
        campaign,
        ...(lead.campaignName ? { campaignName: lead.campaignName } : {}),
        receivedAt: lead.createdAt !== null && lead.createdAt <= now ? lead.createdAt : now,
        actor: byMember(ctx),
      });
      if (out.created) added += 1;
      else duplicates += 1;
    }
    const fileName = args.fileName.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 120) || "leads.csv";
    const rejected = parsed.problems.filter((p) => p.startsWith("Row ")).length;
    await ctx.db.insert("marketingImports", { companyId: ctx.companyId, kind: "meta_leads", fileName, ...(chosen ? { campaignId: chosen._id } : {}), rows: parsed.read + rejected, accepted: added, duplicates, rejected, problems: parsed.problems.slice(0, 20), createdBy: ctx.member._id, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.leads_imported", actor: byMember(ctx), subject: chosen ? { table: "marketingCampaigns", id: chosen._id } : { table: "companies", id: ctx.companyId }, data: { added, duplicates, rejected } });
    return { added, duplicates, rejected, matched, problems: parsed.problems.slice(0, 20) };
  },
});
