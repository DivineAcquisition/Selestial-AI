/**
 * An agent asking another for an answer (the `needAnswer` side of ask_agent, tools/workspace.ts), from the checks to the
 * question's own record. Asking one way, as before, does not come through here.
 *
 * Everything that limits the question is taken from the run: the person it is for, what they said not to do, how deep the
 * work already is and what it has spent. The model writes the question and may only add limits.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { openHandoff, ContractError } from "../../intelligence/handoffs";
import type { Agent } from "../../lib/statuses";
import { continuationFor, askersAbove, revise, startReceiver, subjectRefs, whyUnavailable } from "./deliver";
import { restrictionsNow } from "./guard";
import { joinRestrictions } from "./restrictions";
import type { Ref, RequestMode, Restriction } from "./schema";
import { HOUR, MAX_DEPTH, MAX_FAN_OUT } from "./settings";
import { attachedRefs, agentSpeaker, budgetReason, checkedRefs, continuationsOf, conversationForRun, dueWithin, insertRequest, joinShared, keyOf, linkRecords, nameOf, openRequest, patchRequest, requestByKey, requestsOf, type Request } from "./store";

export type Asked = { ok: true; request: Request; outcome: "asked" | "already_asked" | "changed" } | { ok: false; why: string; requestId?: Id<"agentRequests"> };

export type AskInput = {
  run: Doc<"agentRuns">;
  company: Doc<"companies">;
  to: Agent;
  mode: RequestMode;
  question: string;
  expected?: string;
  constraints?: string[];
  restrictions?: Restriction[];
  about?: string[];
  dueInHours?: number;
  required?: boolean;
  /** For work to carry out: the catalog actions it may take, and what counts as done. */
  actions?: string[];
  doneWhen?: string;
  /** Changes a question already asked, instead of asking another. */
  replaces?: string;
  key: string;
  now: number;
};

const same = (a: string, b: string) => a.toLowerCase().replace(/\W+/g, " ").trim() === b.toLowerCase().replace(/\W+/g, " ").trim();

export async function askForAnswer(ctx: MutationCtx, input: AskInput): Promise<Asked> {
  const { run, to, now } = input;
  const before = await requestByKey(ctx, run.companyId, input.key);
  if (before) return { ok: true, request: before, outcome: "already_asked" };

  // Where the work stands: how deep, and who already asked whom to get here.
  const depth = run.collab?.depth ?? 0;
  if (depth >= MAX_DEPTH) return { ok: false, why: `This work has already been passed on ${MAX_DEPTH} times, so it can't be passed on again. Answer with what you have and say what is missing.` };
  const above = await askersAbove(ctx, run);
  if (above.has(to)) return { ok: false, why: `${nameOf(to)} asked for this itself, so asking it back would go round in a circle. If you need a detail from it, use request_clarification on your own request; otherwise answer with what you have.` };
  if (run.collab?.readOnly && input.mode === "delegate") return { ok: false, why: "You are answering a question, so you can ask another agent's view but not hand work over. Say in your reply what should be done." };

  const named = await checkedRefs(ctx, run.companyId, input.about ?? []);
  // What the agent named, and what the person attached: the question shows on those records whether or not the agent repeats them.
  const attached = await attachedRefs(ctx, run);
  const mine = named.refs.length ? named.refs : subjectRefs(run);
  const subjects: Ref[] = [...mine, ...attached.filter((ref) => !mine.some((row) => keyOf(row) === keyOf(ref)))];
  if (input.replaces) return changeQuestion(ctx, input, subjects);

  const conversation = await conversationForRun(ctx, run, input.question, [run.agent, to]);
  const open = (await requestsOf(ctx, conversation._id)).filter((row) => row.from === run.agent && openRequest(row));
  const again = open.find((row) => row.to === to && same(row.question, input.question));
  if (again) return { ok: true, request: again, outcome: "already_asked" };
  if (open.length >= MAX_FAN_OUT) return { ok: false, why: `You already wait on ${MAX_FAN_OUT} questions. Go on when they are answered.` };
  const over = budgetReason(conversation, "request");
  if (over) return { ok: false, why: `${over} Finish with what you have and say what is missing.` };

  const parent = run.collab?.role === "answer" ? run.collab.requestId : undefined;
  const limits = joinRestrictions(await restrictionsNow(ctx, run), conversation.restrictions, input.restrictions);
  if (limits.length !== conversation.restrictions.length) await ctx.db.patch(conversation._id, { restrictions: limits });
  const dueAt = dueWithin(now, input.dueInHours ? now + input.dueInHours * HOUR : undefined);
  const request = await insertRequest(ctx, {
    conversation: (await ctx.db.get(conversation._id))!,
    from: run.agent,
    to,
    mode: input.mode,
    question: input.question,
    expected: input.expected ?? input.doneWhen,
    constraints: input.constraints,
    restrictions: limits,
    subjects,
    required: input.required !== false,
    sourceRun: run,
    requestedBy: run.requestedBy,
    ...(parent ? { parentId: parent } : {}),
    depth: depth + 1,
    dueAt,
    dedupKey: input.key,
  });
  // The way back is written with the question: an answer that comes before this run even stops finds it.
  await continuationFor(ctx, conversation, (await ctx.db.get(run._id))!, request, now);

  if (input.mode === "delegate") {
    const linked = await underContract(ctx, input, request, subjects, dueAt);
    if (!linked.ok) {
      await patchRequest(ctx, request._id, { state: "cancelled", holder: { kind: "nobody" }, closedWhy: linked.why, closedAt: now });
      await dropFromContinuation(ctx, request);
      return linked;
    }
  }
  const started = await startReceiver(ctx, (await ctx.db.get(request._id))!);
  if ("why" in started) {
    // The asker hears it now, in this same run, so nothing has to come back to it later.
    await dropFromContinuation(ctx, (await ctx.db.get(request._id))!);
    return { ok: false, why: `${started.why} The question is kept.`, requestId: request._id };
  }
  return { ok: true, request: (await ctx.db.get(request._id))!, outcome: "asked" };
}

/** Work to carry out goes under a handoff contract: named actions, what counts as done, a deadline and who holds it. */
async function underContract(ctx: MutationCtx, input: AskInput, request: Request, subjects: Ref[], dueAt: number): Promise<{ ok: true } | { ok: false; why: string }> {
  if (!input.actions?.length || !input.doneWhen) return { ok: false, why: "To hand work over, name the actions it may take (from the permission list) and what counts as done. For a view or an answer, use mode \"consult\"." };
  const parent = input.run.trigger.ref?.table === "agentHandoffs" ? ctx.db.normalizeId("agentHandoffs", input.run.trigger.ref.id) : null;
  try {
    const opened = await openHandoff(ctx, {
      companyId: input.run.companyId,
      from: input.run.agent,
      to: input.to,
      kind: "asked_work",
      objective: input.question,
      context: Object.fromEntries(subjects.map((ref, index) => [`record${index + 1}`, keyOf(ref)])),
      capabilities: input.actions,
      expectedOutput: input.expected ?? input.doneWhen,
      verification: input.doneWhen,
      dedupKey: `request:${request._id}`,
      ...(parent ? { parentId: parent } : {}),
      related: subjects,
      evidenceAsOf: input.now,
      task: { key: `collab.work:${request._id}`, title: `${nameOf(input.run.agent)} handed over: ${input.question}`.slice(0, 200), nextAction: input.question.slice(0, 500), completionCondition: input.doneWhen.slice(0, 500), dueAt },
      actor: { kind: "agent", agent: input.run.agent },
      startRun: false,
    });
    await ctx.db.patch(request._id, { handoffId: opened.handoff._id, ...(opened.handoff.taskId ? { fallbackTaskId: opened.handoff.taskId } : {}) });
    return { ok: true };
  } catch (error) {
    if (error instanceof ContractError) return { ok: false, why: error.message };
    throw error;
  }
}

async function dropFromContinuation(ctx: MutationCtx, request: Request): Promise<void> {
  const row = request.continuationId ? await ctx.db.get(request.continuationId) : (await continuationsOf(ctx, request.conversationId)).find((one) => one.waitingOn.some((item) => item.requestId === request._id));
  if (!row) return;
  const left = row.waitingOn.filter((item) => item.requestId !== request._id);
  if (left.length) await ctx.db.patch(row._id, { waitingOn: left, updatedAt: Date.now() });
  else await ctx.db.delete(row._id);
}

/** The person changed what they want while it was being checked: the same question goes on as a new revision. */
async function changeQuestion(ctx: MutationCtx, input: AskInput, subjects: Ref[]): Promise<Asked> {
  const { run } = input;
  const id = ctx.db.normalizeId("agentRequests", input.replaces!.trim());
  const request = id ? await ctx.db.get(id) : null;
  const conversation = request ? await ctx.db.get(request.conversationId) : null;
  // Only the agent that asked, for the same person and from the same chat or record, may change its own question.
  const mine = request && conversation && request.companyId === run.companyId && request.from === run.agent && request.to === input.to && (await sameOrigin(ctx, run, request));
  if (!mine) return { ok: false, why: "There is no question of yours with that id to change. Ask a new one." };
  if (!openRequest(request) && request.state !== "answered") return { ok: false, why: "That question is closed. Ask a new one." };
  const over = budgetReason(conversation, "run");
  if (over) return { ok: false, why: over };
  const limits = joinRestrictions(await restrictionsNow(ctx, run), conversation.restrictions, input.restrictions);
  await ctx.db.patch(conversation._id, { restrictions: limits });
  await patchRequest(ctx, request._id, { restrictions: limits, ...(input.about?.length ? { subjects: subjects.slice(0, 12) } : {}), ...(input.expected ? { expected: input.expected } : {}) });
  await linkRecords(ctx, conversation, subjects);
  await joinShared(ctx, run._id, conversation._id);
  const changed = await revise(ctx, (await ctx.db.get(request._id))!, { question: input.question, constraints: input.constraints ?? request.constraints, why: "The question changed.", by: agentSpeaker(run.agent), ...(input.dueInHours ? { dueAt: input.now + input.dueInHours * HOUR } : {}) });
  if ("why" in changed) return { ok: false, why: changed.why, requestId: request._id };
  return { ok: true, request: (await ctx.db.get(request._id))!, outcome: "changed" };
}

/** Whether this run is the asker's own work: the same chat or record, for the same person. */
export async function sameOrigin(ctx: MutationCtx, run: Doc<"agentRuns">, request: Request): Promise<boolean> {
  const continuation = request.continuationId ? await ctx.db.get(request.continuationId) : null;
  return run.agent === request.from && continuation?.entityKey === run.entityKey && run.requestedBy?.memberId === request.requestedBy?.memberId;
}

export { whyUnavailable };
