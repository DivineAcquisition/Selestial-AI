/**
 * What a piece of data may be used for (docs/learning/00-architecture.md, "Boundaries of data use"). Every learning
 * path asks `eligibility` before it reads a record into a case, an evaluation, a dataset or a prompt, and keeps the
 * answer's `destination`. Five uses are kept apart, because the same record can be fine for one and forbidden for
 * another:
 *
 *   answer_question       one company's question          approved material and that company's authorized live records
 *   review_decision       a private decision review       scoped evidence, and owner-reviewed examples with evaluation rights
 *   platform_performance  Selestial's own reliability     minimized telemetry, as restricted aggregates
 *   publish_guidance      the shared industry library     original or licensed material with documented rights, reviewed
 *   fit_model             training or evaluating a model  disabled for company records; synthetic or independently cleared only
 *
 * The privacy notice in force says no company's records are used to train any model. Fitting a model on one
 * company's own records is training too. Until product commitments, the participating company's authority and the
 * provider's processing terms are reconciled, and the notice changed through its own approval, `fit_model` refuses
 * every company record. A setting or a checkbox cannot change that: there is no input here that turns it on.
 *
 * Pure. The company and role come from the authenticated server context of the caller; nothing here trusts an id a
 * browser sent.
 */
import { currentVersion } from "../trust/documents";

export const PURPOSES = ["answer_question", "review_decision", "platform_performance", "publish_guidance", "fit_model"] as const;
export type Purpose = (typeof PURPOSES)[number];

export const DESTINATIONS: Record<Purpose, string> = {
  answer_question: "The current request only, and the audit records that already exist for it.",
  review_decision: "The company's private review and replay.",
  platform_performance: "Restricted aggregate metrics for Selestial staff.",
  publish_guidance: "The versioned shared industry library.",
  fit_model: "Disabled for company records until separately authorized. Synthetic or independently cleared material only, offline.",
};

export const ORIGINS = ["synthetic", "company_record", "company_reviewed_example", "platform_telemetry", "original_guidance", "licensed_guidance", "independently_cleared"] as const;
export type Origin = (typeof ORIGINS)[number];

/** Kinds of content that never go into a shared dataset, a log or a prompt outside the request they belong to. */
export const SENSITIVE = ["transcript", "contact_details", "applicant_record", "access_instructions", "job_photo"] as const;
export type Sensitive = (typeof SENSITIVE)[number];

export type DataSource = {
  origin: Origin;
  /** The company that owns it. Absent only for synthetic, guidance and independently cleared material. */
  companyId?: string;
  /** Approved Company Knowledge, a live Playbook setting or another record the company authorized for this work. */
  authorized?: boolean;
  /** A person at the owning company reviewed the example and its expected answer. */
  ownerReviewed?: boolean;
  rights?: {
    /** The owning company allowed its reviewed examples to be used to evaluate decisions for it. */
    evaluation?: boolean;
    /** Original or licensed guidance: who documented the right to publish it, and under what. */
    publication?: { licence: string; documentedBy: string; reviewedBy?: string };
    /** Cleared for exactly one training purpose and one recipient, by whom and when. */
    training?: { purpose: string; recipient: string; clearedBy: string; on: string };
  };
  /** Telemetry with no names, words, contact details or record ids. */
  minimized?: boolean;
  /** What sensitive content it carries, if any. */
  carries?: Sensitive[];
  withdrawn?: boolean;
};

export type UseRequest = {
  purpose: Purpose;
  /** The company the work is for, from the server's authenticated context. Absent for staff-wide and library work. */
  forCompanyId?: string;
  /** For fit_model: the exact purpose and recipient the material must be cleared for. */
  training?: { purpose: string; recipient: string };
};

export type Eligibility = { ok: true; destination: string } | { ok: false; code: string; why: string };

/** The privacy notice in force and its words on training, for the screens and the refusal. */
export function privacyPosition(): { versionId: string; effectiveOn: string; training: string } {
  const version = currentVersion("privacy");
  return {
    versionId: version.id,
    effectiveOn: version.effectiveOn,
    training: "No AI model provider is connected to Selestial today, and no company's records are used to train any model.",
  };
}

/**
 * Whether the conditions that would let a company's records be used for fitting are met. They are not, and the
 * answer is a constant on purpose: changing it is a reviewed code change made after the notice, the participating
 * company's authority and the provider's processing terms are reconciled.
 */
export const COMPANY_RECORD_FITTING = { allowed: false as const, why: "Product commitments, participating-company authority and provider processing have not been reconciled with the privacy notice in force." };

const refuse = (code: string, why: string): Eligibility => ({ ok: false, code, why });
const allow = (purpose: Purpose): Eligibility => ({ ok: true, destination: DESTINATIONS[purpose] });

export function eligibility(source: DataSource, request: UseRequest): Eligibility {
  if (source.withdrawn) return refuse("withdrawn", "Its owner withdrew it. Nothing new is processed from it.");
  const sameCompany = source.companyId !== undefined && request.forCompanyId !== undefined && source.companyId === request.forCompanyId;
  const sensitive = (source.carries ?? []).length > 0;
  switch (request.purpose) {
    case "answer_question": {
      if (source.origin === "synthetic") return allow(request.purpose);
      if (!sameCompany) return refuse("other_company", "Only the asking company's own material answers its question.");
      if (!source.authorized) return refuse("not_authorized", "Only approved material and authorized live records answer a question.");
      return allow(request.purpose);
    }
    case "review_decision": {
      if (source.origin === "synthetic") return allow(request.purpose);
      if (!sameCompany) return refuse("other_company", "A decision is reviewed only with its own company's evidence.");
      if (sensitive) return refuse("sensitive", "Transcripts, contact details, applicant records, access instructions and job photos are not copied into a review case. Keep a reference instead.");
      if (source.origin === "company_record") return source.authorized ? allow(request.purpose) : refuse("not_authorized", "Only records the company authorized for this work are evidence.");
      if (source.origin === "company_reviewed_example") {
        if (!source.ownerReviewed) return refuse("not_reviewed", "An example is used only after a person at the company reviewed it.");
        if (!source.rights?.evaluation) return refuse("no_evaluation_rights", "The company has not allowed its reviewed examples to be used for evaluation.");
        return allow(request.purpose);
      }
      return refuse("wrong_origin", "Reviews use the company's own evidence or synthetic cases.");
    }
    case "platform_performance": {
      if (source.origin !== "platform_telemetry") return refuse("wrong_origin", "Platform review reads telemetry only, never a company's records.");
      if (!source.minimized || sensitive) return refuse("not_minimized", "Platform review reads minimized telemetry: no names, words, contact details or record ids.");
      return allow(request.purpose);
    }
    case "publish_guidance": {
      if (source.companyId !== undefined || source.origin === "company_record" || source.origin === "company_reviewed_example") return refuse("company_material", "A company's records or examples never become shared guidance.");
      if (source.origin !== "original_guidance" && source.origin !== "licensed_guidance") return refuse("wrong_origin", "Only original or licensed guidance is published.");
      const rights = source.rights?.publication;
      if (!rights?.licence || !rights.documentedBy) return refuse("no_rights", "The right to publish it must be documented first.");
      if (!rights.reviewedBy) return refuse("not_reviewed", "A reviewer must approve it before it is published.");
      return allow(request.purpose);
    }
    case "fit_model": {
      if (source.origin === "synthetic") return allow(request.purpose);
      if (source.companyId !== undefined || source.origin === "company_record" || source.origin === "company_reviewed_example" || source.origin === "platform_telemetry") {
        const notice = privacyPosition();
        return refuse("training_restricted", `Fitting a model on a company's records is training, and the privacy notice in force (${notice.versionId}) says no company's records are used to train any model. ${COMPANY_RECORD_FITTING.why}`);
      }
      if (sensitive) return refuse("sensitive", "Sensitive content is never fitted on.");
      const cleared = source.rights?.training;
      if (source.origin !== "independently_cleared" || !cleared) return refuse("not_cleared", "Material is fitted on only when it is cleared for that exact purpose and recipient.");
      if (!request.training || cleared.purpose !== request.training.purpose || cleared.recipient !== request.training.recipient) return refuse("wrong_purpose", "It is cleared for a different purpose or recipient.");
      return allow(request.purpose);
    }
  }
}

// ── Provenance, retention and withdrawal ─────────────────────────────────────────────────────────

/** What every derived row (a case, a history record, a dataset manifest) carries about where it came from. */
export type Provenance = {
  sourceKey: string;
  origin: Origin;
  purpose: Purpose;
  /** How it was obtained, in words: "CSV import of a file with sha256 …", "Synthetic fixture quote-cases v3". */
  obtained: string;
  version: string;
  permissions: string[];
  /** Days it is kept from ingestion, or null while the company keeps it. */
  retentionDays: number | null;
  withdrawnAt: number | null;
};

export type DerivedRef = { kind: "case" | "history_record" | "cache" | "index" | "dataset" | "model_version"; id: string; sourceKeys: string[]; deletable: boolean };

export type WithdrawalPlan = {
  stop: string[];
  invalidate: string[];
  remove: string[];
  review: { id: string; kind: DerivedRef["kind"]; note: string }[];
};

/**
 * What withdrawing (or deleting) a source must do to everything derived from it. New processing stops, caches and
 * indexes built from it are invalidated, copies the policy lets us delete are removed, and datasets and model versions
 * that used it are flagged for review. A fitted model is flagged, never described as cleaned: deleting a record does
 * not remove its influence from a model already fitted on it.
 */
export function withdrawalPlan(sourceKey: string, derived: DerivedRef[]): WithdrawalPlan {
  const plan: WithdrawalPlan = { stop: [sourceKey], invalidate: [], remove: [], review: [] };
  for (const row of derived) {
    if (!row.sourceKeys.includes(sourceKey)) continue;
    if (row.kind === "cache" || row.kind === "index") plan.invalidate.push(row.id);
    else if (row.kind === "dataset") plan.review.push({ id: row.id, kind: row.kind, note: "Built with withdrawn material: rebuild it without the source before it is used again." });
    else if (row.kind === "model_version") plan.review.push({ id: row.id, kind: row.kind, note: "Fitted with withdrawn material. Deleting the source does not remove its influence: retire or refit this version." });
    else if (row.deletable) plan.remove.push(row.id);
    else plan.review.push({ id: row.id, kind: row.kind, note: "Kept by policy (for example an audit record); a person decides what happens to it." });
  }
  return plan;
}

// ── Provider paths against the notice (reported, never changed here) ─────────────────────────────

/** Provider paths in code that send company content to a third party when their key is set. */
export const PROVIDER_PATHS = [
  { env: "ANTHROPIC_API_KEY", provider: "Anthropic", what: "Sales message reading and rewording (SALES_MODEL=claude), agent runtime runs, Recruiter reply drafts, knowledge PDF and image reading, Company Chat." },
  { env: "OPENROUTER_API_KEY", provider: "OpenRouter", what: "Fallback route for agent runtime runs." },
  { env: "ELEVENLABS_API_KEY", provider: "ElevenLabs", what: "Transcribing uploaded recordings into Company Knowledge." },
  { env: "OPENAI_API_KEY", provider: "OpenAI", what: "Embeddings for agent memory retrieval, where configured." },
] as const;

/**
 * Where the deployment's switched-on provider paths disagree with the notice in force. Reported to staff, never
 * resolved here: changing published terms or accepting a new purpose is not something code may do.
 */
export function noticeDiscrepancies(present: (env: string) => boolean): { provider: string; env: string; what: string; notice: string }[] {
  const notice = privacyPosition();
  return PROVIDER_PATHS.filter((path) => present(path.env)).map((path) => ({
    provider: path.provider,
    env: path.env,
    what: path.what,
    notice: `The privacy notice in force (${notice.versionId}) says no AI model provider is connected, and that agents run on rules written in code.`,
  }));
}
