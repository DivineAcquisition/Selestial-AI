/**
 * Where a notification opens. Pure, so it is unit tested (pushRoutes.test.ts). A notification carries ids only; the
 * screen it opens reads the record again through the same authorized query as any other visit, so a stale or forged
 * notification shows "Not found." and changes nothing. Opening never performs a mutation.
 */
export type PushTarget =
  | { kind: "offer"; assignmentId: string }
  | { kind: "visit"; assignmentId: string }
  | { kind: "schedule" }
  | { kind: "job"; jobId: string }
  | { kind: "approval"; approvalId: string };

export type PushData = { noticeId?: unknown; companyId?: unknown; target?: unknown };
type ContextLike = { kind: "office" | "cleaner"; companyId: string };

const ID = /^[a-z0-9]{10,64}$/i;

export function parseTarget(value: unknown): PushTarget | null {
  if (!value || typeof value !== "object") return null;
  const t = value as Record<string, unknown>;
  const id = (key: string) => (typeof t[key] === "string" && ID.test(t[key] as string) ? (t[key] as string) : null);
  switch (t.kind) {
    case "offer":
    case "visit": {
      const assignmentId = id("assignmentId");
      return assignmentId ? { kind: t.kind, assignmentId } : null;
    }
    case "schedule":
      return { kind: "schedule" };
    case "job": {
      const jobId = id("jobId");
      return jobId ? { kind: "job", jobId } : null;
    }
    case "approval": {
      const approvalId = id("approvalId");
      return approvalId ? { kind: "approval", approvalId } : null;
    }
    default:
      return null;
  }
}

export function audienceOf(target: PushTarget): "office" | "cleaner" {
  return target.kind === "job" || target.kind === "approval" ? "office" : "cleaner";
}

export function hrefFor(target: PushTarget): string {
  switch (target.kind) {
    case "offer":
    case "schedule":
      return "/cleaner/schedule";
    case "visit":
      return `/cleaner/visit/${target.assignmentId}`;
    case "job":
      return `/office/job/${target.jobId}`;
    case "approval":
      return `/office/approval/${target.approvalId}`;
  }
}

/**
 * The context and screen a notification opens, or null when this sign-in has no such context (the notification is
 * ignored: it may be for someone who used the phone before, or for access that has since ended).
 */
export function resolvePush(data: PushData | null | undefined, contexts: readonly ContextLike[]): { context: ContextLike; href: string } | null {
  if (!data || typeof data.companyId !== "string") return null;
  const target = parseTarget(data.target);
  if (!target) return null;
  const kind = audienceOf(target);
  const context = contexts.find((ctx) => ctx.kind === kind && ctx.companyId === data.companyId);
  if (!context) return null;
  return { context, href: hrefFor(target) };
}
