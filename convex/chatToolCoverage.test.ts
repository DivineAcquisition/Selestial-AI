/**
 * Every Company Chat tool is classified (docs/billing/plan-access-matrix.md, "Coverage"): a tool that works in one agent's
 * lane names that agent (`specialist`), so specialistBlock (lib/chat/tools.ts) hides it from a plan that leaves the agent
 * out and refuses it if called anyway. A tool that writes without naming an agent must be on the reviewed list below,
 * with the reason it belongs to every full plan; a new one fails here until someone classifies it.
 */
import { describe, expect, it } from "vitest";

import { CARE_TOOLS } from "./lib/chat/careTools";
import { MARKETING_TOOLS } from "./lib/chat/marketingTools";
import { PROSPECTOR_TOOLS } from "./lib/chat/prospectorTools";
import { PROSPECTOR_VIEW_TOOLS } from "./lib/chat/prospectorViewTools";
import { QUALITY_TOOLS } from "./lib/chat/qualityTools";
import { RETENTION_TOOLS } from "./lib/chat/retentionTools";
import { ALL_TOOLS, specialistBlock, toolsFor } from "./lib/chat/tools";

/** Writes and drafts with no single agent owner, and why each is ordinary work on every full plan (or its own check). */
const SHARED: Record<string, string> = {
  create_task: "A task for a person.",
  ask_team: "Questions only: each agent's own availability, plan and the person's access are checked for each one, and none can act on it.",
  compose_objective: "An objective draft; nothing runs until the Owner starts it.",
  save_draft: "A document draft.",
  revise_draft: "A document draft.",
  record_draft_status: "A document draft.",
  start_agreement: "Agreements: every full plan.",
  record_agreement_answers: "Agreements.",
  revise_agreement_section: "Agreements.",
  submit_agreement_for_review: "Agreements.",
  approve_agreement: "Agreements.",
  send_agreement_for_signature: "Agreements.",
  create_agreement_amendment: "Agreements.",
  archive_agreement: "Agreements.",
  start_service_draft: "Services and pricing.",
  edit_service_draft: "Services and pricing.",
  attach_research: "Services and pricing.",
  submit_service_for_review: "Services and pricing.",
  propose_property_price: "Services and pricing.",
  start_research: "Services and pricing.",
  publish_service: "Services and pricing.",
  approve_service_change: "Services and pricing.",
  export_agreement_to_google_doc: "An export.",
  export_schedule_to_google_sheet: "An export.",
  propose_company_knowledge: "Company knowledge.",
  approve_company_knowledge: "Company knowledge.",
  check_payment_status: "Reads the payment provider again; payments are on every full plan.",
  prepare_payment_reminders: "Invoices and payment collection.",
  draft_coaching_follow_up: "Cleaner coordination.",
  create_booking_experience: "Booking forms.",
  edit_booking_experience: "Booking forms.",
  publish_booking_experience: "Booking forms.",
  draft_client_message: "A person's own reply in the core inbox (not Care automation).",
  send_customer_message: "A person's own message from the core inbox, through the message ledger's purpose rules (not Retention or Care automation).",
  issue_refund_or_credit: "Payments.",
  send_for_signature: "Quotes and agreements.",
  update_sales_draft: "Estimates (every full plan).",
  apply_walkthrough_findings: "Estimates.",
  draft_customer_message: "A person's own message.",
  set_messaging_rules: "Company settings.",
  set_email_names_and_signature: "Company settings.",
  set_dispatch_rules: "Company settings for Dispatch, on every full plan.",
  build_workflow: "A company's own workflows span agents: each step is checked against its own agent's plan and permission (lib/workflows/custom/store.ts).",
  control_workflow: "A company's own workflows: the Owner's per-person workflow permissions decide.",
  draft_callout_cover: "Workflow drafts; publishing and running answer to the workflow's own agent (lib/workflows/catalog.ts).",
  draft_quote_follow_up: "Workflow drafts.",
  draft_application_reminders: "Workflow drafts.",
  draft_complaint_handling: "Workflow drafts; the action's entitlement is Customer Care (lib/actions/workflows.ts).",
  draft_return_offers: "Workflow drafts; the action's entitlement is Retention.",
  publish_callout_cover: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  pause_callout_cover: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  hold_callout_cover: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  stop_callout_cover: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  resume_callout_cover: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  delete_callout_cover: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  publish_quote_follow_up: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  pause_quote_follow_up: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  hold_quote_follow_up: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  stop_quote_follow_up: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  resume_quote_follow_up: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  delete_quote_follow_up: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  publish_application_reminders: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  pause_application_reminders: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  hold_application_reminders: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  stop_application_reminders: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  resume_application_reminders: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  delete_application_reminders: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  publish_complaint_handling: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  pause_complaint_handling: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  hold_complaint_handling: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  stop_complaint_handling: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  resume_complaint_handling: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  delete_complaint_handling: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  publish_return_offers: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  pause_return_offers: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  hold_return_offers: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  stop_return_offers: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  resume_return_offers: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  delete_return_offers: "Workflow controls: entitled to the workflow's own agent, checked again by that workflow's own function.",
  stop_test_callout_cover: "Workflow controls: stops the workflow's running one-setting test; entitled to the workflow's own agent (lib/actions/workflows.ts).",
  stop_test_quote_follow_up: "Workflow controls: stops the workflow's running one-setting test; entitled to the workflow's own agent (lib/actions/workflows.ts).",
  stop_test_application_reminders: "Workflow controls: stops the workflow's running one-setting test; entitled to the workflow's own agent (lib/actions/workflows.ts).",
  stop_test_complaint_handling: "Workflow controls: stops the workflow's running one-setting test; entitled to the workflow's own agent (lib/actions/workflows.ts).",
  stop_test_return_offers: "Workflow controls: stops the workflow's running one-setting test; entitled to the workflow's own agent (lib/actions/workflows.ts).",
  prepare_configuration_plan: "A configuration plan; each change it applies is checked by its own function.",
  share_gmail_with_agents: "The Owner's own inbox setting, as in Settings › Connected apps (convex/inboxes.ts); each agent's sending is checked by its own permission and plan.",
  hand_to_agent: "Opens a chat with the named agent, refused unless the plan includes it (agents/chat/start.ts availability).",
  plan_objective: "Objectives: each objective's steps are limited to the agents on the plan (lib/objectives/plan.ts authorityFor).",
  start_objective: "Objectives: as above, and the plan's concurrent-objective limit (lib/subscriptions/limits.ts).",
  change_objective: "Objectives: as above.",
  add_client: "Client records: every full plan.",
  update_client: "Client records.",
  save_property: "Client records.",
  add_cleaner: "Cleaner records.",
  set_cleaner_availability: "Cleaner records.",
  update_task: "A person's own task.",
  book_visit: "The schedule: a person's own booking.",
  move_visit: "The schedule.",
  cancel_visit: "The schedule.",
  change_visit_crew: "The schedule: a person's own offer or change, as on the Dispatch Board.",
  change_recurring_plan: "A client's recurring service, as its page changes it (every full plan); what follows is routed by the Owner's permissions.",
  create_invoice: "Invoices.",
  send_invoice: "Invoices.",
  send_payment_reminders: "Invoices and payment collection.",
  record_payment: "Payments.",
  log_expense: "Expenses.",
  set_agent_permission: "The Owner's agent settings; the action's own plan is still checked when it runs.",
  pause_agent: "The Owner's agent settings.",
  resume_agent: "The Owner's agent settings; the plan is still checked when the agent works.",
  set_service_area: "Company settings.",
  set_business_hours: "Company settings.",
  turn_on_business_email: "Company settings.",
  record_message_permission: "What a person told the company about being messaged: every full plan (convex/consent.ts).",
  set_agreement_signers: "Agreements.",
  remind_signers: "Agreements.",
  request_integration: "The Owner's interest in a service Selestial doesn't connect to yet: every plan.",
};

describe("Company Chat tools are classified", () => {
  const lanes = { "customer-care": CARE_TOOLS, retention: RETENTION_TOOLS, marketing: MARKETING_TOOLS, quality: QUALITY_TOOLS, prospector: [...PROSPECTOR_TOOLS, ...PROSPECTOR_VIEW_TOOLS] };

  it("names the agent on every tool in an agent's own lane", () => {
    for (const [agent, tools] of Object.entries(lanes)) {
      for (const tool of tools) expect(tool.specialist, tool.name).toBe(agent);
    }
  });

  it("lists every write with no agent, with its reason", () => {
    const unowned = ALL_TOOLS.filter((tool) => !tool.specialist && tool.kind !== "read" && tool.kind !== "unavailable").map((tool) => tool.name);
    const unclassified = unowned.filter((name) => !(name in SHARED));
    expect(unclassified, "classify these in SHARED, or give them a specialist").toEqual([]);
    // A name left on the list after its tool was removed or given an owner is stale.
    expect(Object.keys(SHARED).filter((name) => !unowned.includes(name))).toEqual([]);
  });

  it("offers a Launch company no tool of Retention, Care, Marketing, Quality or Prospector, and refuses one called anyway", () => {
    const offered = toolsFor("owner", { plan: "essentials" }).map((tool) => tool.name);
    for (const tools of Object.values(lanes)) for (const tool of tools) expect(offered, tool.name).not.toContain(tool.name);
    for (const tools of Object.values(lanes)) for (const tool of tools) expect(specialistBlock({ plan: "essentials" }, tool), tool.name).not.toBeNull();
    // Operate gets Retention, Care, Marketing, Prospector (since its general release) and Quality (December 19, 2026).
    const operate = toolsFor("owner", { plan: "operate" }).map((tool) => tool.name);
    for (const tool of [...RETENTION_TOOLS, ...CARE_TOOLS, ...MARKETING_TOOLS, ...PROSPECTOR_TOOLS, ...QUALITY_TOOLS]) expect(operate, tool.name).toContain(tool.name);
  });
});
