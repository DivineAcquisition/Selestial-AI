/**
 * Where one agreement stands and whose turn it is, worked out from the record and nothing else. The front page, the
 * list and the agreement's own page read the same answer, so a card and the page behind it cannot disagree.
 *
 * Pure: no reads and no words. The screens say it (src/lib/app/agreements.ts); who may act is the caller's to pass in.
 */
import type { Doc } from "../../_generated/dataModel";
import { addMonths } from "./compose";
import { addDays, lifecycleStatus } from "./store";

export const RENEWAL_WINDOW_DAYS = 60;

type Signer = Doc<"agreementSignatureRequests">["signers"][number];
type Subject = Pick<Doc<"agreements">, "workflow" | "provenance" | "lifecycle" | "terms" | "archivedAt" | "standing">;

export type StandingKind =
  | "put_away"
  /** A signer's email never arrived, or the request could not be handed over. */
  | "not_arrived"
  | "declined"
  | "signing_expired"
  /** The term's end is near: it renews itself, or it ends. */
  | "renewal"
  /** Out to sign, and the company's own signature is the one missing. */
  | "your_signature"
  | "review"
  | "approved"
  | "taken_back"
  | "draft"
  | "with_signer"
  | "starts_later"
  | "in_force"
  | "ended";

/** Everything someone has to do, most pressing first. */
const ORDER: readonly StandingKind[] = ["not_arrived", "declined", "signing_expired", "renewal", "your_signature", "review", "approved", "taken_back", "draft"];
/** What each of those needs from the person: the capability that lets them do it. */
const NEEDS = { not_arrived: "send", declined: "send", signing_expired: "send", renewal: "manageRenewals", your_signature: "send", review: "approve", approved: "send", taken_back: "send", draft: "draft" } as const;

export type Standing = {
  kind: StandingKind;
  /** There is something to do, and this person's role may do it. */
  yours: boolean;
  /** Who it is about: the signer who never got it, declined, has it or signs next. */
  who: string | null;
  /** When that person opened it, else when it reached them. */
  opened: number | null;
  reached: number | null;
  /** Required answers still to give, on a draft. */
  answers: number | null;
  renewal: RenewalFacts | null;
};

export type RenewalFacts = {
  /** The day the term ends, and the agreement renews if it renews itself. */
  on: string;
  renewsItself: boolean;
  noticeDays: number | null;
  /** The last day either side can say no, when it renews itself and names its notice. */
  sayNoBy: string | null;
  /** Where the next term would end. */
  nextEnd: string | null;
};

/** When the term ends and the last day to say no. Read from the dates on the record and the notice the agreement names. */
export function renewalFacts(agreement: Pick<Doc<"agreements">, "lifecycle" | "terms">): RenewalFacts | null {
  const l = agreement.lifecycle;
  const on = l.renewalOn ?? l.expiresOn;
  if (!on || l.terminatedOn || l.supersededBy) return null;
  const renewsItself = agreement.terms.autoRenew === true;
  const days = agreement.terms.renewalNoticeDays;
  const noticeDays = typeof days === "number" && days >= 0 ? days : null;
  const months = l.termMonths ?? (typeof agreement.terms.termMonths === "number" ? agreement.terms.termMonths : undefined);
  return { on, renewsItself, noticeDays, sayNoBy: renewsItself && noticeDays !== null ? addDays(on, -noticeDays) : null, nextEnd: months ? addMonths(l.expiresOn ?? on, months) : null };
}

/** The end of its term is close enough to decide on, or has just passed on one that renews itself and nobody has said so. */
function renewalDue(agreement: Subject, facts: RenewalFacts | null, today: string): boolean {
  if (!facts || (agreement.workflow !== "signed" && agreement.provenance === "unsigned")) return false;
  if (agreement.lifecycle.effectiveOn && agreement.lifecycle.effectiveOn > today) return false;
  if (facts.on > addDays(today, RENEWAL_WINDOW_DAYS)) return false;
  return facts.on >= today || (facts.renewsItself && facts.on >= addDays(today, -RENEWAL_WINDOW_DAYS));
}

export function standingOf(agreement: Subject, input: { today: string; answers: number; signers?: readonly Signer[] | null; may: (capability: "send" | "approve" | "manageRenewals" | "draft") => boolean }): Standing {
  const { today, signers } = input;
  const renewal = renewalFacts(agreement);
  const base = { who: null, opened: null, reached: null, answers: null, renewal: null } as const;
  const say = (kind: StandingKind, over: Partial<Standing> = {}): Standing => ({ ...base, ...over, kind, yours: kind in NEEDS && input.may(NEEDS[kind as keyof typeof NEEDS]) });
  if (agreement.archivedAt !== undefined) return say("put_away");
  switch (agreement.workflow) {
    case "draft":
      return say("draft", { answers: input.answers });
    case "needs_review":
      return say("review", { answers: input.answers });
    case "approved":
      return say("approved");
    case "withdrawn":
      return say("taken_back");
    case "delivery_failed":
      return say("not_arrived");
    case "declined":
      return say("declined", { who: signers?.find((s) => s.status === "declined")?.name ?? null });
    case "expired":
      return say("signing_expired");
    case "sent":
    case "partially_signed": {
      // One Recruiter sent under the Owner's approval is on the worker's onboarding page too: a lost email isn't what stops it.
      const lost = agreement.standing ? undefined : signers?.find((s) => s.status === "bounced");
      if (lost) return say("not_arrived", { who: lost.name });
      const waiting = signers?.filter((s) => s.status !== "signed") ?? [];
      // A client who has it is who to say; the company's own signature is only what is missing when nobody else's is.
      const other = waiting.find((s) => s.role !== "company");
      const next = other ?? waiting[0];
      const facts = { who: next?.name ?? null, opened: next?.viewedAt ?? null, reached: next?.deliveredAt ?? null };
      return !other && next ? say("your_signature", facts) : say("with_signer", facts);
    }
    case "signed":
      break;
  }
  if (renewalDue(agreement, renewal, today)) return say("renewal", { renewal });
  const life = lifecycleStatus(agreement, today, RENEWAL_WINDOW_DAYS);
  if (life === "not_started") return say("starts_later", { renewal });
  return say(life === "expired" || life === "terminated" || life === "superseded" ? "ended" : "in_force", { renewal });
}

/** Most pressing first; within one kind, the soonest day to act on. */
export function byUrgency(a: { standing: Standing; updatedAt: number }, b: { standing: Standing; updatedAt: number }): number {
  const rank = (s: Standing) => (ORDER.indexOf(s.kind) === -1 ? ORDER.length : ORDER.indexOf(s.kind));
  const day = (s: Standing) => s.renewal?.sayNoBy ?? s.renewal?.on ?? "9999";
  return rank(a.standing) - rank(b.standing) || day(a.standing).localeCompare(day(b.standing)) || b.updatedAt - a.updatedAt;
}
