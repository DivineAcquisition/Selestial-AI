/**
 * Every shared configuration action (lib/actions/contract.ts). The adapters offer only what is listed here: Company
 * Chat (lib/actions/chatAdapter.ts), agent chat (agents/tools/configuration.ts) and, later, configuration plans.
 *
 * Recruiter comes first, with the hiring agreement draft; then publishing in Services and Booking Forms (Phase 4). Their drafting
 * tools, and agreements, communications, dispatch and knowledge, keep their existing chat tools until they are moved onto this
 * contract (docs/chat/configuration-actions.md, "Phases").
 */
import type { AppAction } from "./contract";
import { AGREEMENT_ACTIONS } from "./agreements";
import { RECRUITER_SETUP_ACTIONS } from "./recruiterSetup";
import { BOOKING_ACTIONS, SERVICE_ACTIONS } from "./services";

export const CONFIGURATION_ACTIONS: readonly AppAction[] = [...RECRUITER_SETUP_ACTIONS, ...AGREEMENT_ACTIONS, ...SERVICE_ACTIONS, ...BOOKING_ACTIONS];

export const ACTION_BY_TOOL: ReadonlyMap<string, AppAction> = new Map(CONFIGURATION_ACTIONS.map((action) => [action.tool, action]));

export const ACTION_BY_ID: ReadonlyMap<string, AppAction> = new Map(CONFIGURATION_ACTIONS.map((action) => [action.id, action]));
