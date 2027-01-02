/**
 * Company Chat (docs/chat/00-architecture.md). Every function here is for a signed-in, active member of
 * the company, and every chat belongs to the member who started it: nobody else can list, read, search,
 * change or delete it. A chat in another company, or someone else's, is "Not found.".
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { actionLabel, pastTense } from "./agents/runtime/stepWords";
import { owned } from "./lib/access";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { companyMutation, companyQuery, type MemberAccess } from "./lib/builders";
import { mayRead } from "./lib/agreements/access";
import { verifiedPlan } from "./lib/billing/access";
import { DOC_TYPE_BY_KEY } from "./lib/agreements/catalog";
import { CHAT_MODELS, chatModelOption, MAKER_NAMES, chatModelState, DEFAULT_CHAT_MODEL, type ChatModelOption } from "./lib/ai/chatModels";
import { settingFor } from "./lib/ai/media";
import { checkedContext } from "./lib/chat/context";
import { SELESTIAL } from "./lib/chat/links";
import { openersFor, TOPICS } from "./lib/chat/openers";
import { plainLine, plainReply } from "./lib/chat/plain";
import type { ContextRef, Part } from "./lib/chat/schema";
import { startAnswer } from "./lib/chat/start";
import { isLive, lastSeq, latestRun, monthlyRunAllowance, monthOf, ownConversation, usageRow } from "./lib/chat/state";
import { decideStep as decide } from "./lib/chat/steps";
import { searchTextFor, titleFrom } from "./lib/chat/titles";
import { notFound, userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";
import { agentValidator, literals } from "./lib/statuses";
import { text as requiredText } from "./lib/text";
import { freshUpload } from "./lib/uploads";
import { requireAdmitted } from "./lib/files/intake";
import { WORD_TYPE } from "./lib/recruiter/documentFiles";

type Ctx = (QueryCtx | MutationCtx) & MemberAccess;

const MESSAGE_MAX = 20_000;
/** Far above what anyone types: it stops a runaway script, not a person at work. */
const SENDS_PER_WINDOW = 100;
const SEND_WINDOW_MS = 10 * 60 * 1000;
const UPLOAD_MAX_BYTES = 512 * 1024;
const PDF_MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { "image/png": "image/png", "image/jpeg": "image/jpeg", "image/jpg": "image/jpeg", "image/webp": "image/webp", "image/gif": "image/gif" };
const IMAGE_EXTENSIONS: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const TEXT_TYPES = ["text/plain", "text/markdown", "text/csv", "application/json", "text/x-markdown"];
const TEXT_EXTENSIONS = /\.(txt|md|markdown|csv|json)$/i;
/** Word (WORD_TYPE): its text is copied out on the server (chatRuns.readWordAttachment); the file itself never goes to the model. */

/** How many of a chat's messages are shown at first, and the most "Show earlier messages" can bring back. */
const THREAD_MESSAGES = 300;
const THREAD_MESSAGES_MAX = 600;

const contextInput = v.object({ table: v.string(), id: v.string() });
const shelfValidator = v.union(v.literal("active"), v.literal("archived"));

// ── Context ──────────────────────────────────────────────────────────────────────────────────────

/** The labels for records a page offers as context, so the chips show what the record says. */
export const resolveContext = companyQuery({
  args: { refs: v.array(contextInput) },
  handler: async (ctx, args) => {
    const out: ContextRef[] = [];
    for (const ref of args.refs.slice(0, 10)) {
      try {
        out.push(...(await checkedContext(ctx, [ref])));
      } catch {
        // A record that is gone or not theirs is simply not offered.
      }
    }
    return out;
  },
});

// ── Sending ──────────────────────────────────────────────────────────────────────────────────────

async function checkAllowance(ctx: MutationCtx & MemberAccess) {
  const month = monthOf(Date.now());
  const row = await usageRow(ctx, ctx.companyId, month);
  const cap = monthlyRunAllowance();
  if (cap !== null && row && row.runs >= cap) throw userError(`Company Chat is limited to ${cap} answers a month for now. The limit resets at the start of next month.`, "limit");
  if (!(await allow(ctx, `chat.send:${ctx.member._id}`, SENDS_PER_WINDOW, SEND_WINDOW_MS))) throw userError("That is a lot of messages in a few minutes. Wait a moment and send again.", "limit");
  if (row) await ctx.db.patch(row._id, { runs: row.runs + 1 });
  else await ctx.db.insert("chatUsage", { companyId: ctx.companyId, month, runs: 1, inputTokens: 0, outputTokens: 0 });
}

async function staffOffModels(ctx: QueryCtx | MutationCtx): Promise<Set<string>> {
  return new Set((await ctx.db.query("chatModelSettings").take(100)).filter((row) => !row.enabled).map((row) => row.key));
}

/** The model a person chose, checked: only keys from the catalog, and only while it may be used here. */
async function checkedModel(ctx: Ctx, key: string): Promise<ChatModelOption> {
  const option = chatModelOption(key);
  if (!option) throw userError("That model is not offered in Selestial.");
  if (option.key === DEFAULT_CHAT_MODEL) return option;
  const state = chatModelState(option, ctx.company, await staffOffModels(ctx), await settingFor(ctx, "chat"));
  if (!state.available) throw userError(state.why);
  return option;
}

async function startRun(ctx: MutationCtx & MemberAccess, conversation: Doc<"conversations">, userMessageId: Id<"chatMessages">, retry?: Doc<"chatRuns">) {
  // Trying again an answer that went on from another goes on from there too.
  const started = await startAnswer(ctx, { company: ctx.company, memberId: ctx.member._id, conversation, userMessageId, retryOf: retry?._id, continues: retry?.continues, carried: retry?.carried });
  if (!started.ok) throw userError(started.message, "limit");
  return started.runId;
}

async function checkedAttachments(ctx: MutationCtx & MemberAccess, files: { storageId: Id<"_storage">; name: string }[]) {
  if (files.length > 5) throw userError("Attach at most five files to one message.");
  const out = [];
  for (const file of files) {
    const upload = await ctx.db
      .query("chatUploads")
      .withIndex("by_storage", (q) => q.eq("storageId", file.storageId))
      .unique();
    if (!upload || upload.companyId !== ctx.companyId || upload.memberId !== ctx.member._id) notFound();
    const meta = await ctx.db.system.get(file.storageId);
    if (!meta) notFound();
    const name = requiredText(file.name, "The file name", 200);
    const type = (meta.contentType ?? "").split(";")[0].trim().toLowerCase();
    const pdf = type === "application/pdf" || /\.pdf$/i.test(name);
    const image = IMAGE_TYPES[type] ?? IMAGE_EXTENSIONS[name.split(".").pop()?.toLowerCase() ?? ""];
    const word = !pdf && !image && (type === WORD_TYPE || /\.docx$/i.test(name));
    if (!pdf && !image && !word && !TEXT_TYPES.includes(type) && !TEXT_EXTENSIONS.test(name)) throw userError(`"${name}" cannot be read yet. Chat reads PDFs, Word and Excel files, images and text files; paste the text of other documents instead.`);
    const limit = pdf || word ? PDF_MAX_BYTES : image ? IMAGE_MAX_BYTES : UPLOAD_MAX_BYTES;
    if (meta.size > limit) throw userError(`"${name}" is larger than ${pdf || word ? "10 MB" : image ? "5 MB" : "512 KB"}.`);
    out.push({ storageId: file.storageId, name, contentType: pdf ? "application/pdf" : image ? image : word ? WORD_TYPE : type || "text/plain", size: meta.size, state: "pending" as const });
  }
  return out;
}

/**
 * Saves the person's message, then schedules the answer. Sent twice with the same key (a double click,
 * a retry after a dropped connection), it is kept once and answered once.
 */
export const send = companyMutation({
  anyArea: true,
  // Company Chat reads across every branch, so it isn't open to someone limited to some of them.
  wholeCompany: true,
  args: {
    conversationId: v.optional(v.string()),
    text: v.string(),
    clientKey: v.string(),
    page: v.optional(v.string()),
    context: v.optional(v.array(contextInput)),
    attachments: v.optional(v.array(v.object({ storageId: v.id("_storage"), name: v.string() }))),
    /** A key from lib/ai/chatModels.ts. Unset: keep this chat's model. */
    model: v.optional(v.string()),
    /** Where a new conversation started (Research & Insights). Kept for every reply; ignored for an existing one. */
    /** Where the chat was opened: Research & Insights, or a booking or proposal draft in the Sales workspace. */
    origin: v.optional(
      v.union(
        v.object({ kind: v.literal("research") }),
        v.object({ kind: v.literal("sales_draft"), draftId: v.id("salesDrafts") }),
        v.object({ kind: v.literal("service_draft"), serviceId: v.id("services") }),
        v.object({ kind: v.literal("recruiter_setup"), setupId: v.id("recruiterSetups") }),
        v.object({ kind: v.literal("marketing"), campaignId: v.optional(v.id("marketingCampaigns")) }),
        v.object({ kind: v.literal("workflow"), workflowId: v.optional(v.id("customWorkflows")) }),
      ),
    ),
    /** From a service workspace: the draft revision on screen when the person asked (see chatMessages.draftRevision). */
    draftRevision: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const words = requiredText(args.text, "Your message", MESSAGE_MAX);
    const clientKey = requiredText(args.clientKey, "The message key", 100);
    let conversation = args.conversationId ? await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId) : null;

    // The same send arriving again finds the first.
    const candidates = conversation
      ? [conversation]
      : await ctx.db
          .query("conversations")
          .withIndex("by_company_creator_shelf_updated", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", "active"))
          .order("desc")
          .take(5);
    for (const candidate of candidates) {
      const earlier = await ctx.db
        .query("chatMessages")
        .withIndex("by_company_conversation_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("conversationId", candidate._id).eq("clientKey", clientKey))
        .first();
      if (earlier) return { conversationId: candidate._id, repeated: true };
    }

    // An answer is still being written: this message is kept, and answered as soon as that one ends (lib/chat/start.ts).
    const waits = conversation !== null && isLive(await latestRun(ctx, conversation));
    const context = await checkedContext(ctx, args.context ?? []);
    const attachments = await checkedAttachments(ctx, args.attachments ?? []);
    const model = await checkedModel(ctx, args.model ?? conversation?.modelKey ?? DEFAULT_CHAT_MODEL);
    await checkAllowance(ctx);
    const modelKey = model.key === DEFAULT_CHAT_MODEL ? undefined : model.key;

    const now = Date.now();
    if (!conversation) {
      const title = titleFrom(words);
      let origin: Doc<"conversations">["origin"] = undefined;
      if (args.origin?.kind === "research") origin = { kind: "research", question: words.slice(0, 500) };
      if (args.origin?.kind === "sales_draft") origin = { kind: "sales_draft", draftId: (await owned(ctx, args.origin.draftId))._id };
      if (args.origin?.kind === "service_draft") origin = { kind: "service_draft", serviceId: (await owned(ctx, args.origin.serviceId))._id };
      if (args.origin?.kind === "recruiter_setup") {
        const setup = await owned(ctx, args.origin.setupId);
        if (setup.createdBy !== ctx.member._id) throw userError("Not found.");
        origin = { kind: "recruiter_setup", setupId: setup._id };
      }
      if (args.origin?.kind === "marketing") origin = { kind: "marketing", ...(args.origin.campaignId ? { campaignId: (await owned(ctx, args.origin.campaignId))._id } : {}) };
      if (args.origin?.kind === "workflow") origin = { kind: "workflow", ...(args.origin.workflowId ? { workflowId: (await owned(ctx, args.origin.workflowId))._id } : {}) };
      const id = await ctx.db.insert("conversations", { companyId: ctx.companyId, createdBy: ctx.member._id, title, titleSource: "generated", visibility: "private", state: "idle", searchText: searchTextFor(title, [words]), shelf: "active", messageCount: 0, modelKey, ...(origin ? { origin } : {}), createdAt: now, updatedAt: now });
      conversation = (await ctx.db.get(id))!;
      if (origin?.kind === "recruiter_setup") await ctx.db.patch(origin.setupId, { conversationId: id, updatedAt: now });
    } else {
      const asked = conversation.searchText.length < 3500 ? `${conversation.searchText} \n${words}`.slice(0, 4000) : conversation.searchText;
      await ctx.db.patch(conversation._id, { searchText: asked, shelf: "active", archivedAt: undefined, modelKey });
      conversation = (await ctx.db.get(conversation._id))!;
    }

    const page = args.page?.startsWith("/app") ? args.page.slice(0, 200) : undefined;
    const userMessageId = await ctx.db.insert("chatMessages", {
      companyId: ctx.companyId,
      conversationId: conversation._id,
      seq: (await lastSeq(ctx, conversation)) + 1,
      role: "user",
      status: "complete",
      text: words,
      contextRefs: context.length ? context : undefined,
      page,
      ...((conversation.origin?.kind === "service_draft" || conversation.origin?.kind === "recruiter_setup") && args.draftRevision !== undefined && Number.isSafeInteger(args.draftRevision) && args.draftRevision >= 0 ? { draftRevision: args.draftRevision } : {}),
      attachments: attachments.length ? attachments : undefined,
      clientKey,
      createdAt: now,
    });
    await ctx.db.patch(conversation._id, { messageCount: conversation.messageCount + 1 });
    if (!waits) await startRun(ctx, (await ctx.db.get(conversation._id))!, userMessageId);
    return { conversationId: conversation._id, repeated: false };
  },
});

/** Stop the response being written. What was already carried out stays done, and the reply says what. */
export const stop = companyMutation({
  anyArea: true,
  args: { conversationId: v.string() },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    const run = await latestRun(ctx, conversation);
    if (!run || !isLive(run)) return { stopped: false };
    if (!run.stopRequestedAt) await ctx.db.patch(run._id, { stopRequestedAt: Date.now() });
    return { stopped: true };
  },
});

/** Answer the last message again after a failure or a stop. Actions the earlier attempt carried out are not repeated. */
export const retry = companyMutation({
  anyArea: true,
  // Company Chat reads across every branch, so it isn't open to someone limited to some of them.
  wholeCompany: true,
  args: { conversationId: v.string() },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    const run = await latestRun(ctx, conversation);
    if (!run) throw userError("There is nothing to retry yet.");
    if (isLive(run)) throw userError("A response is still being written.");
    if (run.status !== "failed" && run.status !== "stopped") throw userError("The last response finished. Send a new message instead.");
    await checkedModel(ctx, conversation.modelKey ?? DEFAULT_CHAT_MODEL);
    await checkAllowance(ctx);
    await startRun(ctx, conversation, run.userMessageId, run);
    return null;
  },
});

/** The person approves or declines a step that waits on them. */
export const decideStep = companyMutation({
  anyArea: true,
  // Company Chat reads across every branch, so it isn't open to someone limited to some of them.
  wholeCompany: true,
  args: { stepId: v.string(), approve: v.boolean() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("chatActionSteps", args.stepId);
    const step = id ? await ctx.db.get(id) : null;
    if (!step || step.companyId !== ctx.companyId || step.initiatedBy !== ctx.member._id) notFound();
    await ownConversation(ctx, ctx.companyId, ctx.member._id, step.conversationId);
    if (step.status !== "awaiting_approval") throw userError(step.status === "done" || step.status === "proposed" ? "This was already approved and carried out." : "This is no longer waiting for a decision.");
    const result = await decide(ctx, { step, company: ctx.company, member: ctx.member, role: ctx.role, approve: args.approve });
    return { status: result.status, summary: result.summary ?? null };
  },
});

// ── Sessions ─────────────────────────────────────────────────────────────────────────────────────

function sessionRow(conversation: Doc<"conversations">) {
  return { conversationId: conversation._id, title: conversation.title, state: conversation.state, pinned: conversation.pinnedAt !== undefined, shelf: conversation.shelf, updatedAt: conversation.updatedAt, createdAt: conversation.createdAt };
}

const RESEARCH_SCAN = 2000;

/** The member's own conversations that started in Services › Research & Insights, newest first. */
export const researchChats = companyQuery({
  args: {},
  handler: async (ctx) => {
    // Read newest first until eight research chats are found, not a fixed 100 chats then filtered: a member's research
    // chats are still listed after many ordinary chats since (platform review P4-086). Bounded, so one query stays small.
    const found: Doc<"conversations">[] = [];
    let read = 0;
    for await (const row of ctx.db
      .query("conversations")
      .withIndex("by_company_creator_shelf_updated", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", "active"))
      .order("desc")) {
      if (row.origin?.kind === "research") found.push(row);
      read += 1;
      if (found.length === 8 || read >= RESEARCH_SCAN) break;
    }
    return found.map((row) => ({ id: row._id, title: row.title, updatedAt: row.updatedAt, state: row.state }));
  },
});

export const sessions = companyQuery({
  args: { shelf: shelfValidator, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("conversations")
      .withIndex("by_company_creator_shelf_updated", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", args.shelf))
      .order("desc")
      .paginate(args.paginationOpts);
    return { ...page, page: page.page.map(sessionRow) };
  },
});

export const recent = companyQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 8), 1), 20);
    const pinned = (
      await ctx.db
        .query("conversations")
        .withIndex("by_company_creator_pinned", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).gt("pinnedAt", 0))
        .order("desc")
        .take(20)
    ).filter((row) => row.shelf === "active");
    const latest = await ctx.db
      .query("conversations")
      .withIndex("by_company_creator_shelf_updated", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", "active"))
      .order("desc")
      .take(limit + pinned.length);
    const pinnedIds = new Set(pinned.map((row) => row._id));
    return { pinned: pinned.map(sessionRow), recent: latest.filter((row) => !pinnedIds.has(row._id)).slice(0, limit).map(sessionRow) };
  },
});

export const search = companyQuery({
  args: { query: v.string(), shelf: shelfValidator, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const query = args.query.trim().slice(0, 200);
    if (!query) return { page: [], isDone: true, continueCursor: "" };
    const page = await ctx.db
      .query("conversations")
      .withSearchIndex("search_text", (q) => q.search("searchText", query).eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", args.shelf))
      .paginate(args.paginationOpts);
    return { ...page, page: page.page.map(sessionRow) };
  },
});

/** What a step did, in words: "Booking the visit" until it is done, then "Booked the visit". */
function stepTitle(step: Doc<"chatActionSteps">): string {
  const label = actionLabel(step.tool);
  return step.status === "done" ? pastTense(label) : label;
}

/** A part of a reply as the person reads it: never a tool's or a field's name, an id, JSON or code (lib/chat/plain.ts). */
function shownPart(part: Part, writing: boolean): Part {
  if (part.kind === "text") return { ...part, text: plainReply(part.text, writing) };
  if (part.kind === "notice") return { ...part, text: plainLine(part.text) };
  if (part.kind === "choices") return { ...part, question: plainLine(part.question), options: part.options.map((option) => plainLine(option)) };
  return part;
}

/** One chat with everything its page shows. Steps and drafts are read live, so a card says what is true now. */
export const thread = companyQuery({
  args: { conversationId: v.string(), show: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    const show = Math.min(THREAD_MESSAGES_MAX, Math.max(THREAD_MESSAGES, Math.floor(args.show ?? THREAD_MESSAGES)));
    const found = await ctx.db
      .query("chatMessages")
      .withIndex("by_company_conversation_seq", (q) => q.eq("companyId", ctx.companyId).eq("conversationId", conversation._id))
      .order("desc")
      .take(show + 1);
    const messages = found.slice(0, show).reverse();
    const stepIds = new Set<Id<"chatActionSteps">>();
    const artifactIds = new Set<Id<"chatArtifacts">>();
    const agreementIds = new Set<Id<"agreements">>();
    for (const message of messages) for (const part of message.parts ?? []) {
      if (part.kind === "step") stepIds.add(part.stepId);
      if (part.kind === "artifact") artifactIds.add(part.artifactId);
      if (part.kind === "agreement") agreementIds.add(part.agreementId);
    }
    const steps: Record<string, unknown> = {};
    for (const stepId of stepIds) {
      const step = await ctx.db.get(stepId);
      if (step) steps[stepId] = { stepId, tool: step.tool, title: stepTitle(step), agent: step.agent ?? null, status: step.status, summary: plainLine(step.summary ?? null), preview: step.preview ?? null, link: step.link ?? null, record: step.record ?? null, result: step.tool === "price_service" || step.tool === "calculate" || step.tool === "hand_to_agent" || step.tool === "ask_team" ? (step.result ?? null) : null, mine: step.initiatedBy === ctx.member._id };
    }
    const artifacts: Record<string, unknown> = {};
    for (const artifactId of artifactIds) {
      const artifact = await ctx.db.get(artifactId);
      if (artifact && artifact.createdBy === ctx.member._id) artifacts[artifactId] = { artifactId, title: artifact.title, kind: artifact.kind, state: artifact.state, currentVersion: artifact.currentVersion };
    }
    // An agreement card is shown only to someone who may read that document today; to anyone else it is not there.
    const agreements: Record<string, unknown> = {};
    for (const agreementId of agreementIds) {
      const agreement = await ctx.db.get(agreementId);
      if (agreement && agreement.companyId === ctx.companyId && mayRead(ctx.role, agreement.access)) agreements[agreementId] = { agreementId, title: agreement.title, workflow: agreement.workflow, currentVersion: agreement.currentVersion, typeLabel: DOC_TYPE_BY_KEY.get(agreement.docType)?.label ?? agreement.docType };
    }
    const run = await latestRun(ctx, conversation);
    const answeredBy: Record<string, string> = {};
    for (const message of messages) {
      if (message.role !== "assistant" || !message.runId) continue;
      const answered = await ctx.db.get(message.runId);
      if (answered) answeredBy[message._id] = (chatModelOption(answered.modelKey) ?? chatModelOption(DEFAULT_CHAT_MODEL)!).label;
    }
    return {
      conversation: sessionRow(conversation),
      modelKey: conversation.modelKey ?? DEFAULT_CHAT_MODEL,
      run: run ? { status: run.status, stopping: Boolean(run.stopRequestedAt) && isLive(run), error: plainLine(run.error ?? null), canRetry: run.status === "failed" || run.status === "stopped" } : null,
      messages: messages.map((message) => ({ messageId: message._id, role: message.role, status: message.status, answeredBy: answeredBy[message._id] ?? null, text: message.text ?? null, parts: (message.parts ?? []).map((part, index, all) => shownPart(part, message.status === "streaming" && index === all.length - 1)), contextRefs: message.contextRefs ?? [], attachments: (message.attachments ?? []).map((file) => ({ name: file.name, size: file.size, state: file.state, note: file.note ?? null })), createdAt: message.createdAt })),
      /** There are messages before these: "more" can be shown by asking for more, "older" is further back than a chat shows. */
      earlier: found.length <= show ? null : show < THREAD_MESSAGES_MAX ? ("more" as const) : ("older" as const),
      steps,
      artifacts,
      agreements,
    };
  },
});

export const rename = companyMutation({
  anyArea: true,
  args: { conversationId: v.string(), title: v.string() },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    const title = requiredText(args.title, "The title", 120);
    const asked = conversation.searchText.split(" \n").slice(1);
    await ctx.db.patch(conversation._id, { title, titleSource: "person", searchText: searchTextFor(title, asked) });
    return null;
  },
});

export const setPinned = companyMutation({
  anyArea: true,
  args: { conversationId: v.string(), pinned: v.boolean() },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    await ctx.db.patch(conversation._id, { pinnedAt: args.pinned ? Date.now() : undefined });
    return null;
  },
});

/** Archiving sets a chat aside. Work it is doing keeps going; Stop is separate. */
export const setArchived = companyMutation({
  anyArea: true,
  args: { conversationId: v.string(), archived: v.boolean() },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    await ctx.db.patch(conversation._id, args.archived ? { shelf: "archived", archivedAt: Date.now(), pinnedAt: undefined } : { shelf: "active", archivedAt: undefined });
    return { stillWorking: isLive(await latestRun(ctx, conversation)) };
  },
});

/**
 * Deletes a chat's words for good. The receipts of what it did to the business stay (chatActionSteps),
 * and drafts it made stay with their own history. A chat still answering must be stopped first: deleting
 * never cancels work behind the person's back.
 */
export const remove = companyMutation({
  anyArea: true,
  args: { conversationId: v.string() },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    if (isLive(await latestRun(ctx, conversation))) throw userError("A response is still running in this chat. Stop it first; deleting does not cancel work on its own.");
    const waiting = await ctx.db
      .query("chatActionSteps")
      .withIndex("by_company_conversation_created", (q) => q.eq("companyId", ctx.companyId).eq("conversationId", conversation._id))
      .take(500);
    for (const step of waiting.filter((row) => row.status === "awaiting_approval")) await ctx.db.patch(step._id, { status: "cancelled", summary: "The chat was deleted before this was approved. Nothing was done.", completedAt: Date.now() });
    await ctx.db.patch(conversation._id, { shelf: "deleted", deletedAt: Date.now(), title: "Deleted chat", titleSource: "generated", searchText: "", pinnedAt: undefined, state: "idle" });
    await ctx.scheduler.runAfter(0, internal.chatRuns.purgeMessages, { conversationId: conversation._id });
    return null;
  },
});

// ── Files ────────────────────────────────────────────────────────────────────────────────────────

export const uploadUrl = companyMutation({
  anyArea: true,
  args: {},
  handler: async (ctx) => {
    if (!(await allow(ctx, `chat.upload:${ctx.member._id}`, 30, SEND_WINDOW_MS))) throw userError("Too many uploads in a few minutes. Wait a moment.", "limit");
    return ctx.storage.generateUploadUrl();
  },
});

/** Claims an uploaded file for this member in this company. Only they can attach it. */
export const registerUpload = companyMutation({
  anyArea: true,
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("chatUploads")
      .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
      .unique();
    if (existing) {
      if (existing.memberId !== ctx.member._id || existing.companyId !== ctx.companyId) notFound();
      return null;
    }
    // Only a file just uploaded that no record keeps: never another company's (or the Owner's) file taken by its id,
    // read through Chat and deleted with the chat (platform review P4-062, as P3-022/P4-034).
    const meta = await freshUpload(ctx, args.storageId);
    if (!meta) notFound();
    if (meta.size > PDF_MAX_BYTES) {
      await ctx.storage.delete(args.storageId);
      throw userError("The file is larger than 10 MB.");
    }
    await requireAdmitted(ctx, { storageId: args.storageId, policy: "any_attachment", source: "chat.upload", companyId: ctx.companyId, fromLink: false });
    await ctx.db.insert("chatUploads", { companyId: ctx.companyId, memberId: ctx.member._id, storageId: args.storageId, createdAt: Date.now() });
    return null;
  },
});

// ── Usage ────────────────────────────────────────────────────────────────────────────────────────

// ── Models ───────────────────────────────────────────────────────────────────────────────────────

/** The models this person may choose, and why any is not available. Never a key, a provider's raw ID or a price. */
export const models = companyQuery({
  args: {},
  handler: async (ctx) => {
    const off = await staffOffModels(ctx);
    const chat = await settingFor(ctx, "chat");
    return {
      defaultKey: DEFAULT_CHAT_MODEL,
      options: CHAT_MODELS.map((option) => {
        const state = chatModelState(option, ctx.company, off, chat);
        return { key: option.key, label: option.label, maker: option.maker, makerName: MAKER_NAMES[option.maker], cost: option.cost, bestFor: option.bestFor, available: state.available, why: state.available ? null : state.why };
      }),
    };
  },
});

/** Change the model for the rest of this chat. The next answer uses it; earlier answers are unchanged. */
export const setModel = companyMutation({
  anyArea: true,
  args: { conversationId: v.string(), model: v.string() },
  handler: async (ctx, args) => {
    const conversation = await ownConversation(ctx, ctx.companyId, ctx.member._id, args.conversationId);
    const model = await checkedModel(ctx, args.model);
    await ctx.db.patch(conversation._id, { modelKey: model.key === DEFAULT_CHAT_MODEL ? undefined : model.key });
    return null;
  },
});

/** What this person could ask first, written from the company's records as they are now (lib/chat/openers.ts). */
export const openers = companyQuery({
  args: { who: v.union(v.literal(SELESTIAL), agentValidator), topic: v.optional(literals(TOPICS)), asOf: v.number() },
  handler: (ctx, args): Promise<string[]> => openersFor(ctx, args),
});

export const usage = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const row = await usageRow(ctx, ctx.companyId, monthOf(now));
    const date = new Date(now);
    return { month: monthOf(now), plan: verifiedPlan(ctx.company), answers: row?.runs ?? 0, cap: monthlyRunAllowance(), tokens: row ? row.inputTokens + row.outputTokens : 0, resetsAt: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) };
  },
});

// Company knowledge moved to its own workspace (convex/knowledgeBase.ts): Chat drafts entries with
// propose_company_knowledge and reads approved ones with search_company_knowledge.
