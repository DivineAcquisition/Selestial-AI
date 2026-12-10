/**
 * Every shared configuration action (lib/actions/contract.ts). The adapters offer only what is listed here: Company
 * Chat (lib/actions/chatAdapter.ts), agent chat (agents/tools/configuration.ts) and, later, configuration plans.
 *
 * Recruiter comes first. Services, booking forms, agreements, communications, dispatch and knowledge keep their
 * existing chat tools until they are moved onto this contract (docs/chat/configuration-actions.md, "Phases").
 */
import type { AppAction } from "./contract";
import { RECRUITER_SETUP_ACTIONS } from "./recruiterSetup";

export const CONFIGURATION_ACTIONS: readonly AppAction[] = [...RECRUITER_SETUP_ACTIONS];

export const ACTION_BY_ID: ReadonlyMap<string, AppAction> = new Map(CONFIGURATION_ACTIONS.map((action) => [action.id, action]));
