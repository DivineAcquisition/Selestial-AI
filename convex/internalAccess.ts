/**
 * Internal Administration › Demo Access (docs/environments/03-access.md): who may use this internal backend (the demo
 * or the sandbox), in which role, and the record of every change.
 *
 * Every function here exists only on the demo and the sandbox (lib/builders.ts internalEnvQuery): on production and
 * every other backend it is "Not found.". It never sends anything: an invitation email is sent by the internal site's
 * own server, through that environment's own sign-in service, after a Founder presses Send
 * (src/app/app/internal-access-actions.ts). That server asks invitationFor first, as the Founder, so the backend
 * decides again who may be invited.
 */
import { v } from "convex/values";

import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internalEnvMutation, internalEnvQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { bootstrapFounders, internalGate } from "./lib/presenter/internalGate";
import { CAPABILITIES, hasCapability, internalRoleValidator, ROLE_CAPABILITIES, ROLE_WORDS, roleAllowedOn, type InternalRole } from "./lib/presenter/roles";

/** lastActiveAt moves at most this often, so a busy session is not a stream of writes. */
const TOUCH_EVERY_MS = 5 * 60_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The gate, for actions (which cannot read the database themselves). Internal: never callable from a browser. */
export const gateFor = internalQuery({
  args: { email: v.string(), emailVerified: v.boolean() },
  handler: async (ctx, args) => internalGate(ctx.db, args),
});

export async function audit(ctx: MutationCtx, entry: { actor: string; action: string; target?: string; detail?: string }) {
  await ctx.db.insert("internalAudit", { at: Date.now(), ...entry });
}

/** Who I am here: the environment, my role and what it lets me do. The studio reads this to decide what to show. */
export const me = internalEnvQuery({
  args: {},
  capability: "present",
  handler: async (ctx) => ({
    kind: ctx.kind,
    email: ctx.email,
    role: ctx.role,
    roleName: ROLE_WORDS[ctx.role].name,
    bootstrap: ctx.bootstrap,
    capabilities: CAPABILITIES.filter((capability) => hasCapability(ctx.role, capability)),
  }),
});

/** Marks the person active on first sign-in and keeps "last active" roughly current. */
export const touch = internalEnvMutation({
  args: {},
  capability: "present",
  handler: async (ctx) => {
    if (ctx.bootstrap) return null;
    const row = await rowFor(ctx, ctx.email);
    if (!row) return null;
    const now = Date.now();
    if (row.status === "invited") {
      await ctx.db.patch(row._id, { status: "active", userId: ctx.userId, firstSignInAt: now, lastActiveAt: now, updatedAt: now });
      await audit(ctx, { actor: ctx.email, action: "first_sign_in", target: ctx.email, detail: ROLE_WORDS[row.role].name });
      return null;
    }
    if (!row.lastActiveAt || now - row.lastActiveAt > TOUCH_EVERY_MS) await ctx.db.patch(row._id, { lastActiveAt: now, ...(row.userId ? {} : { userId: ctx.userId }) });
    return null;
  },
});

async function rowFor(ctx: { db: QueryCtx["db"] }, email: string): Promise<Doc<"internalAccess"> | null> {
  return ctx.db
    .query("internalAccess")
    .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
    .unique();
}

/** Everyone with access here, bootstrap Founders first. Founders only. */
export const list = internalEnvQuery({
  args: {},
  capability: "manage_access",
  handler: async (ctx) => {
    const rows = await ctx.db.query("internalAccess").take(500);
    const runs = ctx.kind === "demo" ? await Promise.all(rows.map((row) => (row.userId ? latestRunOf(ctx.db, row.userId) : null))) : rows.map(() => null);
    return {
      kind: ctx.kind,
      bootstrap: bootstrapFounders(ctx.kind).map((email) => ({ email, role: "founder" as const, source: ctx.kind === "demo" ? "DEMO_PRESENTERS" : "SANDBOX_FOUNDERS" })),
      people: rows
        .filter((row) => row.status !== "revoked")
        .sort((a, b) => b.invitedAt - a.invitedAt)
        .map((row, index) => ({
          id: row._id,
          email: row.email,
          name: row.name ?? null,
          role: row.role,
          roleName: ROLE_WORDS[row.role].name,
          allowedHere: roleAllowedOn(row.role, ctx.kind),
          status: row.status,
          invitedAt: row.invitedAt,
          invitedBy: row.invitedBy,
          invitation: row.invitation ?? null,
          lastActiveAt: row.lastActiveAt ?? null,
          workspace: runs[index] ? { status: runs[index]!.status, builtAt: runs[index]!.readyAt ?? runs[index]!.createdAt } : null,
        })),
      roles: (Object.keys(ROLE_WORDS) as InternalRole[]).map((role) => ({ role, ...ROLE_WORDS[role], allowedHere: roleAllowedOn(role, ctx.kind), capabilities: ROLE_CAPABILITIES[role] })),
    };
  },
});

async function latestRunOf(db: QueryCtx["db"], userId: string): Promise<Doc<"presenterRuns"> | null> {
  const rows = await db
    .query("presenterRuns")
    .withIndex("by_presenter_created", (q) => q.eq("presenter", userId))
    .order("desc")
    .take(5);
  return rows.find((row) => row.status === "ready" || row.status === "seeding" || row.status === "failed") ?? null;
}

/**
 * Adds someone (or re-adds someone revoked) in a role this environment allows. Recording it lets them in once they
 * sign up with that address in this environment's sign-in service; the invitation email is a separate step.
 */
export const invite = internalEnvMutation({
  args: { email: v.string(), role: internalRoleValidator, name: v.optional(v.string()) },
  capability: "manage_access",
  handler: async (ctx, args): Promise<{ accessId: Id<"internalAccess"> }> => {
    const email = args.email.trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 200) throw userError("Enter a valid email address.");
    if (!roleAllowedOn(args.role, ctx.kind)) throw userError(`${ROLE_WORDS[args.role].name} is not a role on the ${ctx.kind}. ${ROLE_WORDS[args.role].summary}`);
    if (bootstrapFounders(ctx.kind).includes(email)) throw userError("That address is already a Founder through this backend's settings.");
    const name = args.name?.trim().slice(0, 120) || undefined;
    const now = Date.now();
    const existing = await rowFor(ctx, email);
    if (existing && existing.status !== "revoked") throw userError(`${email} already has access (${existing.status}). Change their role or status instead.`);
    const accessId = existing
      ? (await ctx.db.patch(existing._id, { role: args.role, status: "invited", name, invitedBy: ctx.email, invitedAt: now, invitation: undefined, revokedAt: undefined, suspendedAt: undefined, updatedAt: now }), existing._id)
      : await ctx.db.insert("internalAccess", { email, role: args.role, status: "invited", ...(name ? { name } : {}), invitedBy: ctx.email, invitedAt: now, updatedAt: now });
    await audit(ctx, { actor: ctx.email, action: "invited", target: email, detail: ROLE_WORDS[args.role].name });
    return { accessId };
  },
});

/**
 * What the internal site's server needs to send one invitation: the address and role, only while the person is
 * invited and has not signed in. Asked as the Founder, so it is the backend that decides.
 */
export const invitationFor = internalEnvQuery({
  args: { accessId: v.id("internalAccess") },
  capability: "manage_access",
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.accessId);
    if (!row) notFound();
    if (row.status !== "invited") throw userError(row.status === "active" ? "They have already signed in; no invitation is needed." : `Their access is ${row.status}. Restore it first.`);
    return { email: row.email, role: row.role, kind: ctx.kind, sends: row.invitation?.sends ?? 0 };
  },
});

export const recordInvitation = internalEnvMutation({
  args: { accessId: v.id("internalAccess"), invitationId: v.string() },
  capability: "manage_access",
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.accessId);
    if (!row || row.status !== "invited") notFound();
    const now = Date.now();
    await ctx.db.patch(row._id, { invitation: { id: args.invitationId.slice(0, 120), sentAt: now, sends: (row.invitation?.sends ?? 0) + 1 }, updatedAt: now });
    await audit(ctx, { actor: ctx.email, action: row.invitation ? "invitation_resent" : "invitation_sent", target: row.email });
    return null;
  },
});

async function editable(ctx: MutationCtx & { email: string }, accessId: Id<"internalAccess">): Promise<Doc<"internalAccess">> {
  const row = await ctx.db.get(accessId);
  if (!row) notFound();
  if (row.email === ctx.email) throw userError("You cannot change your own access. Ask another Founder.");
  return row;
}

export const setRole = internalEnvMutation({
  args: { accessId: v.id("internalAccess"), role: internalRoleValidator },
  capability: "manage_access",
  handler: async (ctx, args) => {
    const row = await editable(ctx, args.accessId);
    if (row.status === "revoked") throw userError("Their access was revoked. Invite them again instead.");
    await ctx.db.patch(row._id, { role: args.role, updatedAt: Date.now() });
    await audit(ctx, { actor: ctx.email, action: "role_changed", target: row.email, detail: `${ROLE_WORDS[row.role].name} → ${ROLE_WORDS[args.role].name}` });
    return null;
  },
});

/** Suspend (paused; their workspace is kept) or restore, or revoke for good. Takes effect on their next request. */
export const setStatus = internalEnvMutation({
  args: { accessId: v.id("internalAccess"), status: v.union(v.literal("suspended"), v.literal("restored"), v.literal("revoked")) },
  capability: "manage_access",
  handler: async (ctx, args) => {
    const row = await editable(ctx, args.accessId);
    const now = Date.now();
    if (args.status === "suspended") {
      if (row.status === "revoked") throw userError("Their access was already revoked.");
      await ctx.db.patch(row._id, { status: "suspended", suspendedAt: now, updatedAt: now });
    } else if (args.status === "restored") {
      if (row.status !== "suspended") throw userError("Only suspended access can be restored.");
      await ctx.db.patch(row._id, { status: row.firstSignInAt ? "active" : "invited", suspendedAt: undefined, updatedAt: now });
    } else {
      await ctx.db.patch(row._id, { status: "revoked", revokedAt: now, updatedAt: now });
    }
    await audit(ctx, { actor: ctx.email, action: args.status, target: row.email });
    return { email: row.email, invitationId: row.invitation?.id ?? null, signedIn: Boolean(row.firstSignInAt) };
  },
});

/** The audit history, newest first. */
export const history = internalEnvQuery({
  args: { limit: v.optional(v.number()) },
  capability: "view_audit",
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("internalAudit")
      .withIndex("by_at")
      .order("desc")
      .take(Math.min(Math.max(1, Math.floor(args.limit ?? 100)), 300));
    return rows.map((row) => ({ id: row._id, at: row.at, actor: row.actor, action: row.action, target: row.target ?? null, detail: row.detail ?? null }));
  },
});

/** For other internal functions to record what they did (resets, live-AI changes). */
export const record = internalMutation({
  args: { actor: v.string(), action: v.string(), target: v.optional(v.string()), detail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await audit(ctx, args);
    return null;
  },
});
