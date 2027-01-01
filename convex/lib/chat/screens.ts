/** How a chat tool runs a screen's own write (convex/chatScreens.ts), as the member chatting. */
import type { RegisteredMutation } from "convex/server";

import { internal } from "../../_generated/api";
import type { MutationCtx } from "../../_generated/server";
import type { Screens, ScreenName } from "../../chatScreens";
import type { Outcome, ToolCtx } from "./tools";

export type { ScreenName };

type Unscoped<A> = Omit<A, "companyId" | "supportSessionId" | "viewBranchId">;
/** What each screen's write takes and answers, from the function itself. */
export type ScreenArgs<N extends ScreenName> = Screens[N] extends { together: (ctx: MutationCtx, access: never, args: infer A) => Promise<unknown> } ? A : Screens[N] extends RegisteredMutation<"public", infer A, unknown> ? Unscoped<A> : never;
export type ScreenResult<N extends ScreenName> = Screens[N] extends { together: (ctx: MutationCtx, access: never, args: never) => Promise<infer R> } ? R : Screens[N] extends RegisteredMutation<"public", never, infer R> ? Awaited<R> : never;

const errorData = (error: unknown) => (error as { data?: { code?: unknown; message?: unknown } }).data;

/** A refusal's own words, or a plain one: an unexpected failure is never shown as the reason. */
export const whyNot = (error: unknown): string => {
  const message = errorData(error)?.message;
  return typeof message === "string" ? message : "That couldn't be done just now, and nothing was changed.";
};

/** Undefined isn't a value a function can be given: a field left out is left out. */
const given = (args: object) => Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));

/** Does it. Throws the screen's own refusal, with nothing changed. */
export async function perform<N extends ScreenName>(ctx: ToolCtx, screen: N, args: ScreenArgs<N>): Promise<ScreenResult<N>> {
  const { result } = await ctx.runMutation(internal.chatScreens.perform, { companyId: ctx.company._id, memberId: ctx.member._id, screen, args: given(args as object), rehearse: false });
  return JSON.parse(result) as ScreenResult<N>;
}

/** Does it and undoes it: what it would answer, or the refusal it would meet. Nothing is changed or sent. */
export async function rehearse<N extends ScreenName>(ctx: ToolCtx, screen: N, args: ScreenArgs<N>): Promise<{ ok: true; result: ScreenResult<N> } | { ok: false; why: string }> {
  try {
    await ctx.runMutation(internal.chatScreens.perform, { companyId: ctx.company._id, memberId: ctx.member._id, screen, args: given(args as object), rehearse: true });
  } catch (error) {
    const data = errorData(error);
    if (data?.code === "chat_rehearsed") return { ok: true, result: JSON.parse(String(data.message)) as ScreenResult<N> };
    return { ok: false, why: whyNot(error) };
  }
  return { ok: false, why: "That couldn't be checked just now. Try again." };
}

export const refused = (why: string, data?: Record<string, unknown>): Outcome => ({ status: "refused", why, ...(data ? { data } : {}) });

/** Runs a tool's steps, answering with the screen's own refusal when it meets one. */
export async function attempt(run: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await run();
  } catch (error) {
    return refused(whyNot(error));
  }
}
