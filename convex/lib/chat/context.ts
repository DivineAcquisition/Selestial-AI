/** Records a person attaches to a message, in either kind of conversation: checked against the company and what they may read now. */
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { AGENT_AREAS } from "../../agents/runtime/person";
import { memberMayUse } from "../areas";
import type { MemberAccess } from "../builders";
import { notFound, userError } from "../errors";
import { readableArtifact } from "./artifacts";
import { ABOUT_TABLES } from "./links";
import type { ContextRef } from "./schema";
import { describeRecord, type RecordTable } from "./tools";

type Ctx = (QueryCtx | MutationCtx) & Pick<MemberAccess, "company" | "companyId" | "member" | "role">;

/** Hiring records belong to Recruiting (lib/areas.ts), so someone without that area can't attach one or read its name. */
const HIRING: readonly string[] = ["applications", "hiringNeeds"];

/** Labels come from the record, never the browser. A record that is gone, another company's or not theirs is "Not found.". */
export async function checkedContext(ctx: Ctx, refs: readonly { table: string; id: string }[]): Promise<ContextRef[]> {
  if (refs.length > 10) throw userError("Attach at most ten records to one message.");
  const out: ContextRef[] = [];
  for (const ref of refs) {
    if (!(ABOUT_TABLES as readonly string[]).includes(ref.table)) notFound();
    if (HIRING.includes(ref.table) && !memberMayUse(ctx.member, ctx.role, AGENT_AREAS.recruiter)) notFound();
    if (ref.table === "chatArtifacts") {
      const artifact = await readableArtifact(ctx, ctx.companyId, ctx.member._id, ref.id);
      out.push({ table: "chatArtifacts", id: artifact._id, label: artifact.title });
      continue;
    }
    const described = await describeRecord({ ...ctx, company: ctx.company }, ref.table as RecordTable, ref.id);
    if (!described) notFound();
    out.push({ table: ref.table as ContextRef["table"], id: ref.id, label: described.label.charAt(0).toUpperCase() + described.label.slice(1) });
  }
  return out;
}
