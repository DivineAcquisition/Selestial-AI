/**
 * Company Chat's tools for Communications, Dispatch and Knowledge settings. Each is a shared action
 * (lib/actions/operations.ts): the person approves the exact before → after, and the save is checked again then.
 */
import { chatToolFromAction } from "../actions/chatAdapter";
import { COMMUNICATION_ACTIONS, DISPATCH_ACTIONS, KNOWLEDGE_ACTIONS } from "../actions/operations";
import { CUSTOM_WORKFLOW_ACTIONS } from "../actions/customWorkflows";
import { WORKFLOW_ACTIONS } from "../actions/workflows";
import type { ChatTool } from "./tools";

/** Selestial Workflows too (lib/actions/workflows.ts): reading, a draft and its free Test run, and explaining a follow-up. Publishing stays on the Workflows screen. */
export const OPERATIONS_TOOLS: ChatTool[] = [...COMMUNICATION_ACTIONS, ...DISPATCH_ACTIONS, ...KNOWLEDGE_ACTIONS, ...WORKFLOW_ACTIONS, ...CUSTOM_WORKFLOW_ACTIONS].map((action) => chatToolFromAction(action));
