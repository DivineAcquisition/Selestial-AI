/**
 * The public waitlist form's server side, apart from Next.js so it can be tested. A request is reported as received
 * only when the backend answers that it was saved (convex/waitlist.ts join); anything else is a message the visitor sees.
 */
import type { JoinResult } from "../../../convex/waitlist";
import type { BusinessResult } from "../../../convex/lib/formVerification/words";
import type { WaitlistPlan } from "../../../convex/lib/subscriptions/waitlistOptions";

/** `verification: "failed"`: the Turnstile check refused the submission (nothing was saved); the widget makes a fresh token. */
export type WaitlistState = { status: "idle" } | { status: "done"; already: boolean; plan: WaitlistPlan } | { status: "error"; message: string; verification?: "failed" };

export type WaitlistEntry = {
  plan: string;
  name: string;
  email: string;
  companyName: string;
  phone?: string;
  teamSize: string;
  locations: string;
  revenue?: string;
  platform: string;
  reasons: string[];
  otherReason?: string;
  marketing: boolean;
  sms: boolean;
  source: string;
  attribution?: { source?: string; medium?: string; campaign?: string; landingPage?: string };
};
/** Saves one request. Null when saving is not set up in this environment. Throws when the call fails. */
export type SaveWaitlist = ((entry: WaitlistEntry & { visitorKey: string }) => Promise<JoinResult>) | null;

/** The field people never see. Only an automated form filler completes it, and it is told nothing useful. */
export const WAITLIST_TRAP = "fax";

export const WAITLIST_ERRORS = {
  closed: "The waitlist isn’t open from this page right now. Please try again soon, or book a call with our team.",
  limited: "Too many requests came from this connection. Please try again in an hour.",
  failed: "That didn’t go through. Please try again in a moment.",
} as const;

function text(form: FormData, key: string, max: number): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** `became` is told what really happened, for the server's own counts only. The visitor's answer never says "trapped". */
export async function submitWaitlist(form: FormData, visitorKey: string, save: SaveWaitlist, became: (result: BusinessResult) => void = () => undefined): Promise<WaitlistState> {
  const plan = text(form, "plan", 20) === "enterprise" ? "enterprise" : "expand";
  if (text(form, WAITLIST_TRAP, 200)) {
    became("trapped");
    return { status: "done", already: false, plan };
  }
  if (!save) {
    became("not_saved");
    return { status: "error", message: WAITLIST_ERRORS.closed };
  }
  const optional = (key: string, max: number) => text(form, key, max) || undefined;
  const entry: WaitlistEntry = {
    plan,
    name: text(form, "name", 120),
    email: text(form, "email", 200),
    companyName: text(form, "companyName", 160),
    phone: optional("phone", 40),
    teamSize: text(form, "teamSize", 20),
    locations: text(form, "locations", 20),
    revenue: optional("revenue", 20),
    platform: text(form, "platform", 30),
    reasons: form.getAll("reasons").filter((value): value is string => typeof value === "string").slice(0, 10),
    otherReason: optional("otherReason", 300),
    // Each is its own unticked box; neither is needed to join.
    marketing: form.get("marketing") === "yes",
    sms: form.get("sms") === "yes",
    source: text(form, "source", 60) || "pricing",
    attribution: { source: optional("utm_source", 120), medium: optional("utm_medium", 120), campaign: optional("utm_campaign", 120), landingPage: optional("landingPage", 120) },
  };
  try {
    const result = await save({ ...entry, visitorKey });
    became(result.status === "saved" ? (result.already ? "updated" : "saved") : result.status === "invalid" || result.status === "limited" ? result.status : "not_saved");
    if (result.status === "saved") return { status: "done", already: result.already, plan };
    if (result.status === "invalid") return { status: "error", message: result.problem };
    if (result.status === "limited") return { status: "error", message: WAITLIST_ERRORS.limited };
    return { status: "error", message: WAITLIST_ERRORS.failed };
  } catch {
    became("not_saved");
    return { status: "error", message: WAITLIST_ERRORS.failed };
  }
}
