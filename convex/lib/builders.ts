/*
 * The only file that may register a public query, mutation or action. convex/guard.test.ts fails the
 * build if any other file does.
 *
 * The registration casts are a TypeScript limit, not a validator: Convex's builders cannot infer a spread
 * of caller-supplied validators. Each builder states its exact registered type instead, so the generated
 * `api` keeps every argument and return type. The validators still run.
 */
import type { PublicHttpAction, RegisteredAction, RegisteredMutation, RegisteredQuery, UserIdentity } from "convex/server";
import { v, type ObjectType, type PropertyValidators } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { action as rawAction, httpAction, mutation as rawMutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "../_generated/server";
import { requireIdentity, requireMember } from "./access";
import { linkForToken, linkState, noteLinkAction, type LinkAction, type LinkState } from "./dispatch/links";
import { notAllowed, notFound, userError } from "./errors";
import { operationVerdict, planEnded, planRequired, verifiedPlan } from "./billing/access";
import { isFullPlan } from "./billing/catalog";
import type { Requirement } from "./billing/entitledModules";
import { applicantLinkForToken, applicantLinkState, noteApplicantAction, type ApplicantAction, type ApplicantLinkPurpose } from "./recruiter/links";
import { invitationForToken } from "./invitations";
import { invoiceForToken } from "./finance/payLinks";
import { linkForProtectToken } from "./finance/protectLinks";
import { sessionForToken } from "./booking/tokens";
import { allow } from "./rateLimit";
import { publicId } from "./developer/keys";
import { movedTo } from "./environment";
import { DEMO_UNSAFE, forwardingFetch, internalEnvironment, isPresenter, presenterEnvironment, type PresenterEnvironment } from "./presenter/identity";
import { internalGate, type InternalGate } from "./presenter/internalGate";
import { hasCapability, type Capability as InternalCapability, type InternalRole } from "./presenter/roles";
import { linkForStatementToken } from "./finance/statementLinks";
import { linkAllows, notePortalAction, portalLinkForToken, portalLinkState, type PortalAction, type PortalLinkState } from "./cleaners/portal";
import { isManager, isOwner, roleOf, type Role } from "./roles";
import { memberMayUse, outsideAreaWords, refuseChange, type Area } from "./areas";
import { audited } from "./audit/record";
import { holds } from "./finance/authority";
import { placingDb, reachOf, Reach, readingDb, WHOLE_WORDS, writingDb } from "./branches/scope";
import { mayWorkflow, POWER_WORDS, type WorkflowPower } from "./workflows/powers";
import { publicIdFor, type LinkKind } from "./sales/links";
import { withFactorEvidence } from "./signInFactors";
import { manageBasisHolds, recordSupportChange, redactingDb, requireStaffSecondFactor, requireSupport, type StaffVerification, type SupportContext, type SupportUse } from "./support/access";
import { capabilitiesOf, needsRecentVerification, type Capability } from "./support/catalog";

/**
 * Every public mutation and action Selestial registers is built here, so this is where a backend whose presenter
 * demo settings are unsafe (convex/lib/presenter/identity.ts) refuses to change anything: member, link, portal,
 * booking and public form writes alike. Off the demo, and on a correctly configured demo, it changes nothing.
 */
function refuseWhenUnsafe() {
  if (presenterEnvironment().state === "unsafe") throw userError(DEMO_UNSAFE, "not_allowed");
}
const mutation = ((def: { args: unknown; handler: (ctx: MutationCtx, args: never) => unknown }) =>
  rawMutation({
    ...def,
    handler: async (ctx: MutationCtx, args: never) => {
      refuseWhenUnsafe();
      return def.handler(ctx, args);
    },
  } as never)) as unknown as typeof rawMutation;
const action = ((def: { args: unknown; handler: (ctx: ActionCtx, args: never) => unknown }) =>
  rawAction({
    ...def,
    handler: async (ctx: ActionCtx, args: never) => {
      refuseWhenUnsafe();
      return def.handler(ctx, args);
    },
  } as never)) as unknown as typeof rawAction;

type AnyValidators = Record<string, PropertyValidators[string]>;

/** The arguments a company function takes from callers: its own, plus the company. */
export type CompanyArgs<V extends AnyValidators> = ObjectType<V> & { companyId: Id<"companies">; supportSessionId?: Id<"supportSessions"> };

export type MemberAccess = {
  identity: UserIdentity;
  member: Doc<"members">;
  company: Doc<"companies">;
  companyId: Id<"companies">;
  role: Role;
  /**
   * Set when Selestial staff are working in the company through an Admin Support Session
   * (convex/lib/support/access.ts). `member` is then the company's Selestial Support member, so everything
   * done is recorded as Selestial Support, and this names the staff member and session.
   */
  support: SupportContext | null;
};

type QueryDef<V extends AnyValidators, R> = {
  args: V;
  /** Still answers while the company is locked for an unpaid plan (convex/billingLock.ts). Default: refused. */
  whileLocked?: boolean;
  /** Still answers while the company is being deleted (convex/companyDeletion.ts): the Owner's status only. Default: refused. */
  whileClosing?: boolean;
  /** The functional area (convex/lib/areas.ts). Set by areaBuilders for a whole module, not per function. */
  area?: Area;
  /** Opens this read to Supervisors (convex/lib/roles.ts). Without it they are refused: convex/supervisors.test.ts lists every one. */
  supervisor?: true;
  handler: (ctx: QueryCtx & MemberAccess, args: ObjectType<V>) => R;
};
type MutationDef<V extends AnyValidators, R> = {
  args: V;
  /** Still runs while the company is locked for an unpaid plan: paying, and nothing else. Default: refused. */
  whileLocked?: boolean;
  /**
   * Opens this write to Manage-mode support sessions, under one staff capability, with what the owner is
   * told it did. Without it, a support session can never make this change: the default is closed.
   */
  support?: SupportUse;
  /**
   * A full-platform write: refused for a company whose verified plan is Recruiter on its own (the Owner's decision
   * of December 1, 2026). Its records can still be read and exported; adding or changing them needs Operate.
   * A company with no plan yet is not refused here (its agents' own plan checks still apply).
   */
  fullPlan?: boolean;
  /**
   * The agent or plan feature this write belongs to (convex/lib/billing/entitledModules.ts). Set by entitledBuilders for a
   * whole module, not per function: the write is refused when the company's plan doesn't include it, whoever asks and
   * however (a screen, a script, a support session). Reads are never refused here, so records stay readable and exportable.
   */
  requires?: Requirement;
  /**
   * A write that only winds the agent's work down (close, withdraw, revoke, disconnect, archive): open on every plan, so a
   * company that no longer has the agent can still bring its records to rest.
   */
  windDown?: boolean;
  /** The functional area (convex/lib/areas.ts). Set by areaBuilders for a whole module, not per function. */
  area?: Area;
  /**
   * Open whatever areas the Owner gave this person (convex/lib/areas.ts): it is their own (notifications, chat, drafts, help), only
   * reads, or judges the area itself. Without it, a change in a module with no area needs day-to-day work. convex/areaAccess.test.ts lists every one.
   */
  anyArea?: true;
  /** Opens this change to Supervisors (convex/lib/roles.ts). Without it they are refused. */
  supervisor?: true;
  /** A change to the whole company's work, which someone limited to some branches can't make. */
  wholeCompany?: true;
  handler: (ctx: MutationCtx & MemberAccess, args: ObjectType<V>) => R;
};

export const RECRUITER_ONLY_WORDS = "This is part of Operate. On the Recruiter plan you can view and export these records; upgrade to Operate in Plan & Usage to add or change them.";

/** A Recruiter-only company asking for a full-platform write. Selestial Support is held to the same plan. */
function refuseOutsidePlan(company: Doc<"companies">, fullPlan: boolean | undefined) {
  if (!fullPlan) return;
  const plan = verifiedPlan(company);
  if (plan && !isFullPlan(plan)) throw userError(RECRUITER_ONLY_WORDS, "plan");
}

/**
 * A write to an agent's or a plan feature's own records, from a company whose plan leaves it out. The same answer as the
 * agent's own work (lib/billing/access.ts agentVerdict, featureVerdict): a paid plan never opens an unreleased agent, and
 * a company with no verified plan is refused wherever a plan is required (live billing) or its plan has ended. Selestial
 * Support is held to the same plan.
 */
async function refuseOutsideEntitlement(ctx: MutationCtx, company: Doc<"companies">, requires: Requirement | undefined, windDown: boolean | undefined) {
  if (!requires || windDown) return;
  const verdict = operationVerdict(company, requires, "edit");
  if (verdict.ok) return;
  // No verified plan yet, outside live billing: the sandbox and local development behave as before (lib/billing/access.ts agentMayAct).
  if (verdict.block === "plan" && !verifiedPlan(company) && !planRequired() && !(await planEnded(ctx, company))) return;
  throw userError(`${verdict.message} Records already here stay readable and exportable.`, "plan");
}

/**
 * The one branch a person chose to look at. A read is narrowed to it, and never widened; a change is not limited by it, but a
 * client, site or cleaner added while looking at a branch goes into that branch.
 */
const VIEW_ARG = { viewBranchId: v.optional(v.id("branches")) };

/** The records this read sees: the person's own limit first, then the branch they are looking at. */
function viewDb(ctx: QueryCtx, access: { member: Doc<"members">; companyId: Id<"companies"> }, viewBranchId: Id<"branches"> | undefined): QueryCtx["db"] {
  const limit = reachOf(ctx.db, access.member);
  const db = limit ? readingDb(ctx.db, limit) : ctx.db;
  return viewBranchId ? readingDb(db, new Reach(ctx.db, access.companyId, access.member._id, new Set([viewBranchId]), new Set(), "view")) : db;
}

/** Every company function also takes the support session it is called in, when it is. */
const SUPPORT_ARG = { supportSessionId: v.optional(v.id("supportSessions")) };

/**
 * A company locked for an unpaid plan opens nothing to its own people except what paying needs
 * (convex/billingLock.ts). Selestial Support sessions are not affected: staff may need to help.
 */
function refuseWhileLocked(company: Doc<"companies">, whileLocked: boolean | undefined) {
  if (company.billingLockedAt !== undefined && !whileLocked) {
    throw userError("This account is locked because the Selestial plan is unpaid. The Owner can pay to reopen it.", "billing_locked");
  }
}

/** A member whose areas leave this one out. Support sessions are held to their preview role instead. */
function refuseOutsideArea(member: Doc<"members">, role: Role, area: Area | undefined) {
  if (!memberMayUse(member, role, area)) throw userError(outsideAreaWords(area!), "not_allowed");
}

export const SUPERVISOR_WORDS = "This isn't part of a Supervisor's work. Ask the Owner or a Manager.";

/** A Supervisor reaches only what was opened to them by name, so a new function is closed until someone decides. */
function refuseSupervisor(role: Role, opened: true | undefined) {
  if (role === "supervisor" && !opened) throw userError(SUPERVISOR_WORDS, "not_allowed");
}

/** A company Selestial staff are deleting, or have deleted (convex/companyDeletion.ts). */
export function isClosing(company: Pick<Doc<"companies">, "closingAt" | "deletedAt">): boolean {
  return company.closingAt !== undefined || company.deletedAt !== undefined;
}

export const CLOSING_WORDS = "This company is being deleted at its Owner's request, so nothing in it can be opened or changed.";
export const GONE_WORDS = "This page is no longer available.";

/**
 * While a company is being deleted nothing acts for it: no member, no support session, no link. Writes are
 * always refused; a read only when it is the Owner's deletion status (`whileClosing`).
 */
function refuseWhileClosing(company: Doc<"companies">, allowed: boolean | undefined) {
  if (isClosing(company) && !allowed) throw userError(CLOSING_WORDS, "gone");
}

/** A link's company being deleted: the page says it is no longer available. */
function refuseGone(company: Doc<"companies"> | null | undefined) {
  if (company && isClosing(company)) throw userError(GONE_WORDS, "gone");
}

/** A read inside a company. Any active member, or Selestial staff in a support session for it. */
export function companyQuery<V extends AnyValidators, R>(def: QueryDef<V, R>): RegisteredQuery<"public", CompanyArgs<V>, R> {
  return query({
    args: { companyId: v.id("companies"), ...SUPPORT_ARG, ...VIEW_ARG, ...def.args },
    handler: async (ctx: QueryCtx, args: { companyId: Id<"companies">; supportSessionId?: Id<"supportSessions">; viewBranchId?: Id<"branches"> }) => {
      const { companyId, supportSessionId, viewBranchId, ...rest } = args;
      if (supportSessionId) {
        const { support, ...access } = await requireSupport(ctx, companyId, supportSessionId);
        refuseWhileClosing(access.company, false);
        // What the preview role would see, with customer words hidden unless revealed.
        const db = support.revealed ? ctx.db : redactingDb(ctx.db);
        return def.handler({ ...ctx, db, ...access, role: support.session.previewRole, support }, rest as ObjectType<V>);
      }
      const access = await requireMember(ctx, companyId);
      refuseWhileClosing(access.company, def.whileClosing);
      refuseWhileLocked(access.company, def.whileLocked);
      refuseSupervisor(roleOf(access.member.role), def.supervisor);
      refuseOutsideArea(access.member, roleOf(access.member.role), def.area);
      return def.handler({ ...ctx, db: viewDb(ctx, access, viewBranchId), ...access, role: roleOf(access.member.role), support: null }, rest as ObjectType<V>);
    },
  } as any) as RegisteredQuery<"public", CompanyArgs<V>, R>;
}

/** Everything a member's write passes before its handler, the same whether they pressed it on a screen or asked for it in chat. */
async function runAsMember<V extends AnyValidators, R>(def: MutationDef<V, R>, ctx: MutationCtx, access: Omit<MemberAccess, "role" | "support">, rest: Record<string, unknown>, viewBranchId?: Id<"branches">): Promise<R> {
  const { companyId } = access;
  // No write runs for a company being deleted, not even one allowed while locked.
  refuseWhileClosing(access.company, false);
  refuseWhileLocked(access.company, def.whileLocked);
  refuseOutsidePlan(access.company, def.fullPlan);
  refuseSupervisor(roleOf(access.member.role), def.supervisor);
  if (!def.anyArea) refuseChange(access.member, roleOf(access.member.role), def.area);
  const reach = reachOf(ctx.db, access.member);
  if (reach && def.wholeCompany) throw userError(WHOLE_WORDS, "not_allowed");
  await refuseOutsideEntitlement(ctx, access.company, def.requires, def.windDown);
  await reach?.checkArgs(rest);
  const db = reach ? { db: writingDb(ctx.db, reach) } : viewBranchId ? { db: await placingDb(ctx.db, companyId, viewBranchId) } : {};
  // Every change a person makes leaves a line saying who (lib/audit/record.ts).
  return audited(ctx, { companyId, memberId: access.member._id, via: access.identity.issuer === "chat" ? "chat" : "app" }, rest, () => def.handler({ ...ctx, ...db, ...access, role: roleOf(access.member.role), support: null }, rest as ObjectType<V>));
}

/** A member's write as chat runs it, kept on the registered function by `companyMutation`. */
export type AsMember = (ctx: MutationCtx, access: { member: Doc<"members">; company: Doc<"companies"> }, args: Record<string, unknown>) => Promise<unknown>;

/**
 * The screen's own write, for a member chat already knows (convex/chatScreens.ts): the same refusals and the same
 * handler. There is no sign-in to read there, so `identity` names the member and nothing that needs a fresh sign-in
 * may be opened this way.
 */
export function asMemberOf(registered: unknown): AsMember | null {
  return (registered as { asMember?: AsMember }).asMember ?? null;
}

/** A write inside a company. Any active member: Office works the queue, so day-to-day records are theirs too. */
export function companyMutation<V extends AnyValidators, R>(def: MutationDef<V, R>): RegisteredMutation<"public", CompanyArgs<V>, R> {
  const registered = mutation({
    args: { companyId: v.id("companies"), ...SUPPORT_ARG, ...VIEW_ARG, ...def.args },
    handler: async (ctx: MutationCtx, args: { companyId: Id<"companies">; supportSessionId?: Id<"supportSessions">; viewBranchId?: Id<"branches"> }) => {
      const { companyId, supportSessionId, viewBranchId, ...rest } = args;
      if (supportSessionId) {
        const { support, ...access } = await requireSupport(ctx, companyId, supportSessionId);
        refuseWhileClosing(access.company, false);
        if (support.session.mode !== "manage") throw userError("This support session is view only. Switch to Manage to make changes.", "not_allowed");
        if (!def.support) throw userError("A support session can't do this. The owner can, or it can be prepared for them.", "not_allowed");
        if (!support.capabilities.has(def.support.capability)) notAllowed();
        if (!(await manageBasisHolds(ctx, support.session, Date.now()))) throw userError("Manage access has ended: the owner's permission or the incident it was opened for is over. Switch back to View.", "not_allowed");
        refuseOutsidePlan(access.company, def.fullPlan);
        await refuseOutsideEntitlement(ctx, access.company, def.requires, def.windDown);
        // Support works as a Manager, never as the Owner: owner-only changes stay closed unless opened by name.
        const opened = def.support;
        return audited(ctx, { companyId, via: "support" }, rest, async () => {
          const result = await def.handler({ ...ctx, ...access, role: "manager", support }, rest as ObjectType<V>);
          await recordSupportChange(ctx, support, opened, rest);
          return result;
        });
      }
      return runAsMember(def, ctx, await requireMember(ctx, companyId), rest, viewBranchId);
    },
  } as any) as RegisteredMutation<"public", CompanyArgs<V>, R>;
  const asMember: AsMember = (ctx, { member, company }, args) => runAsMember(def, ctx, { identity: { subject: `chat:${member._id}`, issuer: "chat", tokenIdentifier: `chat|${member._id}`, email: member.email, name: member.name } as UserIdentity, member, company, companyId: company._id }, args);
  return Object.assign(registered, { asMember });
}

/**
 * Workflow functions, by what they let someone do (lib/workflows/powers.ts): a role's own powers, or the list the
 * Owner set for that member. Inside a support session the role is the preview role or Manager, as everywhere else.
 */
export function workflowBuilders(area?: Area) {
  const refuse = (ctx: MemberAccess, power: WorkflowPower) => {
    if (!mayWorkflow(ctx.member, ctx.role, power)) throw userError(POWER_WORDS[power].refused, "not_allowed");
  };
  const write =
    (power: WorkflowPower) =>
    <V extends AnyValidators, R>(def: MutationDef<V, R>) =>
      companyMutation({
        ...def,
        area,
        // A workflow runs for every branch at once.
        wholeCompany: true,
        handler: async (ctx, args) => {
          refuse(ctx, power);
          return def.handler(ctx, args);
        },
      });
  return {
    workflowQuery: <V extends AnyValidators, R>(def: QueryDef<V, R>) =>
      companyQuery({
        ...def,
        area,
        handler: async (ctx, args) => {
          refuse(ctx, "view");
          return def.handler(ctx, args);
        },
      }),
    draftMutation: write("draft"),
    testMutation: write("test"),
    publishMutation: write("publish"),
    controlMutation: write("control"),
    resumeMutation: write("resume"),
    deleteMutation: write("delete"),
  };
}

/** Operations and approvals: Owners and Managers. */
export function managerQuery<V extends AnyValidators, R>(def: QueryDef<V, R>) {
  return companyQuery({
    args: def.args,
    whileLocked: def.whileLocked,
    whileClosing: def.whileClosing,
    area: def.area,
    supervisor: def.supervisor,
    handler: async (ctx, args) => {
      if (!isManager(ctx.role) && !(def.supervisor && ctx.role === "supervisor")) notAllowed();
      return def.handler(ctx, args);
    },
  });
}

export function managerMutation<V extends AnyValidators, R>(def: MutationDef<V, R>) {
  return companyMutation({
    args: def.args,
    support: def.support,
    whileLocked: def.whileLocked,
    fullPlan: def.fullPlan,
    requires: def.requires,
    windDown: def.windDown,
    area: def.area,
    anyArea: def.anyArea,
    supervisor: def.supervisor,
    wholeCompany: def.wholeCompany,
    handler: async (ctx, args) => {
      if (!isManager(ctx.role) && !(def.supervisor && ctx.role === "supervisor")) notAllowed();
      return def.handler(ctx, args);
    },
  });
}

/** A read only the Owner makes: who has been invited, and what became of each invitation. */
export function ownerQuery<V extends AnyValidators, R>(def: QueryDef<V, R>) {
  return companyQuery({
    args: def.args,
    whileLocked: def.whileLocked,
    whileClosing: def.whileClosing,
    area: def.area,
    handler: async (ctx, args) => {
      if (!isOwner(ctx.role)) notAllowed();
      return def.handler(ctx, args);
    },
  });
}

/** Authority settings, pay, people and the company itself: the Owner only. */
export function ownerMutation<V extends AnyValidators, R>(def: MutationDef<V, R>) {
  return companyMutation({
    args: def.args,
    support: def.support,
    whileLocked: def.whileLocked,
    fullPlan: def.fullPlan,
    requires: def.requires,
    windDown: def.windDown,
    area: def.area,
    wholeCompany: def.wholeCompany,
    handler: async (ctx, args) => {
      // A support session reaches here only for a change opened to it by name (companyMutation checked it).
      if (!isOwner(ctx.role) && !ctx.support) notAllowed();
      return def.handler(ctx, args);
    },
  });
}

/**
 * The books: the Owner, and anyone the Owner gave Revenue by name (lib/finance/authority.ts). Being let in is only
 * reading; each function still names the capability it uses with requireFinance.
 */
export function booksQuery<V extends AnyValidators, R>(def: QueryDef<V, R>) {
  return companyQuery({
    ...def,
    area: "finance",
    handler: async (ctx, args) => {
      if (!holds(ctx, "read")) notAllowed();
      return def.handler(ctx, args);
    },
  });
}
export function booksMutation<V extends AnyValidators, R>(def: MutationDef<V, R>) {
  return companyMutation({
    ...def,
    area: "finance",
    handler: async (ctx, args) => {
      if (!ctx.support && !holds(ctx, "read")) notAllowed();
      return def.handler(ctx, args);
    },
  });
}

/**
 * The company builders for a module in one functional area (convex/lib/areas.ts). A module outside Operations
 * takes its builders from here, once, so every function it registers carries the area:
 *
 *   const { managerQuery, managerMutation } = areaBuilders("finance");
 */
export function areaBuilders(area: Area) {
  return {
    companyQuery: <V extends AnyValidators, R>(def: QueryDef<V, R>) => companyQuery({ ...def, area }),
    companyMutation: <V extends AnyValidators, R>(def: MutationDef<V, R>) => companyMutation({ ...def, area }),
    managerQuery: <V extends AnyValidators, R>(def: QueryDef<V, R>) => managerQuery({ ...def, area }),
    managerMutation: <V extends AnyValidators, R>(def: MutationDef<V, R>) => managerMutation({ ...def, area }),
    ownerQuery: <V extends AnyValidators, R>(def: QueryDef<V, R>) => ownerQuery({ ...def, area }),
    ownerMutation: <V extends AnyValidators, R>(def: MutationDef<V, R>) => ownerMutation({ ...def, area }),
  };
}

/**
 * The company builders for a module that is one agent's or one plan feature's workspace (convex/lib/billing/entitledModules.ts).
 * Every write it registers is held to the plan; a write that only winds the work down says so with `windDown: true`.
 * Reads stay open, so a company that left the plan keeps its records readable and exportable.
 *
 *   const { companyQuery, managerMutation } = entitledBuilders({ agent: "retention" });
 */
export function entitledBuilders(requires: Requirement) {
  // Marketing and Prospector work for the company as a whole: one budget, one sending address, one list of accounts.
  const wholeCompany = "agent" in requires && (requires.agent === "marketing" || requires.agent === "prospector") ? ({ wholeCompany: true } as const) : {};
  return {
    companyQuery: <V extends AnyValidators, R>(def: QueryDef<V, R>) => companyQuery(def),
    companyMutation: <V extends AnyValidators, R>(def: MutationDef<V, R>) => companyMutation({ ...def, ...wholeCompany, requires }),
    managerQuery: <V extends AnyValidators, R>(def: QueryDef<V, R>) => managerQuery(def),
    managerMutation: <V extends AnyValidators, R>(def: MutationDef<V, R>) => managerMutation({ ...def, ...wholeCompany, requires }),
    ownerQuery: <V extends AnyValidators, R>(def: QueryDef<V, R>) => ownerQuery(def),
    ownerMutation: <V extends AnyValidators, R>(def: MutationDef<V, R>) => ownerMutation({ ...def, requires }),
  };
}

export type SignedIn = { userId: string; issuer: string; email: string; emailVerified: boolean; name: string };

function signedIn(identity: UserIdentity): SignedIn {
  return {
    userId: identity.subject,
    issuer: identity.issuer,
    email: identity.email?.trim().toLowerCase() ?? "",
    emailVerified: identity.emailVerified === true,
    name: identity.name?.trim() || identity.email?.trim() || "Member",
  };
}

/** For a signed-in person who is not inside a company yet: creating one, or finding the ones they belong to. */
export function signedInQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & SignedIn, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V>, R> {
  return query({
    args: def.args,
    handler: async (ctx: QueryCtx, args: ObjectType<V>) => def.handler({ ...ctx, ...signedIn(await requireIdentity(ctx)) }, args),
  } as any);
}

export function signedInMutation<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: MutationCtx & SignedIn, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V>, R> {
  return mutation({
    args: def.args,
    handler: async (ctx: MutationCtx, args: ObjectType<V>) => def.handler({ ...ctx, ...signedIn(await requireIdentity(ctx)) }, args),
  } as any);
}

// ── The presenter demo (convex/lib/presenter, docs/presenter/00-architecture.md) ──────────────────

/**
 * For an authorized person on the presenter demo backend only (a bootstrap Founder or someone on its internalAccess
 * list, lib/presenter/internalGate.ts). Anywhere else (production, the test backend, the sandbox, a backend whose
 * settings are unsafe) it is "Not found.", as if it did not exist. `capability` names what the function does
 * (lib/presenter/roles.ts); a role without it is refused on the backend, whatever the studio shows.
 */
function requirePresenterDemo() {
  if (presenterEnvironment().state !== "demo") notFound();
}

export type Presenting = SignedIn & { role: InternalRole };

function admitted(gate: InternalGate, capability: InternalCapability): InternalRole {
  if (gate.gate !== null || gate.role === null) notFound();
  if (!hasCapability(gate.role, capability)) notAllowed();
  return gate.role;
}

export function presenterQuery<V extends AnyValidators, R>(def: { args: V; capability?: InternalCapability; handler: (ctx: QueryCtx & Presenting, args: ObjectType<V>) => R }): RegisteredQuery<"public", ObjectType<V>, R> {
  return query({
    args: def.args,
    handler: async (ctx: QueryCtx, args: ObjectType<V>) => {
      requirePresenterDemo();
      const who = signedIn(await requireIdentity(ctx));
      const role = admitted(await internalGate(ctx.db, who), def.capability ?? "present");
      return def.handler({ ...ctx, ...who, role }, args);
    },
  } as any);
}

export function presenterMutation<V extends AnyValidators, R>(def: { args: V; capability?: InternalCapability; handler: (ctx: MutationCtx & Presenting, args: ObjectType<V>) => R }): RegisteredMutation<"public", ObjectType<V>, R> {
  return mutation({
    args: def.args,
    handler: async (ctx: MutationCtx, args: ObjectType<V>) => {
      requirePresenterDemo();
      const who = signedIn(await requireIdentity(ctx));
      const role = admitted(await internalGate(ctx.db, who), def.capability ?? "present");
      return def.handler({ ...ctx, ...who, role }, args);
    },
  } as any);
}

/**
 * An action for an authorized person on the presenter demo backend: a reset, which builds the fictional company
 * through the product's own functions as the presenter (the functions it calls check the presenter again, each
 * one), and advancing a scenario.
 */
export function presenterAction<V extends AnyValidators, R>(def: { args: V; capability?: InternalCapability; handler: (ctx: ActionCtx & Presenting, args: ObjectType<V>) => Promise<R> }): RegisteredAction<"public", ObjectType<V>, Promise<R>> {
  return action({
    args: def.args,
    handler: async (ctx: ActionCtx, args: ObjectType<V>) => {
      requirePresenterDemo();
      const identity = await ctx.auth.getUserIdentity();
      if (!identity) notFound();
      const who = signedIn(identity);
      const gate: InternalGate = await ctx.runQuery(internal.internalAccess.gateFor, { email: who.email, emailVerified: who.emailVerified });
      const role = admitted(gate, def.capability ?? "present");
      return def.handler({ ...ctx, ...who, role }, args);
    },
  } as any) as RegisteredAction<"public", ObjectType<V>, Promise<R>>;
}

/**
 * For an authorized person on either internal backend, the demo or the sandbox (access, health, live-AI limits).
 * "Not found." everywhere else, production included.
 */
export type InsideInternal = Presenting & { kind: "demo" | "sandbox"; bootstrap: boolean };

async function insideInternal(ctx: QueryCtx, capability: InternalCapability): Promise<InsideInternal> {
  if (internalEnvironment().kind === "off") notFound();
  const who = signedIn(await requireIdentity(ctx));
  const gate = await internalGate(ctx.db, who);
  const role = admitted(gate, capability);
  return { ...who, role, kind: gate.kind as "demo" | "sandbox", bootstrap: gate.gate === null && "bootstrap" in gate ? gate.bootstrap : false };
}

export function internalEnvQuery<V extends AnyValidators, R>(def: { args: V; capability: InternalCapability; handler: (ctx: QueryCtx & InsideInternal, args: ObjectType<V>) => R }): RegisteredQuery<"public", ObjectType<V>, R> {
  return query({
    args: def.args,
    handler: async (ctx: QueryCtx, args: ObjectType<V>) => def.handler({ ...ctx, ...(await insideInternal(ctx, def.capability)) }, args),
  } as any);
}

export function internalEnvMutation<V extends AnyValidators, R>(def: { args: V; capability: InternalCapability; handler: (ctx: MutationCtx & InsideInternal, args: ObjectType<V>) => R }): RegisteredMutation<"public", ObjectType<V>, R> {
  return mutation({
    args: def.args,
    handler: async (ctx: MutationCtx, args: ObjectType<V>) => def.handler({ ...ctx, ...(await insideInternal(ctx, def.capability)) }, args),
  } as any);
}

/**
 * Whether this backend is the presenter demo, for the app to decide whether to show the demo indicator and the
 * presenter console. It answers on every backend and never throws, so production's app never breaks on it: off
 * the demo it says only "off". A backend whose demo settings are unsafe tells its reason to a presenter only.
 */
export function presenterProbe<R>(def: { handler: (ctx: QueryCtx, probe: { environment: PresenterEnvironment; presenter: Presenting | null }) => R }): RegisteredQuery<"public", Record<string, never>, R> {
  return query({
    args: {},
    handler: async (ctx: QueryCtx) => {
      const environment = presenterEnvironment();
      if (environment.state === "off") return def.handler(ctx, { environment: { state: "off" }, presenter: null });
      const identity = await ctx.auth.getUserIdentity();
      const who = identity ? signedIn(identity) : null;
      // On an unsafe backend nobody is admitted, but a bootstrap Founder may still read why.
      const gate = environment.state === "demo" && who ? await internalGate(ctx.db, who) : null;
      const founder = who !== null && environment.state === "unsafe" && isPresenter(who);
      const presenter: Presenting | null = who && gate?.gate === null && gate.role ? { ...who, role: gate.role } : who && founder ? { ...who, role: "founder" } : null;
      // Someone who isn't a presenter learns nothing about the configuration.
      if (!presenter && environment.state === "unsafe") return def.handler(ctx, { environment: { state: "unsafe", reason: "" }, presenter: null });
      return def.handler(ctx, { environment, presenter });
    },
  } as any);
}

/**
 * Which internal backend this is (demo or sandbox) and the signed-in person's own role on it, for the app to decide
 * whether to show the sandbox indicator and Content Studio. It answers on every backend and never throws: off the
 * demo and the sandbox it says only "off", and a backend whose settings are unsafe says only that. The handler is
 * given the caller's own gate and nothing else, so it can tell a person only about themselves.
 */
export type InternalProbe =
  | { kind: "off" }
  | { kind: "unsafe"; signedIn: boolean }
  | { kind: "demo" | "sandbox"; signedIn: boolean; role: InternalRole | null };

export function internalProbe<R>(def: { handler: (probe: InternalProbe) => R }): RegisteredQuery<"public", Record<string, never>, R> {
  return query({
    args: {},
    handler: async (ctx: QueryCtx) => {
      const current = internalEnvironment();
      if (current.kind === "off") return def.handler({ kind: "off" });
      const identity = await ctx.auth.getUserIdentity();
      if (current.kind === "unsafe") return def.handler({ kind: "unsafe", signedIn: identity !== null });
      const gate = identity ? await internalGate(ctx.db, signedIn(identity)) : null;
      const role = gate && gate.gate === null && gate.role ? gate.role : null;
      return def.handler({ kind: current.kind, signedIn: identity !== null, role });
    },
  } as any);
}

/**
 * An action for a signed-in person, about their own sign-in only (today: confirming when their session last
 * used each factor, convex/signInFactors.ts). It never takes a company and reads no company record.
 */
export function signedInAction<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: ActionCtx & { identity: UserIdentity }, args: ObjectType<V>) => R;
}): RegisteredAction<"public", ObjectType<V>, R> {
  return action({
    args: def.args,
    handler: async (ctx: ActionCtx, args: ObjectType<V>) => {
      const identity = await ctx.auth.getUserIdentity();
      if (!identity) notFound();
      // The demo and the sandbox admit only their own people, as requireIdentity does for queries and mutations.
      if (internalEnvironment().kind !== "off") {
        const who = signedIn(identity);
        const gate: InternalGate = await ctx.runQuery(internal.internalAccess.gateFor, { email: who.email, emailVerified: who.emailVerified });
        if (gate.gate === "closed") throw userError(DEMO_UNSAFE, "not_allowed");
        if (gate.gate === "not_member") notFound();
      }
      return def.handler({ ...ctx, identity }, args);
    },
  } as any);
}

// ── Selestial staff: the people who run Selestial, not members of a cleaning company ─────────────

export type StaffAccess = SignedIn & { staff: Doc<"staff"> };

/**
 * The signed-in person's staff record, or null. A person is staff only with a confirmed email that
 * matches an active staff row. The very first admin can be named by STAFF_BOOTSTRAP_EMAIL on the
 * deployment; that setting matters only while the staff table has no active admin.
 */
/**
 * The founder of Selestial, who may claim the first staff admin by signing in with this confirmed
 * email. It applies only while no active staff admin exists, exactly like STAFF_BOOTSTRAP_EMAIL, and
 * exists so the first admin can be set up from the sign-in page rather than the backend's console.
 */
export const FOUNDING_ADMIN_EMAILS: readonly string[] = ["malik@divineacquisition.io"];

/** Who may claim the first staff admin: the founder, and anyone the deployment's setting names. */
export function bootstrapEmails(): string[] {
  const configured = process.env.STAFF_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  return [...FOUNDING_ADMIN_EMAILS, ...(configured ? [configured] : [])];
}

export async function staffFor(ctx: QueryCtx, who: SignedIn): Promise<Doc<"staff"> | "bootstrap" | null> {
  if (!who.emailVerified || !who.email) return null;
  // On the demo and the sandbox the staff console reaches every workspace on the backend, other presenters'
  // included: only a Founder may hold it there (lib/presenter/roles.ts). Elsewhere nothing changes.
  if (internalEnvironment().kind !== "off" && (await internalGate(ctx.db, who)).role !== "founder") return null;
  const rows = await ctx.db
    .query("staff")
    .withIndex("by_email", (q) => q.eq("email", who.email))
    .take(5);
  const row = rows.find((item) => item.status === "active");
  if (row) {
    if (!row.userId || row.userId === who.userId) return row;
    // Bound to another sign-in: the same person only when the sign-in service itself changed.
    return who.emailVerified && row.userIssuer !== who.issuer ? row : null;
  }
  if (!bootstrapEmails().includes(who.email)) return null;
  const anyAdmin = await ctx.db.query("staff").take(50);
  return anyAdmin.some((item) => item.status === "active" && item.role === "admin") ? null : "bootstrap";
}

async function requireStaff(ctx: MutationCtx | QueryCtx, who: SignedIn, writable: boolean): Promise<Doc<"staff">> {
  const found = await staffFor(ctx, who);
  if (!found) notFound();
  if (found !== "bootstrap") {
    if (writable && found.userId !== who.userId) await (ctx as MutationCtx).db.patch(found._id, { userId: who.userId, userIssuer: who.issuer });
    return found;
  }
  if (!writable) {
    // A read before the first write: answer as an admin that has not been saved yet.
    return { _id: "bootstrap" as Id<"staff">, _creationTime: 0, email: who.email, name: who.name, role: "admin", status: "active", addedAt: 0, addedBy: "bootstrap", userId: who.userId, userIssuer: who.issuer };
  }
  const id = await (ctx as MutationCtx).db.insert("staff", { userId: who.userId, userIssuer: who.issuer, email: who.email, name: who.name, role: "admin", status: "active", addedAt: Date.now(), addedBy: "bootstrap" });
  return (await ctx.db.get(id))!;
}

/**
 * The growth role is confined to Selestial's own Growth workspace: it holds no company, queue or platform function,
 * whatever else the staff console offers (docs/growth/00-architecture.md, "Access"). Every Growth function names a
 * growth.* capability, so anything without one is refused for this role.
 */
function confineGrowthRole(staff: { role: string }, capability: Capability | undefined) {
  if (staff.role === "growth" && !capability?.startsWith("growth.")) notAllowed();
}

/** For Selestial staff only. Anyone else, signed in or not, gets "Not found.", as if the function did not exist. */
export function staffQuery<V extends AnyValidators, R>(def: {
  args: V;
  /** A staff capability the caller must hold to read this (convex/lib/support/catalog.ts), beyond being staff. */
  capability?: Capability;
  handler: (ctx: QueryCtx & StaffAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V>, R> {
  return query({
    args: def.args,
    handler: async (ctx: QueryCtx, args: ObjectType<V>) => {
      const identity = await requireIdentity(ctx);
      const who = signedIn(identity);
      const staff = await requireStaff(ctx, who, false);
      // Staff only from here, so a non-staff caller still sees "Not found." rather than a two-step prompt.
      requireStaffSecondFactor(await withFactorEvidence(ctx, identity), "session");
      confineGrowthRole(staff, def.capability);
      if (def.capability && !capabilitiesOf(staff).has(def.capability)) notAllowed();
      return def.handler({ ...ctx, ...who, staff }, args);
    },
  } as any);
}

/** For Selestial staff only. `adminOnly` limits it to staff admins. */
export function staffMutation<V extends AnyValidators, R>(def: {
  args: V;
  adminOnly?: boolean;
  /** A staff capability the caller must hold (convex/lib/support/catalog.ts), beyond being staff. */
  capability?: Capability;
  /**
   * How recently the caller must have confirmed their second factor. Every staff write needs at least a
   * verified sign-in ("session"); admin-only writes and sensitive capabilities need "recent" (ten minutes).
   * Only ever raise it: a write cannot ask for less than its capability implies.
   */
  verification?: "recent";
  handler: (ctx: MutationCtx & StaffAccess, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V>, R> {
  const level: StaffVerification = def.verification === "recent" || needsRecentVerification(def.capability, def.adminOnly) ? "recent" : "session";
  return mutation({
    args: def.args,
    handler: async (ctx: MutationCtx, args: ObjectType<V>) => {
      const identity = await requireIdentity(ctx);
      const who = signedIn(identity);
      // Checked before the first write binds a staff row to this sign-in.
      const found = await staffFor(ctx, who);
      if (!found) notFound();
      requireStaffSecondFactor(await withFactorEvidence(ctx, identity), level);
      const staff = await requireStaff(ctx, who, true);
      if (def.adminOnly && staff.role !== "admin") notAllowed();
      confineGrowthRole(staff, def.capability);
      if (def.capability && !capabilitiesOf(staff).has(def.capability)) notAllowed();
      return def.handler({ ...ctx, ...who, staff }, args);
    },
  } as any);
}

// ── Public reads: anyone, signed in or not ─────────────────────────────────────────────────────────

/**
 * A read anyone may make, with no sign-in, no token and no secret. The handler is given no identity, so
 * it cannot answer differently for different callers. It must return only what is already meant for
 * the public (for example the trust snapshot, built by `publicView`), never a company record, a request,
 * a note or a staff name. convex/lib/guard.ts allows it only in the files listed in PUBLIC_QUERY_FILES.
 */
export function publicQuery<V extends AnyValidators, R>(def: { args: V; handler: (ctx: QueryCtx, args: ObjectType<V>) => R }): RegisteredQuery<"public", ObjectType<V>, R> {
  return query({
    args: def.args,
    handler: async (ctx: QueryCtx, args: ObjectType<V>) => def.handler(ctx, args),
  } as any);
}

function sameSecret(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/**
 * Called only by the Selestial web server, which holds PUBLIC_FORM_SECRET. A caller without the matching
 * secret gets the same "Not found." as a missing function. With no secret set on the deployment, it is closed.
 */
export function serverMutation<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: MutationCtx, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { secret: string }, R> {
  return mutation({
    args: { secret: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { secret: string }) => {
      const expected = process.env.PUBLIC_FORM_SECRET?.trim();
      if (!expected || !sameSecret(args.secret, expected)) notFound();
      const rest: Record<string, unknown> = { ...args };
      delete rest.secret;
      return def.handler(ctx, rest as ObjectType<V>);
    },
  } as any);
}

// ── Invitation links: what a link says before the person holding it has signed in ───────────────

export type InviteAccess = {
  /** The invitation the token names and its company, or null when the token names nothing. */
  invite: { invitation: Doc<"invitations">; company: Doc<"companies"> } | null;
};

/**
 * A read through an invitation link, by someone who has not signed in. The token is the only thing
 * trusted: no id in the arguments is, and everything the handler shows must hang off `ctx.invite`. A
 * wrong signature, an unknown id, a malformed token and a deployment with no secret all arrive as null,
 * so the handler cannot tell them apart and neither can the caller. It is a query, so opening a link
 * (or a mail program previewing it) changes nothing. Joining is a separate, signed-in step.
 */
export function inviteQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & InviteAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const invitation = await invitationForToken(ctx, token);
      const found = invitation ? await ctx.db.get(invitation.companyId) : null;
      // An invitation to a company being deleted names nothing.
      const company = found && !isClosing(found) ? found : null;
      return def.handler({ ...ctx, invite: invitation && company ? { invitation, company } : null }, rest as ObjectType<V>);
    },
  } as any);
}

// ── Action links: a cleaner acting on one assignment without signing in ─────────────────────────

export type LinkAccess = {
  link: Doc<"actionLinks">;
  linkState: LinkState;
  company: Doc<"companies">;
  companyId: Id<"companies">;
};

async function linkAccess(ctx: QueryCtx | MutationCtx, token: string): Promise<LinkAccess> {
  const link = await linkForToken(ctx, token);
  const company = link ? await ctx.db.get(link.companyId) : null;
  // A token that names nothing gets the same "Not found." whatever was wrong with it.
  if (!link || !company) notFound();
  refuseGone(company);
  return { link, linkState: linkState(link, Date.now()), company, companyId: link.companyId };
}

/**
 * A read through an action link. The token is the only authorization: no id in the arguments is trusted,
 * and everything the handler reads must hang off `ctx.link`. A read never changes anything, so opening a
 * link (or a phone previewing it) does nothing. The handler is given the link even when it is expired
 * or revoked, so the page can say so; it decides what such a link may still see.
 */
export function linkQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & LinkAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      return def.handler({ ...ctx, ...(await linkAccess(ctx, token)) }, rest as ObjectType<V>);
    },
  } as any);
}

const CLOSED_WORDS: Record<Exclude<LinkState, "active">, string> = {
  expired: "This link has expired.",
  revoked: "This link is no longer active.",
};

/**
 * One named action through an action link. Refused unless the link is active right now and lists the
 * action. The handler must still check the assignment itself: a link says who may ask, the record says
 * whether it can be done. Every action carried out is recorded against the link.
 */
export function linkMutation<V extends AnyValidators, R>(def: {
  action: LinkAction;
  args: V;
  handler: (ctx: MutationCtx & LinkAccess, args: ObjectType<V>) => R;
  /**
   * Read only: what to answer when the link is already closed because this same action already happened (a
   * second tap on Accept). Null means the usual refusal. It never acts and is never recorded as an action.
   */
  whenClosed?: (ctx: QueryCtx & LinkAccess) => Promise<Awaited<R> | null>;
}): RegisteredMutation<"public", ObjectType<V> & { token: string }, R> {
  return mutation({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const access = await linkAccess(ctx, token);
      if (access.linkState !== "active" && def.whenClosed && access.link.allowed.includes(def.action)) {
        const already = await def.whenClosed({ ...ctx, ...access });
        if (already !== null) return already;
      }
      if (access.linkState !== "active") throw userError(CLOSED_WORDS[access.linkState], "not_allowed");
      if (!access.link.allowed.includes(def.action)) notAllowed();
      const result = await def.handler({ ...ctx, ...access }, rest as ObjectType<V>);
      await noteLinkAction(ctx, access.link, def.action);
      return result;
    },
  } as any);
}

// ── Pay links: a customer viewing and paying one invoice without signing in ─────────────────────

export type PayAccess = {
  /** The invoice the token names and its company, or null when the token names nothing. */
  pay: { invoice: Doc<"invoices">; company: Doc<"companies"> } | null;
};

async function payAccess(ctx: QueryCtx | MutationCtx, token: string): Promise<PayAccess> {
  const invoice = await invoiceForToken(ctx, token);
  const company = invoice ? await ctx.db.get(invoice.companyId) : null;
  refuseGone(company);
  return { pay: invoice && company ? { invoice, company } : null };
}

/**
 * A read through a pay link. The token is the only authorization and everything shown must hang off
 * `ctx.pay`. A wrong signature, an unknown id, a draft and a deployment with no secret all arrive as
 * null, so the page cannot tell them apart. Opening the link changes nothing.
 */
export function payQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & PayAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      return def.handler({ ...ctx, ...(await payAccess(ctx, token)) }, rest as ObjectType<V>);
    },
  } as any);
}

/** One action through a pay link. Refused unless the token names an invoice that is still open. */
export function payMutation<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: MutationCtx & { invoice: Doc<"invoices">; company: Doc<"companies">; companyId: Id<"companies"> }, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { token: string }, R> {
  return mutation({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const { pay } = await payAccess(ctx, token);
      if (!pay) notFound();
      return def.handler({ ...ctx, invoice: pay.invoice, company: pay.company, companyId: pay.company._id }, rest as ObjectType<V>);
    },
  } as any);
}

// ── Card links: a customer agreeing to a hold for one visit, or giving another card, without signing in ─────────

export type ProtectAccess = {
  /** The invoice this link was made for, or null when the token names nothing that still works. */
  protect: { invoice: Doc<"invoices">; company: Doc<"companies">; link: Doc<"protectionLinks"> } | null;
};

async function protectAccess(ctx: QueryCtx | MutationCtx, token: string): Promise<ProtectAccess> {
  const link = await linkForProtectToken(ctx, token);
  const invoice = link ? await ctx.db.get(link.invoiceId) : null;
  const company = link ? await ctx.db.get(link.companyId) : null;
  refuseGone(company);
  // The link was made for this customer. An invoice that has since moved to somebody else's record isn't shown to them.
  return { protect: link && invoice && company && invoice.companyId === company._id && invoice.customerId === link.customerId ? { invoice, company, link } : null };
}

/** A read through a card link. Everything shown must hang off `ctx.protect`. An ended link and an unknown one look the same. */
export function protectQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & ProtectAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      return def.handler({ ...ctx, ...(await protectAccess(ctx, token)) }, rest as ObjectType<V>);
    },
  } as any);
}

/** One action through a card link. Refused once the link ended or was taken back. */
export function protectMutation<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: MutationCtx & { invoice: Doc<"invoices">; company: Doc<"companies">; companyId: Id<"companies">; link: Doc<"protectionLinks"> }, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { token: string }, R> {
  return mutation({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const { protect } = await protectAccess(ctx, token);
      if (!protect) notFound();
      return def.handler({ ...ctx, invoice: protect.invoice, company: protect.company, companyId: protect.company._id, link: protect.link }, rest as ObjectType<V>);
    },
  } as any);
}

// ── Statement links: a cleaner reading their own earnings without signing in ────────────────────

export type StatementAccess = {
  /** The cleaner the link was issued to and their company, or null when the token names nothing open. */
  statement: { link: Doc<"statementLinks">; cleaner: Doc<"cleaners">; company: Doc<"companies"> } | null;
};

/**
 * A read through a cleaner's statement link. The token is the only authorization; the handler is given
 * that one cleaner and must show nothing about anyone else. A wrong, expired or revoked link arrives as
 * null. Opening it changes nothing.
 */
export function statementQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & StatementAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const link = await linkForStatementToken(ctx, token);
      const cleaner = link ? await ctx.db.get(link.cleanerId) : null;
      const company = link ? await ctx.db.get(link.companyId) : null;
      refuseGone(company);
      const statement = link && cleaner && company && cleaner.companyId === company._id ? { link, cleaner, company } : null;
      return def.handler({ ...ctx, statement }, rest as ObjectType<V>);
    },
  } as any);
}

// ── Applicant links: an applicant acting on one application without signing in ───────────────────

export type ApplicantAccess = {
  link: Doc<"applicantLinks">;
  linkState: LinkState;
  company: Doc<"companies">;
  companyId: Id<"companies">;
  application: Doc<"applications">;
  applicant: Doc<"applicants">;
};

async function applicantAccess(ctx: QueryCtx | MutationCtx, token: string, purpose: ApplicantLinkPurpose): Promise<ApplicantAccess> {
  const link = await applicantLinkForToken(ctx, token);
  const company = link ? await ctx.db.get(link.companyId) : null;
  const application = link ? await ctx.db.get(link.applicationId) : null;
  const applicant = link ? await ctx.db.get(link.applicantId) : null;
  // A token for another kind of page, or one whose records left its company, names nothing.
  if (!link || !company || !application || !applicant || link.purpose !== purpose) notFound();
  refuseGone(company);
  if (application.companyId !== link.companyId || applicant.companyId !== link.companyId || application.applicantId !== applicant._id) notFound();
  return { link, linkState: applicantLinkState(link, Date.now()), company, companyId: link.companyId, application, applicant };
}

/**
 * A read through an applicant link. The token is the only authorization, and the handler is given the
 * link's own application and applicant and nothing else. A read changes nothing, so opening a link (or a
 * mail scanner following it) submits nothing and accepts nothing.
 */
export function applicantQuery<V extends AnyValidators, R>(def: {
  purpose: ApplicantLinkPurpose;
  args: V;
  handler: (ctx: QueryCtx & ApplicantAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      return def.handler({ ...ctx, ...(await applicantAccess(ctx, token, def.purpose)) }, rest as ObjectType<V>);
    },
  } as any);
}

/** One named action through an applicant link. Refused unless the link is active and lists the action. */
export function applicantMutation<V extends AnyValidators, R>(def: {
  purpose: ApplicantLinkPurpose;
  action: ApplicantAction;
  args: V;
  handler: (ctx: MutationCtx & ApplicantAccess, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { token: string }, R> {
  return mutation({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const access = await applicantAccess(ctx, token, def.purpose);
      if (access.linkState !== "active") throw userError(CLOSED_WORDS[access.linkState], "not_allowed");
      if (!access.link.allowed.includes(def.action)) notAllowed();
      const result = await def.handler({ ...ctx, ...access }, rest as ObjectType<V>);
      await noteApplicantAction(ctx, access.link, def.action);
      return result;
    },
  } as any);
}

// ── Provider webhooks: a delivery service telling us what happened to a message ──────────────────

/**
 * An HTTP endpoint for one provider's webhook. The handler receives the raw body only after `verify`
 * has accepted it; anything else gets a bare 401 and nothing is read. A webhook can never reach a
 * company's records except through the internal function the handler calls.
 */
/** Headers that belong to one connection, not to the request, and are not passed on. */
const HOP_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "upgrade", "accept-encoding"]);

/**
 * On a backend that used to be live (MOVED_TO, convex/lib/environment.ts), the request passed on unchanged
 * to the live backend and its answer returned as it is. Null everywhere else: the route answers itself.
 */
export async function forwardIfMoved(request: Request, body?: string): Promise<Response | null> {
  const target = movedTo();
  if (!target) return null;
  const url = new URL(request.url);
  const headers = new Headers();
  request.headers.forEach((value, name) => {
    if (!HOP_HEADERS.has(name.toLowerCase())) headers.set(name, value);
  });
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  try {
    const answer = await forwardingFetch()(`${target}${url.pathname}${url.search}`, { method: request.method, headers, body: hasBody ? (body ?? (await request.text())) : undefined, redirect: "manual" });
    const out = new Headers();
    answer.headers.forEach((value, name) => {
      if (!HOP_HEADERS.has(name.toLowerCase()) && name.toLowerCase() !== "content-encoding") out.set(name, value);
    });
    return new Response(await answer.arrayBuffer(), { status: answer.status, headers: out });
  } catch {
    // The live backend could not be reached: the provider is told to try again.
    return new Response(null, { status: 503 });
  }
}

export function providerWebhook(def: {
  verify: (request: Request, body: string) => Promise<boolean>;
  /** May answer with its own status, for a check that needs the database (an unknown key is 403). */
  handler: (ctx: ActionCtx, body: string, request: Request) => Promise<void | number>;
}): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const body = await request.text();
    const moved = await forwardIfMoved(request, body);
    if (moved) return moved;
    if (body.length > 256 * 1024 || !(await def.verify(request, body))) {
      await refusedWebhook(ctx, request);
      return new Response(null, { status: 401 });
    }
    let status: void | number;
    try {
      status = await unlessRaced(() => def.handler(ctx, body, request));
    } catch (error) {
      // A verified callback that could not be processed: noted for the operations checks (convex/operations.ts),
      // never with the request's contents, then answered 500 so the provider sends it again.
      const detail = error instanceof Error ? error.message : String(error);
      await ctx.runMutation(internal.operations.webhookFailed, { source: new URL(request.url).pathname, detail }).catch(() => undefined);
      return new Response(null, { status: 500 });
    }
    // A check that needed the database refused it (an unknown or wrong per-connection secret).
    if (status === 401 || status === 403) await refusedWebhook(ctx, request);
    else await acceptedWebhook(ctx, request);
    return new Response(null, { status: typeof status === "number" ? status : 200 });
  });
}

/**
 * Runs a webhook's work again, a moment later, when Convex gave up on it because others were writing the same rows. A
 * provider may deliver anything twice, so every handler already takes the same event once.
 */
async function unlessRaced<R>(work: () => Promise<R>): Promise<R> {
  for (const wait of [200, 1_000]) {
    try {
      return await work();
    } catch (error) {
      if (!String(error instanceof Error ? error.message : error).includes("OptimisticConcurrencyControlFailure")) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait + Math.random() * wait));
    }
  }
  return work();
}

const webhookRoute = (request: Request) => `/${new URL(request.url).pathname.split("/").filter(Boolean).slice(0, 2).join("/")}`;

/** Notes that the provider's calls arrive and are believed (Key health). Never fails the delivery it is about. */
async function acceptedWebhook(ctx: ActionCtx, request: Request): Promise<void> {
  const route = webhookRoute(request);
  try {
    if (await ctx.runQuery(internal.operations.webhookDue, { route })) await ctx.runMutation(internal.operations.webhookAccepted, { route });
  } catch {
    // The delivery itself was handled; only the note about it wasn't written.
  }
}

/**
 * A webhook refused for its signature or secret: counted per route and hour for the staff Security view
 * (convex/lib/security/catalog.ts). Only the route's first two path segments are kept, so a connection id or a
 * token in the address is never stored. Never the request's contents.
 */
async function refusedWebhook(ctx: ActionCtx, request: Request): Promise<void> {
  const route = webhookRoute(request);
  await ctx.runMutation(internal.securityEvents.note, { signal: "access.webhook_signature_refused", detail: route, countBy: route }).catch(() => undefined);
}

/**
 * A GET endpoint a provider sends a person's browser back to after they agreed to something (OAuth).
 * The handler gets only the query parameters and answers with a redirect; it carries no session and must
 * prove who started the request from the state it was given. `neverMoved`: no provider was ever given this address on a backend
 * that used to be live, so there it is the test backend's own, and a sign-in that began there ends there.
 */
export function oauthCallback(def: { neverMoved?: true; handler: (ctx: ActionCtx, params: URLSearchParams) => Promise<string> }): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const moved = def.neverMoved ? null : await forwardIfMoved(request);
    if (moved) return moved;
    const params = new URL(request.url).searchParams;
    const location = await def.handler(ctx, params);
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  });
}

/**
 * A provider's one-time check of a webhook address (Meta's `hub.challenge`): a GET answered with the provider's own challenge,
 * as plain text, only when `answer` recognises it. Anything else is a plain 403 that says nothing about why.
 */
export function webhookChallenge(def: { answer: (params: URLSearchParams) => string | null }): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const moved = await forwardIfMoved(request);
    if (moved) return moved;
    const answer = def.answer(new URL(request.url).searchParams);
    if (answer === null) await refusedWebhook(ctx, request);
    return new Response(answer, { status: answer === null ? 403 : 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  });
}

/**
 * A provider's signed form about one of its own users (Meta's `signed_request`, sent when a person removes the app or asks for
 * their data to be deleted). `read` proves the signature and says who; without that nothing runs. A GET, where `status` is
 * given, answers in words about a request already handled.
 */
export function signedPersonRequest<T>(def: { read: (value: string | null) => Promise<T | null>; handler: (ctx: ActionCtx, person: T) => Promise<Record<string, string> | null>; status?: (params: URLSearchParams) => Promise<string> }): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const body = request.method === "POST" ? await request.text() : undefined;
    const moved = await forwardIfMoved(request, body);
    if (moved) return moved;
    const quiet = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };
    if (body === undefined) return def.status ? new Response(await def.status(new URL(request.url).searchParams), { status: 200, headers: { ...quiet, "Content-Type": "text/plain; charset=utf-8" } }) : new Response(null, { status: 405 });
    const person = body.length <= 16 * 1024 ? await def.read(new URLSearchParams(body).get("signed_request")) : null;
    if (!person) {
      await refusedWebhook(ctx, request);
      return new Response(null, { status: 401 });
    }
    const answer = await def.handler(ctx, person);
    await acceptedWebhook(ctx, request);
    return answer ? new Response(JSON.stringify(answer), { status: 200, headers: { ...quiet, "Content-Type": "application/json" } }) : new Response(null, { status: 200, headers: quiet });
  });
}

/**
 * The address in a notice's List-Unsubscribe header (RFC 8058). A mail program's own Unsubscribe button
 * POSTs here with the signed token in the address, and only a POST changes anything. A GET (a person or a
 * link scanner opening the address) is sent to the app's page, which asks before doing anything. The
 * token is the only authorization, checked by `post`; the answer is the same whatever it found.
 */
export function oneClickUnsubscribe(def: { post: (ctx: ActionCtx, token: string) => Promise<void>; page: (token: string) => string | null }): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const moved = await forwardIfMoved(request);
    if (moved) return moved;
    const token = new URL(request.url).searchParams.get("t") ?? "";
    if (!token || token.length > 200) return new Response(null, { status: 400 });
    if (request.method === "POST") {
      await def.post(ctx, token);
      return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
    }
    const page = def.page(token);
    return page ? new Response(null, { status: 302, headers: { Location: page, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }) : new Response("Not found.", { status: 404 });
  });
}

/**
 * A GET for a stored file, served only for a request whose address the deployment signed and that has
 * not expired. `verify` decides; anything it refuses is a plain 404, so a wrong id, a wrong signature
 * and an expired address cannot be told apart.
 */
export function signedFileRoute(def: { verify: (request: Request, now: number) => Promise<boolean>; handler: (ctx: ActionCtx, request: Request, now: number) => Promise<Response | null> }): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const moved = await forwardIfMoved(request);
    if (moved) return moved;
    const now = Date.now();
    if (!(await def.verify(request, now))) return new Response("Not found.", { status: 404 });
    return (await def.handler(ctx, request, now)) ?? new Response("Not found.", { status: 404 });
  });
}

/** One request to the Selestial API, as the route handler is given it. The body is the raw text, unparsed. */
export type ApiCall = {
  requestId: string;
  method: string;
  pathname: string;
  search: URLSearchParams;
  authorization: string | null;
  idempotencyKey: string | null;
  contentType: string | null;
  body: string | null;
  /** The body was larger than the API accepts; it was not read. */
  tooLarge: boolean;
};
export type ApiAnswer = { status: number; body: string; headers?: Record<string, string> };

/**
 * The Selestial API's HTTP entry (/v1/…, docs/developer/00-architecture.md). Every request gets a request id, a
 * JSON answer that is never cached, and nothing from the request is logged here. The handler decides everything
 * else through internal functions; the API never reaches a company function or a Convex function by name. A
 * browser cannot call it: no CORS headers are ever sent, because API keys are server-side credentials.
 */
export function apiRoute(def: { maxBodyBytes: number; handler: (ctx: ActionCtx, call: ApiCall) => Promise<ApiAnswer> }): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const requestId = publicId("req");
    const declared = Number(request.headers.get("content-length") ?? "0");
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    let body: string | null = null;
    let tooLarge = hasBody && Number.isFinite(declared) && declared > def.maxBodyBytes;
    if (hasBody && !tooLarge) {
      body = await request.text();
      if (new TextEncoder().encode(body).length > def.maxBodyBytes) {
        tooLarge = true;
        body = null;
      }
    }
    const moved = await forwardIfMoved(request, body ?? undefined);
    if (moved) return moved;
    const url = new URL(request.url);
    let answer: ApiAnswer;
    try {
      answer = await def.handler(ctx, {
        requestId,
        method: request.method,
        pathname: url.pathname,
        search: url.searchParams,
        authorization: request.headers.get("authorization"),
        idempotencyKey: request.headers.get("idempotency-key"),
        contentType: request.headers.get("content-type"),
        body,
        tooLarge,
      });
    } catch {
      answer = { status: 500, body: JSON.stringify({ error: { type: "server_error", code: "internal_error", message: "Something went wrong on Selestial's side. Nothing was saved; try again with the same Idempotency-Key.", request_id: requestId } }) };
    }
    return new Response(answer.body, {
      status: answer.status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Selestial-Request-Id": requestId, ...(answer.headers ?? {}) },
    });
  });
}

/**
 * A POST that only another part of Selestial calls, holding the secret named by `secretEnv` (at least 32 characters)
 * as a bearer token. While `open()` is false, or for a wrong or missing secret, it answers a plain 404, so the route
 * cannot be told apart from one that does not exist. The handler gets the parsed JSON body (null if it was not JSON).
 */
export function sharedSecretRoute(def: { secretEnv: string; open: () => boolean; handler: (ctx: ActionCtx, body: Record<string, unknown> | null) => Promise<unknown> }): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
    const secret = process.env[def.secretEnv]?.trim() ?? "";
    const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!def.open() || secret.length < 32 || !sameSecret(given, secret)) return new Response(JSON.stringify({ ok: false, words: "Not found." }), { status: 404, headers });
    const parsed: unknown = await request.json().catch(() => null);
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    return new Response(JSON.stringify(await def.handler(ctx, body)), { status: 200, headers });
  });
}

/**
 * A public GET that says whether THIS backend is alive (GET /health). It is never passed on to another
 * backend, takes nothing from the request, and its handler must answer with reason codes only.
 */
/**
 * GET /status, what the public status page shows (convex/operations.ts publicStatus): a state for each part of Selestial
 * and nothing else. Open to anyone, so the handler returns fixed codes and times, never a company, a count or a detail.
 */
export function publicStatusRoute(def: { handler: (ctx: ActionCtx) => Promise<{ parts: Record<string, { state: "ok" | "trouble"; since: number | null }> }> }): PublicHttpAction {
  return httpAction(async (ctx) => {
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
    try {
      return new Response(JSON.stringify(await def.handler(ctx)), { status: 200, headers });
    } catch {
      return new Response(JSON.stringify({ parts: null }), { status: 503, headers });
    }
  });
}

export function selfCheckRoute(def: { handler: (ctx: ActionCtx) => Promise<{ ok: boolean; reasons: string[] }> }): PublicHttpAction {
  return httpAction(async (ctx) => {
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
    try {
      const answer = await def.handler(ctx);
      return new Response(JSON.stringify(answer.ok ? { ok: true } : { ok: false, reasons: answer.reasons }), { status: answer.ok ? 200 : 503, headers });
    } catch {
      return new Response(JSON.stringify({ ok: false, reasons: ["check_failed"] }), { status: 503, headers });
    }
  });
}

// ── Portal links: a cleaner, or a subcontractor company's contact, acting on their own records ────

export type PortalAccess = {
  link: Doc<"portalLinks">;
  linkState: PortalLinkState;
  company: Doc<"companies">;
  companyId: Id<"companies">;
  /** Set for a cleaner's link. */
  cleaner: Doc<"cleaners"> | null;
  /** Set for a subcontractor contact's link. */
  subcontractor: Doc<"subcontractors"> | null;
};

async function portalAccess(ctx: QueryCtx | MutationCtx, token: string): Promise<PortalAccess> {
  const link = await portalLinkForToken(ctx, token);
  const company = link ? await ctx.db.get(link.companyId) : null;
  const cleaner = link?.cleanerId ? await ctx.db.get(link.cleanerId) : null;
  const subcontractor = link?.subcontractorId ? await ctx.db.get(link.subcontractorId) : null;
  // A token that names nothing, or whose person left its company, gets the same "Not found." whatever was wrong.
  if (!link || !company) notFound();
  refuseGone(company);
  if (link.holder === "cleaner" && (!cleaner || cleaner.companyId !== link.companyId)) notFound();
  if (link.holder === "subcontractor" && (!subcontractor || subcontractor.companyId !== link.companyId)) notFound();
  return { link, linkState: portalLinkState(link, Date.now()), company, companyId: link.companyId, cleaner, subcontractor };
}

/**
 * A read through a portal link. The token is the only authorization: no id in the arguments is trusted, and
 * everything the handler reads must hang off `ctx.link` and its person. Reading changes nothing, so opening
 * a link (or a phone or mail scanner previewing it) does nothing. An expired or revoked link still reaches
 * the handler so the page can say so; the handler decides what such a link may still see (nothing private).
 */
export function portalQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & PortalAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      return def.handler({ ...ctx, ...(await portalAccess(ctx, token)) }, rest as ObjectType<V>);
    },
  } as any);
}

const PORTAL_CLOSED: Record<Exclude<PortalLinkState, "active">, string> = {
  expired: "This link has expired. Ask the office for a new one.",
  revoked: "This link is no longer active.",
};

/** One named action through a portal link. Refused unless the link is active right now and lists the action. */
export function portalMutation<V extends AnyValidators, R>(def: {
  action: PortalAction;
  args: V;
  handler: (ctx: MutationCtx & PortalAccess, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { token: string }, R> {
  return mutation({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const access = await portalAccess(ctx, token);
      if (access.linkState !== "active") throw userError(PORTAL_CLOSED[access.linkState], "not_allowed");
      if (!linkAllows(access.link, def.action)) notAllowed();
      // An ended engagement keeps its history, and its links do nothing more.
      if (access.cleaner?.status === "ended") throw userError("This engagement has ended, so this link no longer changes anything.", "not_allowed");
      if (access.subcontractor?.status === "ended") throw userError("This working relationship has ended, so this link no longer changes anything.", "not_allowed");
      const result = await def.handler({ ...ctx, ...access }, rest as ObjectType<V>);
      await notePortalAction(ctx, access.link, def.action);
      return result;
    },
  } as any);
}

// ── My Work: a cleaner signed in, acting on their own work in one company ─────────────────────────

export type CleanerAccess = SignedIn & {
  account: Doc<"cleanerAccounts">;
  cleaner: Doc<"cleaners">;
  company: Doc<"companies">;
  companyId: Id<"companies">;
};

/**
 * The signed-in person's binding to a cleaner in this company (convex/lib/field/accounts.ts). A binding grants
 * that cleaner's own work and nothing else: it is not a membership, carries no role, and no company query or
 * mutation accepts it. A person without a live binding gets the same "Not found." as a company that does not exist.
 */
async function cleanerAccess(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<CleanerAccess> {
  const who = signedIn(await requireIdentity(ctx));
  const accounts = await ctx.db
    .query("cleanerAccounts")
    .withIndex("by_user", (q) => q.eq("userId", who.userId))
    .take(50);
  const account = accounts.find((row) => row.companyId === companyId && row.issuer === who.issuer && row.revokedAt === undefined);
  if (!account) notFound();
  const company = await ctx.db.get(companyId);
  const cleaner = await ctx.db.get(account.cleanerId);
  if (!company || !cleaner || cleaner.companyId !== companyId) notFound();
  refuseGone(company);
  return { ...who, account, cleaner, company, companyId };
}

/** A read in My Work. Reading changes nothing. */
export function cleanerQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & CleanerAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { companyId: Id<"companies"> }, R> {
  return query({
    args: { companyId: v.id("companies"), ...def.args },
    handler: async (ctx: QueryCtx, args: { companyId: Id<"companies"> }) => {
      const { companyId, ...rest } = args;
      return def.handler({ ...ctx, ...(await cleanerAccess(ctx, companyId)) }, rest as ObjectType<V>);
    },
  } as any);
}

/** A write in My Work. An ended engagement keeps its history and changes nothing more. */
export function cleanerMutation<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: MutationCtx & CleanerAccess, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { companyId: Id<"companies"> }, R> {
  return mutation({
    args: { companyId: v.id("companies"), ...def.args },
    handler: async (ctx: MutationCtx, args: { companyId: Id<"companies"> }) => {
      const { companyId, ...rest } = args;
      const access = await cleanerAccess(ctx, companyId);
      if (access.cleaner.status === "ended") throw userError("This engagement has ended, so nothing here can be changed.", "not_allowed");
      if (access.company.suspendedAt) throw userError("This company's account is not available right now.", "not_allowed");
      return def.handler({ ...ctx, ...access }, rest as ObjectType<V>);
    },
  } as any);
}

// ── Booking links: a customer working on their own booking without an account ────────────────────

export type BookingAccess = {
  /** The session the token names and its company, or null when the token names nothing open. */
  booking: { session: Doc<"bookingSessions">; company: Doc<"companies">; open: boolean } | null;
};

/**
 * A read through a customer's booking link. The token is the only authorization: no id in the arguments
 * is trusted, and everything the handler shows must hang off `ctx.booking`. A malformed, unknown, revoked
 * or expired token all arrive as null or as `open: false`, so the page can say the link has ended without
 * saying why. Reading changes nothing.
 */
export function bookingQuery<V extends AnyValidators, R>(def: {
  args: V;
  handler: (ctx: QueryCtx & BookingAccess, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const found = await sessionForToken(ctx, token);
      const company = found ? await ctx.db.get(found.session.companyId) : null;
      // A company being deleted: the booking link has ended, the same as a revoked one.
      const live = company && !isClosing(company) ? company : null;
      return def.handler({ ...ctx, booking: found && live ? { session: found.session, company: live, open: found.open } : null }, rest as ObjectType<V>);
    },
  } as any);
}

export type BookingWrite = { session: Doc<"bookingSessions">; company: Doc<"companies">; companyId: Id<"companies"> };

/**
 * One change through a customer's booking link. Refused unless the token names an open session. Each
 * session may make a limited number of changes in ten minutes; past it the call answers with a refusal
 * instead of throwing, so the count is kept.
 */
export function bookingMutation<V extends AnyValidators, R>(def: {
  args: V;
  /** Changes a confirmed or cancelled booking may still make (managing it). Default: none. */
  afterConfirmation?: boolean;
  handler: (ctx: MutationCtx & BookingWrite, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { token: string }, R | { refused: string }> {
  return mutation({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const found = await sessionForToken(ctx, token);
      const company = found ? await ctx.db.get(found.session.companyId) : null;
      if (!found || !company) notFound();
      refuseGone(company);
      if (!found.open) throw userError("This booking link has ended. Start a new booking, or contact the company.", "not_allowed");
      const closed = found.session.status === "confirmed" || found.session.status === "requested" || found.session.status === "cancelled" || found.session.status === "needs_attention";
      if (closed && !def.afterConfirmation) throw userError("This booking is already sent, so it can't be changed here.", "not_allowed");
      if (!(await allow(ctx, `booking:${found.session._id}`, 240, 10 * 60_000))) return { refused: "Too many changes in a short time. Wait a minute and try again." };
      // A session marked abandoned while its link was still open (before platform review P2-079) is picked up again
      // by the customer's next change, so it can be finished instead of accepting changes it can never confirm.
      let session = found.session;
      if (session.status === "abandoned") {
        await ctx.db.patch(session._id, { status: "active", updatedAt: Date.now() });
        session = (await ctx.db.get(session._id))!;
      }
      return def.handler({ ...ctx, session, company, companyId: company._id }, rest as ObjectType<V>);
    },
  } as any);
}

// ── Sales links: a customer opening a proposal or a signing request, or an assessor their findings ──

/** Every Sales link resolver returns the company with the record it names. */
function companyOfLink(link: unknown): Doc<"companies"> | null {
  const company = link && typeof link === "object" ? (link as { company?: Doc<"companies"> }).company : undefined;
  return company ?? null;
}

/**
 * A read or action through a Sales link (convex/lib/sales/links.ts). `resolve` turns the verified public
 * id into the record the link names; the token is the only authorization, and everything the handler
 * shows must hang off what `resolve` returned. A wrong signature, an unknown id and a deployment with no
 * secret all arrive as null, so the page cannot tell them apart.
 */
export function salesLinkQuery<V extends AnyValidators, R, T>(def: {
  kind: LinkKind;
  resolve: (ctx: QueryCtx, publicId: string) => Promise<T | null>;
  args: V;
  handler: (ctx: QueryCtx & { link: T | null }, args: ObjectType<V>) => R;
}): RegisteredQuery<"public", ObjectType<V> & { token: string }, R> {
  return query({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: QueryCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const publicId = await publicIdFor(def.kind, token);
      const link = publicId ? await def.resolve(ctx, publicId) : null;
      refuseGone(companyOfLink(link));
      return def.handler({ ...ctx, link }, rest as ObjectType<V>);
    },
  } as any);
}

/** One action through a Sales link. Refused as "Not found." unless the token names a record. */
export function salesLinkMutation<V extends AnyValidators, R, T>(def: {
  kind: LinkKind;
  resolve: (ctx: MutationCtx, publicId: string) => Promise<T | null>;
  args: V;
  handler: (ctx: MutationCtx & { link: T }, args: ObjectType<V>) => R;
}): RegisteredMutation<"public", ObjectType<V> & { token: string }, R> {
  return mutation({
    args: { token: v.string(), ...def.args },
    handler: async (ctx: MutationCtx, args: { token: string }) => {
      const { token, ...rest } = args;
      const publicId = await publicIdFor(def.kind, token);
      const link = publicId ? await def.resolve(ctx, publicId) : null;
      if (!link) notFound();
      refuseGone(companyOfLink(link));
      return def.handler({ ...ctx, link }, rest as ObjectType<V>);
    },
  } as any);
}
