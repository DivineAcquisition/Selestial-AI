/**
 * The pieces of a launch, from the Owner's decisions. Pure: the review screen, the server and the tests list the same ones.
 * There is no limit on how many: each piece is its own small job, so a company with fourteen services gets fourteen, and
 * one that can't finish never takes another's place.
 */
import { CHECKLIST, type Row } from "./checklist";
import { IMAGE_SLOTS, VIDEO_SLOTS, type Line } from "./creative/concepts";
import { agreementTypes, lineOf, type LaunchFacts } from "./facts";
import type { Authorize, Decisions } from "./schema";
import { choiceFor, STANDARD_FOR } from "../configure/catalog";
import { stateName } from "../usStates";

export type Piece = { key: string; row: Row; kind: string; title: string; order: number; about: Record<string, string>; after: string[]; needs: Authorize | null };

export const LINE_WORDS: Record<Line, { form: string; role: string; who: string }> = {
  residential: { form: "Home booking page", role: "Home cleaner application", who: "homes" },
  commercial: { form: "Commercial walkthrough page", role: "Commercial cleaner application", who: "businesses" },
};

/** A starter workflow: one Selestial builds in Workflow Builder, or one an agent already does by itself. */
export type Starter = { key: string; area: "Sales" | "Recruiter" | "Dispatch" | "Quality and Care" | "Retention"; title: string; line?: Line } & ({ by: "workflow"; template: string } | { by: "agent"; agent: "sales" | "recruiter" | "quality" | "customer-care"; does: string; href: string });
export const STARTERS: readonly Starter[] = [
  { key: "inquiry", area: "Sales", title: "Answer a new inquiry", by: "workflow", template: "respond_to_inquiry" },
  { key: "open_quote", area: "Sales", title: "Follow up on an open quote", by: "workflow", template: "follow_up_open_quote" },
  { key: "unfinished_booking", area: "Sales", title: "Recover an unfinished booking", by: "agent", agent: "sales", does: "Your booking page lists people who stopped part-way, with a link they can finish from. A person sends it.", href: "/app/agents/sales/booking-forms?panel=sessions" },
  { key: "walkthrough", area: "Sales", title: "Schedule a commercial walkthrough", line: "commercial", by: "workflow", template: "schedule_walkthrough" },
  { key: "proposal", area: "Sales", title: "Follow up on a proposal", line: "commercial", by: "workflow", template: "commercial_proposal_follow_up" },
  { key: "application_received", area: "Recruiter", title: "Read a new application", by: "agent", agent: "recruiter", does: "Recruiter files each application under its role and screens it against your own criteria. You decide.", href: "/app/agents/recruiter/applicants" },
  { key: "application_reminder", area: "Recruiter", title: "Remind someone to finish applying", by: "workflow", template: "remind_applicants" },
  { key: "applicant_invitation", area: "Recruiter", title: "Invite a reviewed applicant", by: "agent", agent: "recruiter", does: "When you decide to interview someone, Recruiter sends them your open times.", href: "/app/agents/recruiter/playbook" },
  { key: "interview_reminder", area: "Recruiter", title: "Remind about an interview", by: "agent", agent: "recruiter", does: "Recruiter reminds each person before the interview they booked.", href: "/app/agents/recruiter/playbook" },
  { key: "cleaner_onboarding", area: "Recruiter", title: "Start an approved cleaner's onboarding", by: "agent", agent: "recruiter", does: "Onboarding opens when someone accepts your offer.", href: "/app/agents/recruiter/onboarding-readiness" },
  { key: "acceptance", area: "Dispatch", title: "Ask cleaners to accept a visit", by: "workflow", template: "request_acceptance" },
  { key: "visit_reminder", area: "Dispatch", title: "Remind a customer of a visit", by: "workflow", template: "remind_visit" },
  { key: "arrival", area: "Dispatch", title: "Check that a cleaner arrived", by: "workflow", template: "check_arrival" },
  { key: "replacement", area: "Dispatch", title: "Find cover after a call-out", by: "workflow", template: "find_replacement" },
  { key: "completed_work", area: "Quality and Care", title: "Review completed work", by: "workflow", template: "review_work" },
  { key: "failed_inspection", area: "Quality and Care", title: "Handle a failed inspection", by: "agent", agent: "quality", does: "A visit that misses your standard opens a case in Quality, with a correction for you to approve.", href: "/app/agents/quality/cases" },
  { key: "support_request", area: "Quality and Care", title: "Work a support request", by: "agent", agent: "customer-care", does: "Care reads what a client writes, answers what your Playbook covers and brings you the rest.", href: "/app/agents/customer-care" },
  { key: "urgent", area: "Quality and Care", title: "Escalate something urgent", by: "agent", agent: "customer-care", does: "A safety, damage or theft report goes to your escalation contact at once, day or night.", href: "/app/agents/customer-care/care-setup" },
  { key: "bad_experience", area: "Quality and Care", title: "Recover a bad experience", by: "workflow", template: "recover_experience" },
  { key: "recurring_check", area: "Retention", title: "Check in with recurring customers", by: "workflow", template: "check_in_recurring" },
  { key: "referral", area: "Retention", title: "Ask a happy customer for a referral", by: "workflow", template: "ask_referral" },
];
export const PROGRAMS = ["first_clean", "protect_recurring", "win_back"] as const;
export type ProgramKey = (typeof PROGRAMS)[number];
export const PROGRAM_TITLES: Record<ProgramKey, string> = { first_clean: "First clean to repeat booking", protect_recurring: "Protect recurring customers", win_back: "Win back past customers" };

export function pieces(f: Pick<LaunchFacts, "company">, d: Decisions): Piece[] {
  const out: Piece[] = [];
  const add = (row: Row, key: string, kind: string, title: string, needs: Authorize | null, about: Record<string, string> = {}, after: string[] = []) => out.push({ key, row, kind, title, order: out.length, about, after, needs });
  const offered = d.offered.filter((id) => choiceFor(id) !== null && d.lines.includes(lineOf(id)));
  const services = offered.map((id) => `service:${id}`);
  offered.forEach((id) => add("services", `service:${id}`, "service", choiceFor(id)!.label, "services", { template: id, line: lineOf(id) }));

  const agreements: string[] = [];
  for (const type of agreementTypes(offered)) {
    for (const state of d.states.length ? d.states : [""]) {
      const key = `agreement:${type.docType}:${state || "none"}`;
      agreements.push(key);
      add("agreements", key, "agreement", `${type.label}${state ? `, ${stateName(state) ?? state}` : ""}`, "agreements", { docType: type.docType, state, templates: type.templates.join(",") });
    }
  }

  const lines = ["residential", "commercial"] as const;
  for (const line of lines) add("sales", `form:${line}`, "form", LINE_WORDS[line].form, "forms", { line }, [...services, ...agreements]);
  for (const line of lines) add("recruiter", `apply:${line}`, "apply", LINE_WORDS[line].role, "hiring", { line });

  for (const starter of STARTERS) {
    if (starter.line && !d.lines.includes(starter.line)) continue;
    add("workflows", `workflow:${starter.key}`, starter.by === "workflow" ? "workflow" : "native", starter.title, starter.by === "workflow" ? "workflows" : null, { starter: starter.key, area: starter.area });
  }

  const standards = ["standard:company", ...offered.filter((id) => STANDARD_FOR[id]).map((id) => `standard:${id}`)];
  add("quality", "standard:company", "standard", "Company standard", "standards", {}, []);
  for (const id of offered) if (STANDARD_FOR[id]) add("quality", `standard:${id}`, "standard", `Standard for ${choiceFor(id)!.label.toLowerCase()}`, "standards", { template: id }, [`service:${id}`]);
  add("quality", "notice:quality", "notice_quality", "Email: your cleaning standards", "emails", {}, standards);

  add("care", "care:address", "care_address", "Support address", "support");
  add("care", "notice:care", "notice_care", "Email: your support address is live", "emails", {}, ["care:address"]);

  add("dispatch", "dispatch:rules", "dispatch_rules", "Dispatch rules", null);
  add("dispatch", "dispatch:plan", "dispatch_plan", "Seven-day plan", null, {}, [...services, "dispatch:rules"]);

  for (const key of PROGRAMS) add("retention", `program:${key}`, "program", PROGRAM_TITLES[key], null, { program: key });

  const forms = lines.map((line) => `form:${line}`);
  for (const slot of [...IMAGE_SLOTS, ...VIDEO_SLOTS]) add("marketing", `creative:${slot}`, "creative", slot.startsWith("image") ? `Image ${slot.slice(6)}` : `Video ${slot.slice(6)}`, "media", { slot }, [...forms, ...standards]);

  add("prospector", "prospector:research", "prospector", "Research nearby businesses", "research");
  return out;
}

/** The checklist row an item belongs to, for a link back to where it lives. */
export const homeOf = (row: Row) => CHECKLIST[row].home;
