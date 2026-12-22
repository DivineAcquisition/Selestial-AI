/**
 * Every shared configuration action (lib/actions/contract.ts). The adapters offer only what is listed here: Company
 * Chat (lib/actions/chatAdapter.ts), agent chat (agents/tools/configuration.ts) and, later, configuration plans.
 *
 * Recruiter comes first, with the hiring agreement draft; then publishing in Services and Booking Forms (Phase 4); then the
 * messaging rules, business email names and signature, Dispatch's rules and approving company knowledge (Phase 5); then
 * Selestial Workflows: reading, drafting and testing a workflow, and explaining a Sales follow-up (lib/actions/workflows.ts),
 * and building the company's own (lib/actions/customWorkflows.ts). Drafting
 * services, booking forms, agreements and knowledge keeps its existing chat tools (docs/chat/configuration-actions.md, "Phases").
 */
import type { AppAction } from "./contract";
import { AGREEMENT_ACTIONS } from "./agreements";
import { RECRUITER_SETUP_ACTIONS } from "./recruiterSetup";
import { COMMUNICATION_ACTIONS, DISPATCH_ACTIONS, KNOWLEDGE_ACTIONS } from "./operations";
import { BOOKING_ACTIONS, SERVICE_ACTIONS } from "./services";
import { CUSTOM_WORKFLOW_ACTIONS } from "./customWorkflows";
import { WORKFLOW_ACTIONS } from "./workflows";

export const CONFIGURATION_ACTIONS: readonly AppAction[] = [...RECRUITER_SETUP_ACTIONS, ...AGREEMENT_ACTIONS, ...SERVICE_ACTIONS, ...BOOKING_ACTIONS, ...COMMUNICATION_ACTIONS, ...DISPATCH_ACTIONS, ...KNOWLEDGE_ACTIONS, ...WORKFLOW_ACTIONS, ...CUSTOM_WORKFLOW_ACTIONS];

export const ACTION_BY_TOOL: ReadonlyMap<string, AppAction> = new Map(CONFIGURATION_ACTIONS.map((action) => [action.tool, action]));

export const ACTION_BY_ID: ReadonlyMap<string, AppAction> = new Map(CONFIGURATION_ACTIONS.map((action) => [action.id, action]));
