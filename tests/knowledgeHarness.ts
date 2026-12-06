/** Teaching Company Knowledge in tests, through the same functions the workspace uses. */
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { AppliesTo, KnowledgeReader } from "../convex/lib/knowledge/schema";

type Caller = {
  query: (ref: never, args: never) => Promise<unknown>;
  mutation: (ref: never, args: never) => Promise<unknown>;
};

export type Teach = {
  collection: "company" | "services" | "standards" | "hiring" | "communication" | "marketing" | "policies";
  title: string;
  body: string;
  kind?: "policy" | "procedure" | "answer" | "guidance" | "exception" | "reference";
  access?: "everyone" | "managers" | "owner";
  agents?: KnowledgeReader[];
  external?: boolean;
  appliesTo?: AppliesTo;
  /** Leave it waiting for approval instead of approving it. */
  draft?: boolean;
};

/** Writes an entry as an Owner or Manager and approves it. Returns its id. */
export async function teach(as: unknown, companyId: Id<"companies">, entry: Teach): Promise<Id<"knowledgeEntries">> {
  const who = as as Caller;
  await who.mutation(api.knowledgeBase.start as never, { companyId } as never);
  const workspace = (await who.query(api.knowledgeBase.workspace as never, { companyId } as never)) as { collections: { id: string; starter: string | null }[] };
  const collectionId = workspace.collections.find((c) => c.starter === entry.collection)!.id;
  const { entryId } = (await who.mutation(api.knowledgeBase.create as never, { companyId, collectionId, title: entry.title, body: entry.body, kind: entry.kind === "exception" ? undefined : entry.kind, submit: true } as never)) as { entryId: Id<"knowledgeEntries"> };
  if (entry.access || entry.agents || entry.external !== undefined || entry.appliesTo || entry.kind === "exception") {
    await who.mutation(api.knowledgeBase.settings as never, { companyId, entryId, access: entry.access, agents: entry.agents, external: entry.external, appliesTo: entry.appliesTo, kind: entry.kind } as never);
  }
  if (!entry.draft) await who.mutation(api.knowledgeBase.approve as never, { companyId, entryId, version: 1 } as never);
  return entryId;
}
