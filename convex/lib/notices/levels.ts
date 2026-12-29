/** What an agent permission says about a notice that waits on one, for Settings and a visit's screen. */
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { authorityFor } from "../authority";

const WORDS = { off: "Off: a person sends it", propose: "Ask me first", execute_and_report: "Act and notify me", execute: "Act automatically" } as const;

export async function levelRow(ctx: (QueryCtx | MutationCtx) & { companyId: Id<"companies">; company?: Doc<"companies"> }, action: string): Promise<{ action: string; words: string; sendsItself: boolean; href: string }> {
  const answer = await authorityFor(ctx, ctx.companyId, action);
  const href = "/app/agents/dispatch/playbook";
  if (answer.kind !== "level") return { action, words: answer.kind === "paused" ? "Dispatch is paused: a person sends it" : "Not on your plan: a person sends it", sendsItself: false, href };
  return { action, words: WORDS[answer.level], sendsItself: answer.level === "execute" || answer.level === "execute_and_report", href };
}
