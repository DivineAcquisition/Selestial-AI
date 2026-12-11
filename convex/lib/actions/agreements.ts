/**
 * The hiring agreement, as a shared action (lib/actions/contract.ts): the draft a new hire will sign, started in
 * Agreements from the company's own details. It is the same record Agreements shows and the same function
 * (lib/agreements/store.ts createAgreement) its controls and Company Chat's start_agreement use.
 *
 * It starts a draft and nothing else. Pay, worker classification and legal terms are never filled in by Selestial,
 * nothing is sent for signature, and which agreement fits (contractor or employee) is the Owner's answer, never a
 * guess: Contractor and employee documents are the Owner's to draft (their catalog access is restricted).
 *
 * Recruiter's chat offers it as a tool. In Company Chat, start_agreement stays the standalone tool, and this action
 * is used inside configuration plans (lib/plans), so a hiring setup reviews its agreement with the rest.
 */
import type { Id } from "../../_generated/dataModel";
import { mayDraft } from "../agreements/access";
import { DOC_TYPE_BY_KEY } from "../agreements/catalog";
import { createAgreement, type Ctx as AgreementCtx } from "../agreements/store";
import { defineAction, errorWords, type ActionCtx, type AppAction } from "./contract";

/** Agreements a hiring setup may start. Contractor and employee terms are the Owner's; the acknowledgments are not. */
export const HIRING_DOC_TYPES = ["contractor_agreement", "employee_offer", "employment_agreement", "confidentiality_privacy", "handbook_ack", "equipment_issuance", "keys_access_ack", "safety_training_ack"] as const;

const link = (agreementId: Id<"agreements">) => ({
  href: `/app/agreements/${agreementId}`,
  label: "Open in Agreements",
});

async function conversationOf(ctx: ActionCtx): Promise<Id<"conversations"> | undefined> {
  if (ctx.origin.kind === "company_chat") return ctx.origin.conversationId;
  if (ctx.origin.kind === "plan") {
    const plan = await ctx.db.get(ctx.origin.planId);
    if (plan?.origin.kind === "company_chat") return plan.origin.conversationId;
  }
  return undefined;
}

export const DRAFT_HIRING_AGREEMENT = defineAction({
  id: "agreements.draft_hiring",
  tool: "draft_hiring_agreement",
  domain: "agreements",
  label: "Starting the hiring agreement",
  description:
    "Start a draft of the agreement new hires for this role will sign, in Agreements, prefilled from the company's details. Choose the type only from what the Owner said: contractor_agreement when they said contractors, employee_offer or employment_agreement when they said employees; never decide it yourself. Acknowledgments (confidentiality_privacy, handbook_ack, equipment_issuance, keys_access_ack, safety_training_ack) can be added alongside. Pay, classification and legal terms are left for the Owner; nothing is sent for signature.",
  input: {
    type: "object",
    properties: {
      docType: {
        type: "string",
        enum: HIRING_DOC_TYPES,
        description: "The agreement type.",
      },
      title: {
        type: "string",
        optional: true,
        max: 160,
        description: "A title, for example 'Residential Cleaner – Contractor Agreement'.",
      },
    },
  },
  minimumRole: "manager",
  minimumRoleFor: (input) => (DOC_TYPE_BY_KEY.get(String(input.docType))?.access === "restricted" ? "owner" : "manager"),
  entitlement: null,
  agents: ["recruiter"],
  companyChat: true,
  connections: [],
  risk: "draft",
  approval: "none",
  catalogAction: "recruiter.prepare_setup",
  idempotency: "request_and_input",
  reversal: "Archive the draft in Agreements. Nothing was sent, so nobody else has it.",
  async describe(_ctx, args) {
    const type = DOC_TYPE_BY_KEY.get(String(args.docType));
    return {
      summary: `Start a draft of the ${type?.label ?? "agreement"}`,
      lines: ["A draft in Agreements, prefilled from your company details", "Pay, classification and legal terms are left for you to fill in and review", "Nothing is sent for signature", ...(type?.note ? [type.note] : [])],
      effects: {
        becomesPublic: false,
        sendsMessages: false,
        spendsMoney: false,
        affects: ["A new draft in Agreements"],
        irreversible: [],
      },
    };
  },
  async execute(ctx, args) {
    const type = DOC_TYPE_BY_KEY.get(String(args.docType));
    if (!type)
      return {
        ok: false,
        why: "That isn't an agreement type Selestial offers.",
      };
    if (!mayDraft(ctx.role, type.access))
      return {
        ok: false,
        why: type.access === "restricted" ? "Only the Owner can draft this kind of document." : "This person's role can't draft this kind of document.",
      };
    const conversationId = await conversationOf(ctx);
    if (conversationId) {
      const open = await ctx.db
        .query("agreements")
        .withIndex("by_company_conversation", (q) => q.eq("companyId", ctx.company._id).eq("conversationId", conversationId))
        .take(20);
      const same = open.find((row) => row.docType === type.key && !row.archivedAt && (row.workflow === "draft" || row.workflow === "needs_review"));
      if (same)
        return {
          ok: true,
          summary: `Continuing the draft "${same.title}"`,
          data: { agreementId: same._id, title: same.title, reused: true },
          link: link(same._id),
        };
    }
    try {
      const id = await createAgreement(ctx as unknown as AgreementCtx, {
        docType: type.key,
        title: args.title as string | undefined,
        origin: "chat",
        conversationId,
        author: { kind: "member", memberId: ctx.member._id },
      });
      const agreement = (await ctx.db.get(id))!;
      return {
        ok: true,
        summary: `Started "${agreement.title}" as a draft`,
        data: {
          agreementId: id,
          title: agreement.title,
          reused: false,
          note: "A draft only. Nothing was sent for signature.",
        },
        link: link(id),
      };
    } catch (error) {
      return {
        ok: false,
        why: errorWords(error, "The agreement could not be started."),
      };
    }
  },
  async verify(ctx, _input, result) {
    const agreement = await ctx.db.get(result.data.agreementId as Id<"agreements">);
    const ok = Boolean(agreement && agreement.companyId === ctx.company._id && !agreement.archivedAt && (agreement.workflow === "draft" || agreement.workflow === "needs_review"));
    return ok
      ? { ok: true, detail: `"${agreement!.title}" is a draft in Agreements.` }
      : {
          ok: false,
          detail: "The agreement draft isn't where it was reported.",
        };
  },
});

export const AGREEMENT_ACTIONS: readonly AppAction[] = [DRAFT_HIRING_AGREEMENT];
