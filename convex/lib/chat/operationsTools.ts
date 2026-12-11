/**
 * Company Chat's tools for Communications, Dispatch and Knowledge settings. Each is a shared action
 * (lib/actions/operations.ts): the person approves the exact before → after, and the save is checked again then.
 */
import { chatToolFromAction } from "../actions/chatAdapter";
import { COMMUNICATION_ACTIONS, DISPATCH_ACTIONS, KNOWLEDGE_ACTIONS } from "../actions/operations";
import type { ChatTool } from "./tools";

export const OPERATIONS_TOOLS: ChatTool[] = [...COMMUNICATION_ACTIONS, ...DISPATCH_ACTIONS, ...KNOWLEDGE_ACTIONS].map((action) => chatToolFromAction(action));
