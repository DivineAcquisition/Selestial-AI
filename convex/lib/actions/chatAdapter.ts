/**
 * Company Chat's adapter for shared actions (lib/actions/contract.ts). It turns one action into a Company Chat
 * tool: chat's step card, its exact-preview approval (lib/chat/steps.ts) and its idempotency stay as they are,
 * and the business work is the action's own. The member and role are the chat's, read at that moment; an approval
 * re-runs the preview and applies only while it is unchanged (steps.ts decideStep), then authorizes again here.
 */
import type { ChatTool, Outcome, Specialist, ToolCtx, ToolKind } from "../chat/tools";
import { authorize, performAction, type ActionCtx, type AppAction } from "./contract";

export function actionCtxFromChat(ctx: ToolCtx): ActionCtx {
  return Object.assign(Object.create(null), ctx, { db: ctx.db, scheduler: ctx.scheduler, storage: ctx.storage, auth: ctx.auth, origin: { kind: "company_chat", conversationId: ctx.conversationId, chatRunId: ctx.runId } }) as ActionCtx;
}

const KIND: Record<AppAction["risk"], ToolKind> = { read: "read", draft: "draft", live: "write", external_send: "write", money: "write" };

export function chatToolFromAction(action: AppAction, specialist?: Specialist): ChatTool {
  const confirm = action.approval === "exact_preview";
  const tool: ChatTool = {
    name: action.tool,
    label: action.label,
    description: action.description,
    input: action.input,
    kind: KIND[action.risk],
    minimumRole: action.minimumRole,
    ...(specialist ? { specialist } : {}),
    ...(action.area ? { area: action.area } : {}),
    ...(confirm ? { confirm: true } : {}),
    run: async (ctx, args): Promise<Outcome> => {
      const result = await performAction(actionCtxFromChat(ctx), action, args);
      if (!result.ok) return { status: "refused", why: result.why, ...(result.data ? { data: result.data } : {}) };
      const data = result.verified && !result.verified.ok ? { ...result.data, verification: result.verified } : result.data;
      return { status: "done", summary: result.summary, data, ...(result.link ? { link: result.link } : {}) };
    },
  };
  if (confirm) {
    tool.preview = async (ctx, args): Promise<Outcome> => {
      const actx = actionCtxFromChat(ctx);
      const blocked = authorize(actx, action);
      if (blocked) return { status: "refused", why: blocked };
      const shown = await action.preview!(actx, args);
      if (!shown.ok) return { status: "refused", why: shown.why };
      return { status: "needs_approval", preview: { summary: shown.preview.summary, lines: shown.preview.lines, bindsTo: shown.preview.bindsTo } };
    };
  }
  return tool;
}
