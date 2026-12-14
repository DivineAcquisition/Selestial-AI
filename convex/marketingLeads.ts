/**
 * Leads from a Meta instant form, imported from the file an Owner or Manager downloads from Meta. Each lead becomes
 * one inquiry through Sales' own intake (lib/sales/intake.ts `fileInquiry`), once per Meta lead id, so Sales works
 * it like any other inquiry and the campaign counts it once. A lead is credited to the campaign its own Meta campaign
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
import { LEAD_LIMITS, parseMetaLeads } from "./lib/marketing/leads";
import { campaignsLaunchedAs } from "./lib/marketing/records";
import { SERVICE_KINDS } from "./lib/sales/agentSchema";
import { fileInquiry } from "./lib/sales/intake";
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
      const inquiry = [
        `A lead from a Meta instant form${lead.formName ? ` ("${lead.formName}")` : ""}${lead.campaignName ? `, campaign "${lead.campaignName}"` : ""}. Imported from Meta's leads file; no permission to text or email was recorded with it.`,
        ...lead.answers.map((a) => `${a.question}: ${a.answer}`),
        lead.postalCode ? `ZIP: ${lead.postalCode}` : "",
        lead.city ? `City: ${lead.city}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const out = await fileInquiry(ctx, ctx.company, {
        contact: { name: lead.name, ...(lead.email ? { email: lead.email } : {}), ...(lead.phone ? { phone: lead.phone } : {}) },
        kind: args.kind,
        source: { kind: "import", externalId: lead.id, medium: "meta_lead_form", ...(campaign ? { campaign: campaign.trackingCode } : lead.campaignName ? { campaign: lead.campaignName } : {}) },
        inquiry,
        receivedAt: lead.createdAt !== null && lead.createdAt <= now ? lead.createdAt : now,
        channel: lead.email ? "email" : "sms",
        dedupeKey: `meta-lead:${lead.id}`,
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
