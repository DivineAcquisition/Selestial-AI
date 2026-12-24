/**
 * Every outcome an Owner can choose, mapped to everything it needs to be real: the agent, the questions that shape it,
 * the first tasks, the records those leave, the permissions that govern anything it could send, what can block it, and
 * where each result opens. convex/setupRegistry.test.ts fails when a selectable outcome lacks any of it, so a new card
 * can't reach the screen before its first work does.
 */
import type { TemplateId } from "../activation/plan";
import type { OutputKind } from "../configure/schema";
import { OUTCOMES, type OutcomeId } from "./outcomes";
import { QUESTIONS } from "./path";
import type { Priority } from "./schema";

export type RegistryEntry = {
  /** Its own agent's templates: the first one that can run is the first task. */
  templates: readonly TemplateId[];
  /** What business configuration prepares for it (convex/configure.ts), if anything. */
  configure: readonly OutputKind[];
  /** The output kinds it can leave (lib/activation/outputs.ts), the one to open first leading. At least one is a draft or a decision. */
  outputs: readonly string[];
  /** The permission that governs what this agent could do next. Setup itself uses none of them. */
  permissions: readonly string[];
  /** What can hold it up, in the kinds a blocker carries. */
  blockers: readonly ("information" | "connection" | "plan" | "paused")[];
  /** Where its results open. Each must be reachable while the Owner is still in setup (lib/setup/routes.ts). */
  destinations: readonly string[];
};

export const REGISTRY: Record<OutcomeId, RegistryEntry> = {
  sales: {
    templates: ["sales.service_draft", "sales.inquiry_follow_through", "sales.booking_page", "sales.faq_answers"],
    configure: ["services", "booking"],
    outputs: ["booking_page", "follow_up_drafts", "service_draft", "proposed_answers", "follow_ups_sent"],
    permissions: ["sales.reply_and_quote"],
    blockers: ["information", "plan", "paused"],
    destinations: ["/app/services", "/app/agents/sales/booking-forms", "/app/agents/sales/playbook", "/app/agents/sales/pipeline", "/app/agents/sales/new"],
  },
  recruiter: {
    templates: ["recruiter.role_draft", "recruiter.role_documents", "recruiter.applicant_review"],
    configure: [],
    outputs: ["hiring_role", "role_document", "applicants"],
    permissions: ["recruiter.send_invitation"],
    blockers: ["information", "connection", "plan", "paused"],
    destinations: ["/app/agents/recruiter/hiring-setup", "/app/agents/recruiter/applicants", "/app/agreements"],
  },
  dispatch: {
    templates: ["dispatch.coverage_review", "dispatch.readiness"],
    configure: [],
    outputs: ["coverage_plan", "checklist_item"],
    permissions: ["dispatch.request_acceptance"],
    blockers: ["information", "plan", "paused"],
    destinations: ["/app/schedule", "/app/cleaners", "/app/cleaners/import", "/app/texting", "/app/agents/dispatch"],
  },
  retention: {
    templates: ["retention.follow_up_plan", "retention.review", "retention.care_setup"],
    configure: [],
    outputs: ["follow_up_plan", "retention_cases", "checklist_item", "feedback_request"],
    permissions: ["retention.request_feedback"],
    blockers: ["information", "plan", "paused"],
    destinations: ["/app/agents/retention/playbook", "/app/agents/retention/needs-attention", "/app/agents/retention", "/app/clients"],
  },
  marketing: {
    templates: ["marketing.campaign_draft"],
    configure: [],
    outputs: ["campaign_draft"],
    permissions: ["marketing.draft_campaign"],
    blockers: ["plan", "paused"],
    destinations: ["/app/agents/marketing/campaigns"],
  },
  prospector: {
    templates: ["prospector.strategy_draft"],
    configure: [],
    outputs: ["strategy_draft"],
    permissions: ["prospector.send_outreach"],
    blockers: ["plan", "paused"],
    destinations: ["/app/agents/prospector/strategy"],
  },
  care: {
    templates: ["care.playbook_check"],
    configure: [],
    outputs: ["care_playbook", "checklist_item"],
    permissions: ["care.answer_question"],
    blockers: ["plan", "paused"],
    destinations: ["/app/agents/customer-care/care-setup", "/app/agents/customer-care"],
  },
  quality: {
    templates: ["quality.standard_draft"],
    configure: [],
    outputs: ["quality_standard"],
    permissions: ["quality.review_completion"],
    blockers: ["plan", "paused"],
    destinations: ["/app/agents/quality/standards"],
  },
};

/** The setup questions that shape an outcome, its older saved ids included. */
export function questionsOf(id: OutcomeId): string[] {
  const ids: Priority[] = id === "sales" ? ["sales", "pricing", "booking"] : [id];
  return QUESTIONS.filter((question) => question.for.some((value) => ids.includes(value))).map((question) => question.id);
}

/**
 * Where a checklist item is actually fixed, by the item's key: the import, the setting or the exact playbook section,
 * instead of the queue it is listed in. An item without one opens in its agent's queue.
 */
export const DECISION_FIX: Record<string, { label: string; href: string }> = {
  "activation.ready:cleaners": { label: "Import your cleaners", href: "/app/cleaners/import" },
  "activation.ready:availability": { label: "Add availability", href: "/app/cleaners" },
  "activation.ready:texting": { label: "Set up business texting", href: "/app/texting" },
  "activation.care:guarantee": { label: "Write your guarantee", href: "/app/agents/retention/playbook" },
  "activation.care:review_link": { label: "Add your review link", href: "/app/agents/retention/playbook" },
  "activation.care:change_policy": { label: "Set your notice", href: "/app/agents/customer-care/care-setup" },
  "activation.care:escalation_contact": { label: "Choose who Care brings in", href: "/app/agents/customer-care/care-setup" },
};

export const agentHref = (id: OutcomeId) => OUTCOMES[id].href;
