/**
 * A Meta lead into Sales, however it arrived: the webhook, a file a person downloaded, a backfill, or the check for missed
 * ones. All of them come through `fileMetaLead`, and all name the lead the same way (`meta-lead:<Meta's id>`), so one
 * submission is one inquiry in a company whatever order they arrive in. Two submissions by the same person are two.
 *
 * It uses Sales' own intake (lib/sales/intake.ts `fileInquiry`) and makes no second pipeline. Permission to text or email
 * is recorded only when the caller has evidence of it; giving a phone number is not permission.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Actor } from "../events";
import type { Opp } from "../sales/agentOpportunity";
import type { Fact, ServiceKind } from "../sales/agentSchema";
import { fileInquiry, type Consent } from "../sales/intake";

export const metaLeadKey = (leadId: string) => `meta-lead:${leadId}`;

export type MetaLeadInput = {
  leadId: string;
  how: "import" | "webhook" | "backfill" | "reconcile";
  name: string;
  email?: string;
  phone?: string;
  postalCode?: string;
  city?: string;
  answers: { question: string; answer: string }[];
  facts?: Fact[];
  timing?: string;
  kind: ServiceKind;
  formName?: string;
  /** The campaign in Selestial it is credited to, matched by Meta's own campaign id. */
  campaign: Doc<"marketingCampaigns"> | null;
  /** What Meta called the campaign, shown when none is matched. Never used to match one. */
  campaignName?: string;
  /** Said plainly in the inquiry: Meta reported an ad, reported none, or didn't say. */
  origin?: "ad" | "organic" | "unknown";
  receivedAt: number;
  consent?: Consent[];
  actor: Actor;
};

const NO_PERMISSION = "no permission to text or email was recorded with it.";

export async function fileMetaLead(ctx: MutationCtx, company: Doc<"companies">, lead: MetaLeadInput): Promise<{ opportunity: Opp; created: boolean }> {
  const imported = lead.how === "import";
  const from = lead.origin === "organic" ? " Meta says it didn't come from an ad." : lead.origin === "unknown" ? " Meta didn't say which ad it came from." : "";
  const permission = lead.consent?.length ? `They agreed on the form to be contacted by ${lead.consent.map((c) => (c.channel === "sms" ? "text" : "email")).join(" and ")}.` : imported ? `Imported from Meta's leads file; ${NO_PERMISSION}` : `Sent by Meta; ${NO_PERMISSION}`;
  const inquiry = [
    `A lead from a Meta instant form${lead.formName ? ` ("${lead.formName}")` : ""}${lead.campaign && !imported ? `, campaign "${lead.campaign.name}"` : lead.campaignName ? `, campaign "${lead.campaignName}"` : ""}. ${permission}${from}`,
    ...lead.answers.map((a) => `${a.question}: ${a.answer}`),
    lead.postalCode ? `ZIP: ${lead.postalCode}` : "",
    lead.city && !lead.answers.some((a) => a.question === "City") ? `City: ${lead.city}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return fileInquiry(ctx, company, {
    contact: { name: lead.name, ...(lead.email ? { email: lead.email } : {}), ...(lead.phone ? { phone: lead.phone } : {}) },
    kind: lead.kind,
    source: { kind: imported ? "import" : "meta_lead", externalId: lead.leadId, medium: "meta_lead_form", ...(lead.campaign ? { campaign: lead.campaign.trackingCode } : lead.campaignName ? { campaign: lead.campaignName } : {}) },
    inquiry,
    receivedAt: lead.receivedAt,
    // The way they can be reached that they allowed; without an answer to that, the way they gave.
    channel: lead.consent?.[0]?.channel ?? (lead.email || !lead.phone ? "email" : "sms"),
    ...(lead.facts?.length ? { facts: lead.facts } : {}),
    ...(lead.timing ? { timing: lead.timing } : {}),
    ...(lead.consent?.length ? { consent: lead.consent } : {}),
    dedupeKey: metaLeadKey(lead.leadId),
    actor: lead.actor,
  });
}
