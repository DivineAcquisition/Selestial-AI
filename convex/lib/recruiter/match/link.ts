/**
 * A list of applicants as an address, and back. A link carries the filter and nothing about anyone: words typed into
 * search are left out, because a link is copied, logged and kept in history. A part that can't be read is named, so an
 * old or mistyped link never quietly shows a different list.
 */
import type { Id } from "../../../_generated/dataModel";
import { WEEKDAYS } from "../formDefinition";
import { SOURCES, STAGES } from "../schema";
import { HOLD_KINDS, NEXT, PENDING, ROUTE_STATES, SORTS, type ApplicantFilter, type Sort } from "./schema";
import { STANDINGS } from "./shapes";

export const APPLICANTS_PATH = "/app/agents/recruiter/applicants";
const REQUIREMENTS = ["met", "unmet", "conflicting", "unknown", "review", "none"] as const;

const LISTS = { stage: ["stages", STAGES], next: ["next", NEXT], source: ["sources", SOURCES], req: ["requirement", REQUIREMENTS], result: ["standings", STANDINGS], hold: ["hold", HOLD_KINDS], path: ["routes", ROUTE_STATES] } as const;
const NUMBERS = { from: "appliedFrom", to: "appliedTo", min: "scoreMin", max: "scoreMax", exp: "experienceMin", jobs: "jobsMin", due: "holdDueBy" } as const;
const FLAGS = { overdue: "overdue", stale: "stale", norole: "unmatched" } as const;
export const FILTER_KEYS = [...Object.keys(LISTS), ...Object.keys(NUMBERS), ...Object.keys(FLAGS), "role", "closed", "days", "daymatch", "hours", "areas", "areamatch", "needs", "needsmatch", "known", "interviewer", "sort"];

export function filterParams(filter: ApplicantFilter, sort: Sort = "newest"): URLSearchParams {
  const out = new URLSearchParams();
  if (filter.needId) out.set("role", filter.needId);
  if (filter.open === false) out.set("closed", "yes");
  else if (filter.open === undefined) out.set("closed", "both");
  for (const [key, [name]] of Object.entries(LISTS)) {
    const values = filter[name as keyof ApplicantFilter] as readonly string[] | undefined;
    if (values?.length) out.set(key, values.join(","));
  }
  for (const [key, name] of Object.entries(NUMBERS)) if (filter[name] !== undefined) out.set(key, String(filter[name]));
  for (const [key, name] of Object.entries(FLAGS)) if (filter[name]) out.set(key, "yes");
  if (filter.shift) {
    out.set("days", filter.shift.days.join(","));
    out.set("daymatch", filter.shift.match);
    if (filter.shift.from !== undefined) out.set("hours", `${filter.shift.from}-${filter.shift.to}`);
  }
  if (filter.areas) {
    out.set("areas", filter.areas.values.join(","));
    out.set("areamatch", filter.areas.match);
  }
  if (filter.pending) {
    out.set("needs", filter.pending.values.join(","));
    out.set("needsmatch", filter.pending.match);
  }
  if (filter.evidence) out.set("known", filter.evidence);
  if (filter.interviewerId) out.set("interviewer", filter.interviewerId);
  if (sort !== "newest") out.set("sort", sort);
  return out;
}

export function filterHref(filter: ApplicantFilter, sort: Sort = "newest", base = APPLICANTS_PATH): string {
  const text = filterParams(filter, sort).toString();
  return text ? `${base}?${text}` : base;
}

/** The filter an address names. `unread` lists the parts that couldn't be. `open` is left alone: on that page it names the applicant shown. */
export function filterFrom(params: Pick<URLSearchParams, "get">): { filter: ApplicantFilter; sort: Sort; unread: string[]; any: boolean } {
  const unread: string[] = [];
  const filter: Record<string, unknown> = params.get("closed") === "yes" ? { open: false } : params.get("closed") === "both" ? {} : { open: true };
  let any = Boolean(params.get("closed"));
  const split = (key: string) => (params.get(key) ?? "").split(",").map((value) => value.trim()).filter(Boolean).slice(0, 200);
  const only = <T extends string>(key: string, allowed: readonly T[]): T[] => {
    const values = split(key);
    const good = values.filter((value): value is T => (allowed as readonly string[]).includes(value));
    if (good.length < values.length) unread.push(key);
    return good;
  };
  for (const [key, [name, allowed]] of Object.entries(LISTS)) {
    const good = only(key, allowed as readonly string[]);
    if (good.length) filter[name] = good;
  }
  for (const [key, name] of Object.entries(NUMBERS)) {
    const raw = params.get(key);
    if (raw === null || raw === "") continue;
    if (Number.isFinite(Number(raw))) filter[name] = Number(raw);
    else unread.push(key);
  }
  for (const [key, name] of Object.entries(FLAGS)) if (params.get(key) === "yes") filter[name] = true;
  const id = (key: string) => {
    const value = params.get(key);
    if (!value) return undefined;
    if (/^[a-z0-9]{10,64}$/i.test(value)) return value;
    unread.push(key);
    return undefined;
  };
  const role = id("role");
  if (role) filter.needId = role as Id<"hiringNeeds">;
  const interviewer = id("interviewer");
  if (interviewer) filter.interviewerId = interviewer as Id<"members">;
  const match = (key: string) => (params.get(key) === "any" ? ("any" as const) : ("all" as const));
  const days = only("days", WEEKDAYS);
  if (days.length) {
    const hours = params.get("hours");
    const found = hours ? /^(\d{1,4})-(\d{1,4})$/.exec(hours) : null;
    if (hours && !found) unread.push("hours");
    filter.shift = { days, match: match("daymatch"), ...(found ? { from: Number(found[1]), to: Number(found[2]) } : {}) };
  }
  const areas = split("areas");
  if (areas.length) filter.areas = { values: areas, match: match("areamatch") };
  const needs = only("needs", PENDING);
  if (needs.length) filter.pending = { values: needs, match: match("needsmatch") };
  const known = params.get("known");
  if (known === "complete" || known === "incomplete") filter.evidence = known;
  else if (known) unread.push("known");
  const sorted = params.get("sort");
  const sort = (SORTS as readonly string[]).includes(sorted ?? "") ? (sorted as Sort) : "newest";
  if (sorted && sorted !== sort) unread.push("sort");
  any = any || Object.keys(filter).some((key) => key !== "open");
  return { filter: filter as ApplicantFilter, sort: sort === "score" && !filter.needId ? "newest" : sort, unread, any };
}

const clock = (minute: number) => `${Math.floor(minute / 60) % 12 === 0 ? 12 : Math.floor(minute / 60) % 12}${minute % 60 ? `:${String(minute % 60).padStart(2, "0")}` : ""}${minute < 720 ? "am" : "pm"}`;

/** The filter in words, one short piece per part, as a person says it back. */
export function filterWords(filter: ApplicantFilter, names: { role?: string | null; stage?: (stage: string) => string; standing?: (standing: string) => string } = {}): string[] {
  const out: string[] = [];
  if (filter.open === false) out.push("closed");
  if (filter.needId) out.push(`role: ${names.role ?? "one role"}`);
  if (filter.unmatched) out.push("matched to no role");
  if (filter.shift) out.push(`can work ${filter.shift.match === "all" && filter.shift.days.length === 2 ? "both " : ""}${filter.shift.days.join(filter.shift.match === "all" ? " and " : " or ")}${filter.shift.from !== undefined ? `, ${clock(filter.shift.from)} to ${clock(filter.shift.to!)}` : ""}`);
  if (filter.jobsMin !== undefined) out.push(`at least ${filter.jobsMin} job${filter.jobsMin === 1 ? "" : "s"} a week`);
  if (filter.experienceMin !== undefined) out.push(`at least ${filter.experienceMin} year${filter.experienceMin === 1 ? "" : "s"} of experience`);
  if (filter.scoreMin !== undefined || filter.scoreMax !== undefined) out.push(filter.scoreMax === undefined ? `role match ${filter.scoreMin} or more` : `role match ${filter.scoreMin ?? 0} to ${filter.scoreMax}`);
  if (filter.areas) out.push(`covers ${filter.areas.values.join(filter.areas.match === "all" ? " and " : " or ")}`);
  if (filter.standings) out.push(filter.standings.map((value) => names.standing?.(value) ?? value.replace(/_/g, " ")).join(" or "));
  if (filter.requirement) out.push(`requirements ${filter.requirement.join(" or ")}`);
  if (filter.evidence) out.push(filter.evidence === "complete" ? "nothing missing" : "something missing");
  if (filter.stages) out.push(`stage: ${filter.stages.map((value) => names.stage?.(value) ?? value.replace(/_/g, " ")).join(" or ")}`);
  if (filter.next) out.push(`next step: ${filter.next.join(" or ")}`);
  if (filter.sources) out.push(`from ${filter.sources.join(" or ")}`);
  if (filter.pending) out.push(filter.pending.values.map((value) => value.replace(/_/g, " ")).join(filter.pending.match === "all" ? " and " : " or "));
  if (filter.hold) out.push(filter.hold.map((value) => (value === "hold" ? "on hold" : "on the waitlist")).join(" or "));
  if (filter.routes) out.push(`hiring path: ${filter.routes.map((value) => value.replace(/_/g, " ")).join(" or ")}`);
  if (filter.overdue) out.push("past due");
  if (filter.stale) out.push("result out of date");
  return out;
}
