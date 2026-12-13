/**
 * The Selestial API, version 1 (docs/developer/00-architecture.md; the contract is convex/lib/developer/contract.ts).
 *
 * One HTTP route (/v1/…) hands each request to one internal mutation, `handle`, which does everything in a single
 * transaction: check the key and everything it depends on, count the request against its limits, find or keep the
 * answer for its Idempotency-Key, carry out the operation through the app's own intake, queue any webhook events,
 * and log the request. Either all of that happens or none of it does, so a retry after a failure is always safe,
 * and two copies of the same request racing each other settle into one record.
 *
 * Only the hash of the key's secret reaches the mutation. Nothing logs a body, a header or a credential.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, type ActionCtx, type MutationCtx } from "./_generated/server";
import type { ApiAnswer, ApiCall } from "./lib/builders";
import { authorize, scopeRefusal, type Authorized } from "./lib/developer/access";
import { planIncludesAgent } from "./lib/billing/catalog";
import {
  agentOf,
  bearerFrom,
  DEFAULT_LIMITS,
  errorBody,
  ERRORS,
  IDEMPOTENCY_HOURS,
  matchRoute,
  parseKey,
  ROUTES,
  SCOPE_INFO,
  validateApplication,
  validateInquiry,
  validateList,
  validIdempotencyKey,
  type ErrorCode,
  type Operation,
} from "./lib/developer/contract";
import { recordByExternalId, submitApplication, submitInquiry } from "./lib/developer/intake";
import { hashSecret } from "./lib/developer/keys";
import { dayRemaining, MINUTE, nextUtcMidnight, take, countDay, type Window } from "./lib/developer/limits";
import { currentStatus, openRoles, recordView } from "./lib/developer/records";
import { modeValidator } from "./lib/developer/schema";
import { sha256 } from "./lib/agreements/hash";
import { noteSecuritySignal } from "./lib/security/record";

const HOUR = 60 * MINUTE;
/** How often "last used" is written, so a busy key does not make every request contend on one row. */
const USE_MARK_EVERY = MINUTE;

const json = (status: number, body: unknown, headers?: Record<string, string>): ApiAnswer => ({ status, body: JSON.stringify(body), ...(headers ? { headers } : {}) });

function refuse(code: ErrorCode, requestId: string, extra: { message?: string; param?: string; headers?: Record<string, string> } = {}): ApiAnswer {
  return json(ERRORS[code].status, errorBody(code, requestId, extra), extra.headers);
}

function rateHeaders(window: Window, now: number): Record<string, string> {
  return { "RateLimit-Limit": String(window.limit), "RateLimit-Remaining": String(window.remaining), "RateLimit-Reset": String(Math.max(0, Math.ceil((window.resetAt - now) / 1000))) };
}

/**
 * The HTTP entry (registered in convex/http.ts through `apiRoute`): route, credential parsing and hashing; then
 * one transaction does the rest.
 */
export async function apiHandler(ctx: ActionCtx, call: ApiCall): Promise<ApiAnswer> {
  const matched = matchRoute(call.method, call.pathname);
  if ("error" in matched) return refuse(matched.error, call.requestId);
  const bearer = bearerFrom(call.authorization);
  if (!bearer) return refuse("missing_credentials", call.requestId);
  const key = parseKey(bearer);
  if (!key) {
    // Not even shaped like a key: counted per hour for the staff Security view, never what was sent.
    await ctx.runMutation(internal.securityEvents.note, { signal: "access.api_key_refused", detail: "invalid_credentials", countBy: "malformed" }).catch(() => undefined);
    return refuse("invalid_credentials", call.requestId);
  }
  const input = {
    requestId: call.requestId,
    operation: matched.route.operation,
    recordId: matched.id ?? undefined,
    search: call.search.toString(),
    keyId: key.keyId,
    secretHash: hashSecret(key.secret),
    mode: key.mode,
    idempotencyKey: call.idempotencyKey ?? undefined,
    contentType: call.contentType ?? undefined,
    body: call.body ?? undefined,
    tooLarge: call.tooLarge,
  };
  try {
    return await ctx.runMutation(internal.developerApi.handle, input);
  } catch {
    // Nothing of the request was kept: the transaction rolled back. The failure is still noted for the owner.
    await ctx.runMutation(internal.developerApi.noteFailure, { requestId: call.requestId, operation: matched.route.operation, keyId: key.keyId, secretHash: input.secretHash, mode: key.mode }).catch(() => undefined);
    return refuse("internal_error", call.requestId);
  }
}

const handleArgs = {
  requestId: v.string(),
  operation: v.string(),
  recordId: v.optional(v.string()),
  search: v.string(),
  keyId: v.string(),
  secretHash: v.string(),
  mode: modeValidator,
  idempotencyKey: v.optional(v.string()),
  contentType: v.optional(v.string()),
  body: v.optional(v.string()),
  tooLarge: v.boolean(),
};

type Logged = { status: number; code?: string; recordId?: string };

async function logRequest(ctx: MutationCtx, input: { key: Doc<"apiKeys">; route: (typeof ROUTES)[number]; requestId: string; now: number } & Logged) {
  await ctx.db.insert("apiRequests", {
    companyId: input.key.companyId,
    connectionId: input.key.connectionId,
    apiKeyId: input.key._id,
    mode: input.key.mode,
    requestId: input.requestId,
    method: input.route.method,
    route: input.route.path,
    operation: input.route.operation,
    status: input.status,
    ...(input.code ? { code: input.code } : {}),
    ...(input.recordId ? { recordId: input.recordId } : {}),
    at: input.now,
  });
}

async function markUsed(ctx: MutationCtx, auth: Authorized, now: number) {
  if ((auth.key.lastUsedAt ?? 0) < now - USE_MARK_EVERY) await ctx.db.patch(auth.key._id, { lastUsedAt: now });
  if ((auth.connection.lastUsedAt ?? 0) < now - USE_MARK_EVERY) await ctx.db.patch(auth.connection._id, { lastUsedAt: now });
}

export const handle = internalMutation({
  args: handleArgs,
  handler: async (ctx, args): Promise<ApiAnswer> => {
    const now = Date.now();
    const route = ROUTES.find((row) => row.operation === args.operation);
    if (!route) return refuse("route_not_found", args.requestId);
    const authorized = await authorize(ctx, { keyId: args.keyId, secretHash: args.secretHash, mode: args.mode }, now);
    if (!authorized.ok) {
      // Logged only for a key that is really this company's, so the owner can see a revoked key still being tried.
      if (authorized.key) await logRequest(ctx, { key: authorized.key, route, requestId: args.requestId, now, status: ERRORS[authorized.code].status, code: authorized.code });
      // Counted per key and hour for the staff Security view; an unknown key counts under "unknown", never by what was sent.
      await noteSecuritySignal(ctx, { signal: "access.api_key_refused", ...(authorized.key ? { companyId: authorized.key.companyId, subject: { table: "apiKeys", id: authorized.key._id } } : {}), detail: authorized.code, countBy: `${authorized.key?._id ?? "unknown"}:${authorized.code}` });
      return refuse(authorized.code, args.requestId, { message: authorized.message });
    }
    const auth = authorized.auth;
    await markUsed(ctx, auth, now);
    const finish = async (answer: ApiAnswer, logged: Logged & { recordId?: string }): Promise<ApiAnswer> => {
      await logRequest(ctx, { key: auth.key, route, requestId: args.requestId, now, ...logged });
      return answer;
    };

    const perKey = await take(ctx, `api:key:${auth.key._id}`, auth.limits.requestsPerMinute, MINUTE, now);
    let headers = rateHeaders(perKey, now);
    if (!perKey.ok) return finish(refuse("rate_limited", args.requestId, { headers: { ...headers, "Retry-After": headers["RateLimit-Reset"] } }), { status: 429, code: "rate_limited" });
    if (route.write) {
      const writes = await take(ctx, `api:writes:${auth.connection._id}`, auth.limits.writesPerMinute, MINUTE, now);
      if (!writes.ok) {
        headers = rateHeaders(writes, now);
        return finish(refuse("rate_limited", args.requestId, { message: `This connection may send at most ${writes.limit} submissions a minute. Wait for the time in the Retry-After header.`, headers: { ...headers, "Retry-After": headers["RateLimit-Reset"] } }), { status: 429, code: "rate_limited" });
      }
    }
    const refusal = scopeRefusal(auth, route.scopes);
    if (refusal) {
      await noteSecuritySignal(ctx, { signal: "access.api_scope_refused", companyId: auth.key.companyId, subject: { table: "apiKeys", id: auth.key._id }, detail: `${refusal.code} · ${route.operation}`, countBy: `${auth.key._id}:${route.operation}` });
      return finish(refuse(refusal.code, args.requestId, { message: refusal.message, headers }), { status: ERRORS[refusal.code].status, code: refusal.code });
    }
    const agent = agentOf(route.operation);
    if (agent && !planIncludesAgent(auth.plan, agent)) return finish(refuse("plan_not_included", args.requestId, { headers }), { status: 403, code: "plan_not_included" });

    const result = route.write ? await write(ctx, auth, route.operation, args, now) : await read(ctx, auth, route.operation, args);
    const answer = { ...result.answer, headers: { ...headers, ...(result.answer.headers ?? {}) } };
    return finish(answer, { status: answer.status, code: result.code, recordId: result.recordId });
  },
});

type Outcome = { answer: ApiAnswer; code?: string; recordId?: string };

function failed(code: ErrorCode, requestId: string, extra: { message?: string; param?: string; headers?: Record<string, string> } = {}): Outcome {
  return { answer: refuse(code, requestId, extra), code };
}

async function write(ctx: MutationCtx, auth: Authorized, operation: Operation, args: { requestId: string; idempotencyKey?: string; contentType?: string; body?: string; tooLarge: boolean }, now: number): Promise<Outcome> {
  if (args.tooLarge) return failed("body_too_large", args.requestId);
  if (!/^application\/json\b/i.test(args.contentType ?? "")) return failed("unsupported_media_type", args.requestId);
  if (!args.idempotencyKey) return failed("missing_idempotency_key", args.requestId);
  if (!validIdempotencyKey(args.idempotencyKey)) return failed("invalid_idempotency_key", args.requestId);
  const body = args.body ?? "";
  const requestHash = sha256(`${operation}\n${body}`);
  const kept = await ctx.db
    .query("apiIdempotency")
    .withIndex("by_connection_key", (q) => q.eq("connectionId", auth.connection._id).eq("mode", auth.mode).eq("key", args.idempotencyKey!))
    .first();
  if (kept && kept.expiresAt > now) {
    if (kept.requestHash !== requestHash) return failed("idempotency_key_reused", args.requestId);
    return { answer: { status: kept.status, body: kept.body, headers: { "Idempotent-Replayed": "true" } }, code: "replayed" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return failed("invalid_json", args.requestId);
  }
  const valid = operation === "inquiries.create" ? validateInquiry(parsed, now) : validateApplication(parsed, now);
  if (!valid.ok) return failed(valid.code, args.requestId, { message: valid.message, param: valid.param });
  if (valid.value.consent?.length && !auth.scopes.includes("consent:write")) {
    return failed("insufficient_scope", args.requestId, { message: "Sending consent needs the consent:write scope. Without it, send the request without the consent field.", param: "consent" });
  }
  const type = operation === "inquiries.create" ? "inquiry" : "application";
  const keep = async (status: number, responseBody: unknown, recordId: string): Promise<Outcome> => {
    const text = JSON.stringify(responseBody);
    if (kept) await ctx.db.delete(kept._id);
    await ctx.db.insert("apiIdempotency", { companyId: auth.company._id, connectionId: auth.connection._id, mode: auth.mode, key: args.idempotencyKey!, requestHash, status, body: text, createdAt: now, expiresAt: now + IDEMPOTENCY_HOURS * HOUR });
    return { answer: { status, body: text }, recordId };
  };
  // The same external_id from the same connection is the same submission: answered with the record it made.
  const earlier = await recordByExternalId(ctx, auth, type, valid.value.external_id);
  if (earlier) return keep(202, { ...recordView(earlier, await currentStatus(ctx, earlier)), duplicate: true }, earlier.publicId);
  const dayLimit = auth.mode === "live" ? auth.limits.liveWritesPerDay : auth.limits.testWritesPerDay;
  if ((await dayRemaining(ctx, auth.company._id, auth.mode, dayLimit, now)) <= 0) {
    const wait = String(Math.ceil((nextUtcMidnight(now) - now) / 1000));
    return failed("rate_limited", args.requestId, { message: `The company's limit of ${dayLimit} ${auth.mode === "test" ? "test " : ""}submissions a day was reached. It resets at midnight UTC.`, headers: { "Retry-After": wait } });
  }
  if (operation === "inquiries.create") {
    const submitted = await submitInquiry(ctx, auth, valid.value as Parameters<typeof submitInquiry>[2], { requestId: args.requestId, idempotencyKey: args.idempotencyKey, now });
    if (!submitted.body.duplicate) await countDay(ctx, auth.company._id, auth.mode, now);
    return keep(202, submitted.body, submitted.record.publicId);
  }
  const submitted = await submitApplication(ctx, auth, valid.value as Parameters<typeof submitApplication>[2], { requestId: args.requestId, now });
  if ("refused" in submitted) return failed(submitted.refused, args.requestId, submitted.refused === "role_not_open" ? { param: "role_id" } : {});
  await countDay(ctx, auth.company._id, auth.mode, now);
  return keep(202, submitted.body, submitted.record.publicId);
}

async function read(ctx: MutationCtx, auth: Authorized, operation: Operation, args: { requestId: string; recordId?: string; search: string }): Promise<Outcome> {
  const params = new URLSearchParams(args.search);
  if (operation === "connection.get") {
    if ([...params.keys()].length) return failed("invalid_query", args.requestId, { message: "This endpoint takes no parameters." });
    return { answer: json(200, await connectionView(ctx, auth)) };
  }
  if (operation === "roles.list") {
    if ([...params.keys()].length) return failed("invalid_query", args.requestId, { message: "This endpoint takes no parameters." });
    const roles = await openRoles(ctx, auth.company._id);
    return { answer: json(200, { object: "list", data: roles.map(({ id, need }) => ({ object: "role", id, title: need.title, location: need.location || null, engagement: need.engagement, status: "open" })), has_more: false, next_starting_after: null }) };
  }
  const type = operation.startsWith("inquiries.") ? "inquiry" : "application";
  const prefix = type === "inquiry" ? "inq" : "app";
  if (operation.endsWith(".get")) {
    if ([...params.keys()].length) return failed("invalid_query", args.requestId, { message: "This endpoint takes no parameters." });
    const record = args.recordId ? await ownRecord(ctx, auth, type, args.recordId) : null;
    if (!record) return failed("not_found", args.requestId);
    return { answer: json(200, recordView(record, await currentStatus(ctx, record))), recordId: record.publicId };
  }
  const list = validateList(params, prefix);
  if (!list.ok) return failed(list.code, args.requestId, { message: list.message, param: list.param });
  if (list.value.externalId) {
    const found = await recordByExternalId(ctx, auth, type, list.value.externalId);
    return { answer: json(200, { object: "list", data: found ? [recordView(found, await currentStatus(ctx, found))] : [], has_more: false, next_starting_after: null }) };
  }
  let after: Doc<"apiRecords"> | null = null;
  if (list.value.startingAfter) {
    after = await ownRecord(ctx, auth, type, list.value.startingAfter);
    if (!after) return failed("invalid_query", args.requestId, { message: "starting_after names no record of this connection.", param: "starting_after" });
  }
  const page: Doc<"apiRecords">[] = [];
  const rows = ctx.db
    .query("apiRecords")
    .withIndex("by_connection_type_created", (q) => {
      const base = q.eq("connectionId", auth.connection._id).eq("mode", auth.mode).eq("type", type);
      return after ? base.lte("createdAt", after.createdAt) : base;
    })
    .order("desc");
  for await (const row of rows) {
    // Within the same millisecond, the index orders by insertion: skip the cursor and everything before it.
    if (after && (row.createdAt > after.createdAt || (row.createdAt === after.createdAt && row._creationTime >= after._creationTime))) continue;
    page.push(row);
    if (page.length > list.value.limit) break;
  }
  const hasMore = page.length > list.value.limit;
  const shown = page.slice(0, list.value.limit);
  const data = [];
  for (const record of shown) data.push(recordView(record, await currentStatus(ctx, record)));
  return { answer: json(200, { object: "list", data, has_more: hasMore, next_starting_after: hasMore ? shown[shown.length - 1].publicId : null }) };
}

/** A record by its API id, only if this connection sent it with a key of the same mode. */
async function ownRecord(ctx: MutationCtx, auth: Authorized, type: "inquiry" | "application", id: string): Promise<Doc<"apiRecords"> | null> {
  const record = await ctx.db
    .query("apiRecords")
    .withIndex("by_publicId", (q) => q.eq("publicId", id))
    .unique();
  if (!record || record.connectionId !== auth.connection._id || record.companyId !== auth.company._id || record.mode !== auth.mode || record.type !== type) return null;
  return record;
}

async function connectionView(ctx: MutationCtx, auth: Authorized) {
  const dayLimit = auth.mode === "live" ? auth.limits.liveWritesPerDay : auth.limits.testWritesPerDay;
  return {
    object: "connection",
    name: auth.connection.name,
    kind: auth.connection.kind,
    partner: auth.partner ? { name: auth.partner.name } : null,
    company: { name: auth.company.name },
    livemode: auth.mode === "live",
    key: { id: `sel_${auth.mode}_${auth.key.keyId}`, label: auth.key.label, expires_at: auth.key.expiresAt ? new Date(auth.key.expiresAt).toISOString() : null },
    scopes: auth.scopes,
    scopes_outside_plan: auth.outsidePlan,
    scope_descriptions: Object.fromEntries(auth.scopes.map((scope) => [scope, SCOPE_INFO[scope].developer])),
    plan_covers: { inquiries: planIncludesAgent(auth.plan, "sales"), applications: planIncludesAgent(auth.plan, "recruiter") },
    limits: {
      requests_per_minute: auth.limits.requestsPerMinute,
      submissions_per_minute: auth.limits.writesPerMinute,
      submissions_per_day: dayLimit,
      submissions_remaining_today: await dayRemaining(ctx, auth.company._id, auth.mode, dayLimit, Date.now()),
      webhook_endpoints: DEFAULT_LIMITS.endpointsPerConnection,
    },
  };
}

/** A request whose transaction failed: noted for the owner's log, without anything from the request. */
export const noteFailure = internalMutation({
  args: { requestId: v.string(), operation: v.string(), keyId: v.string(), secretHash: v.string(), mode: modeValidator },
  handler: async (ctx, args) => {
    const route = ROUTES.find((row) => row.operation === args.operation);
    if (!route) return null;
    const authorized = await authorize(ctx, { keyId: args.keyId, secretHash: args.secretHash, mode: args.mode }, Date.now());
    const key = authorized.ok ? authorized.auth.key : authorized.key;
    if (key) await logRequest(ctx, { key, route, requestId: args.requestId, now: Date.now(), status: 500, code: "internal_error" });
    return null;
  },
});
