/**
 * Chat's tools for what stops an agent: its permission is Off, it is paused, the company's area or hours refuse the work,
 * its email isn't on. And the approvals and details that hold up an agreement, a post, a role or a former client. Each is
 * the screen's own function (screens.ts), with its own role check. A setting that lets an agent do more, and anything
 * that writes to someone, is approved first with what changes; pausing an agent is done at once.
 */
import type { Doc } from "../../_generated/dataModel";
import { load } from "../agreements/store";
import { normalizePostalCode } from "../coverage";
import { AGENT_PROFILES } from "../departments";
import { ACTIONS, actionDef, initialLevel, LEVELS, type Level } from "../permissionCatalog";
import { businessSettingsOf, revisionOf } from "../settings/business";
import { AGENTS, type Agent } from "../statuses";
import { atLocalMinute } from "../time";
import { nameOf, when } from "./describe";
import { type Field, stableHash } from "./fields";
import { localDay, localInstant } from "./localDay";
import { choice, HOURS, ID, rowOf, text, weekOf } from "./recordTools";
import { attempt, perform, refused, rehearse, type ScreenArgs, type ScreenName } from "./screens";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const PERMISSIONS = { href: "/app/settings/agents", label: "Agent permissions" };
const LEVEL_WORDS: Record<Level, string> = { off: "Off", propose: "Ask me first", execute_and_report: "Act and tell me", execute: "Act" };
const AGENT = choice("The agent.", AGENTS);
const agentName = (agent: unknown) => AGENT_PROFILES[agent as Agent].name;

const approve = (summary: string, lines: (string | null | false | undefined)[], bound: unknown): Outcome => ({ status: "needs_approval", preview: { summary, lines: lines.filter((line): line is string => Boolean(line)), bindsTo: stableHash(bound) } });

/** Asks for approval only of something that would go through. */
async function ready<N extends ScreenName>(ctx: ToolCtx, screen: N, args: ScreenArgs<N>, then: () => Outcome | Promise<Outcome>): Promise<Outcome> {
  const tried = await rehearse(ctx, screen, args);
  return tried.ok ? then() : refused(tried.why);
}

function permissionArgs(ctx: ToolCtx, args: Record<string, unknown>) {
  const until = args.until ? atLocalMinute(localDay(args.until as string, ctx.company.timezone), 23 * 60 + 59, ctx.company.timezone) : undefined;
  return {
    action: args.action as string,
    level: args.level as Level,
    ...(args.perActionDollars !== undefined ? { perActionCents: Math.round((args.perActionDollars as number) * 100) } : {}),
    ...(args.perDayDollars !== undefined ? { perDayCents: Math.round((args.perDayDollars as number) * 100) } : {}),
    ...(until !== undefined ? { until } : {}),
  };
}

/** The area as it would be saved: the whole lists, from what the person asked to add or take away. */
function areaAfter(ctx: ToolCtx, args: Record<string, unknown>) {
  const now = businessSettingsOf(ctx.company);
  const list = (value: unknown) => ((value as string[] | undefined) ?? []).map((zip) => normalizePostalCode(zip));
  const [add, remove, exclude, allow] = [list(args.addZips), list(args.removeZips), list(args.excludeZips), list(args.stopExcludingZips)];
  const excluded = [...new Set([...now.excludedAreas.filter((zip) => !allow.includes(zip) && !add.includes(zip)), ...exclude])];
  const served = [...new Set([...now.serviceAreas.filter((zip) => !remove.includes(zip) && !exclude.includes(zip)), ...add])];
  return { now, args: { expectedRevision: revisionOf(ctx.company), serviceAreas: served, excludedAreas: excluded, radii: now.radii } };
}

type Signer = { party: string; email?: string; name?: string };

async function signersFor(ctx: ToolCtx, args: Record<string, unknown>): Promise<{ agreement: Doc<"agreements">; parties: Doc<"agreements">["parties"] } | string> {
  const agreement = await load({ ...ctx, companyId: ctx.company._id } as unknown as Parameters<typeof load>[0], args.agreementId as string);
  const parties = structuredClone(agreement.parties);
  for (const signer of args.signers as Signer[]) {
    const wanted = signer.party.toLowerCase();
    const party = parties.find((row) => row.role.toLowerCase() === wanted || row.name.toLowerCase() === wanted);
    if (!party) return `"${signer.party}" isn't a party to it. The parties: ${parties.map((row) => `${row.name} (${row.role})`).join(", ")}.`;
    if (signer.email) party.email = signer.email;
    if (signer.name) party.name = signer.name;
  }
  return { agreement, parties };
}

function payOf(args: Record<string, unknown>): ScreenArgs<"hiringNeeds.setCompensation">["pay"] | null {
  if (args.hourlyDollars !== undefined && args.sharePercent === undefined) return { kind: "hourly", hourlyCents: Math.round((args.hourlyDollars as number) * 100) };
  if (args.sharePercent !== undefined && args.hourlyDollars === undefined) return { kind: "share", shareBps: Math.round((args.sharePercent as number) * 100) };
  return null;
}

const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const at = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const hoursWords = (windows: { weekday: number; startMinute: number; endMinute: number }[]) => (windows.length ? [...windows].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute).map((row) => `${WEEK[row.weekday]} ${at(row.startMinute)} to ${at(row.endMinute)}`).join(", ") : "any time");

export const CONTROL_TOOLS: ChatTool[] = [
  // ── What an agent may do ──
  {
    name: "agent_permissions",
    area: "admin",
    label: "Reading what the agents may do",
    description: "What one agent may do and at what level (Off, Ask me first, Act and tell me, Act), with each action's key and its limits, and whether the agent is paused. Read it when work was refused because a permission is off, then offer set_agent_permission.",
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: { agent: AGENT } },
    run: async (ctx, args) => {
      const rows = await ctx.db.query("permissions").withIndex("by_company_action", (q) => q.eq("companyId", ctx.company._id)).take(500);
      const actions = ACTIONS.filter((def) => def.agent === args.agent).map((def) => {
        const row = rows.find((item) => item.action === def.key);
        return { action: def.key, does: def.label, level: LEVEL_WORDS[row?.level ?? initialLevel(def)], highest: LEVEL_WORDS[def.ceiling], ...(row?.perActionCents !== undefined ? { mostEach: `$${(row.perActionCents / 100).toFixed(2)}` } : {}), ...(row?.perDayCents !== undefined ? { mostPerDay: `$${(row.perDayCents / 100).toFixed(2)}` } : {}), ...(row?.until ? { until: when(row.until, ctx.company.timezone) } : {}) };
      });
      return { status: "done", summary: `${agentName(args.agent)} has ${actions.length} permissions`, data: { agent: args.agent, paused: ctx.company.pausedAgents.includes(args.agent as Agent), actions }, link: PERMISSIONS };
    },
  },
  {
    name: "set_agent_permission",
    label: "Changing the permission",
    description: "Change what an agent may do for one action (keys from agent_permissions), for the Owner, who approves exactly what changes. Offer it when an agent couldn't do what was asked because the permission is off; suggest Ask me first unless they want it to act on its own. An action with money needs both limits, from the Owner.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { action: { type: "string", max: 80 }, level: choice("off; propose (Ask me first); execute_and_report (Act and tell me); execute (Act).", LEVELS), perActionDollars: { type: "number", optional: true, min: 0, max: 1_000_000 }, perDayDollars: { type: "number", optional: true, min: 0, max: 1_000_000 }, until: text("Last day it holds, YYYY-MM-DD, then back to Ask me first.", 10) } },
    preview: (ctx, args) =>
      attempt(async () => {
        const def = actionDef(args.action as string);
        if (!def) return refused("That isn't an action an agent can take. agent_permissions lists them.");
        const input = permissionArgs(ctx, args);
        const seen = await rehearse(ctx, "previewPermission", input);
        if (!seen.ok) return refused(seen.why);
        const { result } = seen;
        if (result.refused) return refused(result.refused);
        return ready(ctx, "permissions.set", input, () => approve(`${agentName(def.agent)}: ${result.action}, ${result.from} to ${result.to}`, [result.enabling, ...result.conditions, ...result.blocked.map((words) => `Still in the way: ${words}`), result.pending.count ? result.pending.words : null], { ...input, revision: result.revision, from: result.from }));
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const input = permissionArgs(ctx, args);
        await perform(ctx, "permissions.set", input);
        const def = actionDef(input.action)!;
        return { status: "done", summary: `${agentName(def.agent)}: "${def.label}" is now ${LEVEL_WORDS[input.level]}`, data: { action: def.key, level: input.level, next: "If this stopped something the person asked for, do it now." }, link: PERMISSIONS };
      }),
  },
  {
    name: "pause_agent",
    label: "Pausing the agent",
    description: "Pause one agent at once, at the Owner's request: it starts nothing new on its own until resumed. Messages already sent can't be recalled.",
    kind: "write",
    minimumRole: "owner",
    input: { type: "object", properties: { agent: AGENT } },
    run: (ctx, args) =>
      attempt(async () => {
        const done = await perform(ctx, "companies.pauseAgent", { agent: args.agent as Agent });
        return { status: "done", summary: done.changed ? `Paused ${agentName(args.agent)}` : `${agentName(args.agent)} was already paused`, data: { agent: args.agent }, link: PERMISSIONS };
      }),
  },
  {
    name: "resume_agent",
    label: "Turning the agent back on",
    description: "Turn an agent back on when it is paused or switched off, once the Owner approves. Offer it when that is what stopped the work. Each thing it does still needs its own permission.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    input: { type: "object", properties: { agent: AGENT } },
    preview: (ctx, args) =>
      attempt(() => ready(ctx, "startAgent", { agent: args.agent as Agent }, () => approve(`Turn ${agentName(args.agent)} back on`, ["It can take new work again, at the permission levels already set.", "Anything refused while it was off isn't sent now."], { agent: args.agent, paused: ctx.company.pausedAgents.includes(args.agent as Agent) }))),
    run: (ctx, args) =>
      attempt(async () => {
        await perform(ctx, "startAgent", { agent: args.agent as Agent });
        return { status: "done", summary: `${agentName(args.agent)} is back on`, data: { agent: args.agent, next: "Carry on with what the person asked for." }, link: PERMISSIONS };
      }),
  },

  // ── Where, when and from where the company works ──
  {
    name: "set_service_area",
    label: "Changing the service area",
    description: "Change which ZIP codes the company serves, for the Owner, who approves the change. Offer it when a booking, a quote or a search is refused because a place is outside the area. Give only what to add or take away. Circles on the map are changed in Settings.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: Object.fromEntries([["addZips", "ZIP codes to serve."], ["removeZips", "ZIP codes to stop listing as served."], ["excludeZips", "ZIP codes never to work in."], ["stopExcludingZips", "ZIP codes to take off the never list."]].map(([key, description]) => [key, { type: "array", optional: true, maxItems: 200, items: { type: "string", max: 12 }, description } as Field])) },
    preview: (ctx, args) =>
      attempt(async () => {
        const after = areaAfter(ctx, args);
        const lists = (key: "serviceAreas" | "excludedAreas", more: string, fewer: string) => {
          const [added, gone] = [after.args[key].filter((zip) => !after.now[key].includes(zip)), after.now[key].filter((zip) => !after.args[key].includes(zip))];
          return [added.length ? `${more}: ${added.join(", ")}.` : null, gone.length ? `${fewer}: ${gone.join(", ")}.` : null];
        };
        const changes = [...lists("serviceAreas", "Now served", "No longer listed as served"), ...lists("excludedAreas", "Never worked in", "No longer on the never list")].filter(Boolean);
        if (!changes.length) return refused("The service area is already that way.");
        const narrows = !after.now.serviceAreas.length && !after.now.radii.length && after.args.serviceAreas.length > 0;
        return ready(ctx, "coverage.save", after.args, () => approve("Change the service area", [...changes, narrows ? "Today the company serves anywhere. After this it serves only the listed ZIP codes." : null, !after.args.serviceAreas.length && !after.args.radii.length ? "With no ZIP codes or circles left, the company serves anywhere." : null, "Visits already booked stay as they are."], after.args));
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const after = areaAfter(ctx, args);
        await perform(ctx, "coverage.save", after.args);
        return { status: "done", summary: "Changed the service area", data: { zips: after.args.serviceAreas, never: after.args.excludedAreas, circles: after.args.radii.length }, link: { href: "/app/settings/business", label: "Business settings" } };
      }),
  },
  {
    name: "set_business_hours",
    label: "Changing the business hours",
    description: "Change the hours the company works, for the Owner, who approves the change. hours is the whole week: include the days that stay the same. New bookings and moves must fall inside them; visits already booked stay.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { hours: { ...HOURS, optional: false } as Field } },
    preview: (ctx, args) =>
      attempt(async () => {
        const week = weekOf(args.hours);
        if (!week.ok) return refused(week.why);
        const now = businessSettingsOf(ctx.company);
        return ready(ctx, "settings.saveBusiness", hoursArgs(ctx, week.windows), () => approve("Change the business hours", [`From: ${hoursWords(now.hours)}.`, `To: ${hoursWords(week.windows)}.`, "Visits already booked stay as they are."], { hours: week.windows, revision: revisionOf(ctx.company) }));
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const week = weekOf(args.hours);
        if (!week.ok) return refused(week.why);
        await perform(ctx, "settings.saveBusiness", hoursArgs(ctx, week.windows));
        return { status: "done", summary: "Changed the business hours", data: { hours: hoursWords(week.windows) }, link: { href: "/app/settings/business", label: "Business settings" } };
      }),
  },
  {
    name: "turn_on_business_email",
    label: "Turning on business email",
    description: "Turn on the company's Selestial email addresses, which agents and people send from, once the Owner approves. Offer it when an email couldn't be sent because business email isn't on. For the company's own Gmail, use google_status and share_gmail_with_agents.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    input: { type: "object", properties: {} },
    preview: (ctx) => attempt(() => ready(ctx, "managedEmail.enable", {}, () => approve("Turn on business email", ["Creates the company's hiring and team addresses on Selestial, with replies coming to the Selestial inbox.", "Nothing is sent by turning it on."], { company: ctx.company._id }))),
    run: (ctx) =>
      attempt(async () => {
        await perform(ctx, "managedEmail.enable", {});
        return { status: "done", summary: "Business email is on", data: { next: "The email the person asked for can go now." }, link: { href: "/app/settings/messaging", label: "Messaging settings" } };
      }),
  },

  {
    name: "record_message_permission",
    label: "Recording their permission",
    description:
      "Record that a client, cleaner or applicant agreed to (or asked to stop) being messaged on one channel, from what the person tells you, once they approve it. Use it when a message couldn't go because no permission is on record: ask how and when they agreed, and never assume it, suggest it or word it for them. A past STOP still holds. Marketing texts need the exact wording they agreed to, which is chosen in Settings › Compliance.",
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    wholePreview: true,
    input: {
      type: "object",
      properties: {
        who: choice("Who it is.", ["customer", "cleaner", "applicant"]),
        id: ID("Their id."),
        channel: choice("Texts or emails.", ["sms", "email"]),
        about: choice("operational: visits, invoices and answers. marketing: offers. recruiting: jobs.", ["operational", "marketing", "recruiting"]),
        permission: choice("What they said.", ["granted", "withdrawn"]),
        how: choice("How they said it.", ["verbal", "paper_form", "staff"]),
        proof: { type: "string", max: 500, description: "When and how they said it, and where that is noted, in the person's words." },
      },
    },
    preview: (ctx, args) =>
      attempt(async () => {
        const found = await permissionFor(ctx, args);
        if (typeof found === "string") return refused(found);
        const channel = args.channel === "sms" ? "texts" : "emails";
        return ready(ctx, "consent.record", found.args, () =>
          approve(`Record that ${found.name} ${args.permission === "granted" ? "agreed to" : "asked to stop"} ${String(args.about)} ${channel}`, [`How: ${String(args.proof)}`, args.permission === "granted" ? "Approving says this is true. It is kept as their permission, with your name, and messages can then go to them." : "They aren't sent these from now on."], found.args),
        );
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const found = await permissionFor(ctx, args);
        if (typeof found === "string") return refused(found);
        await perform(ctx, "consent.record", found.args);
        return { status: "done", summary: `Recorded what ${found.name} said`, data: { who: found.name, permission: args.permission, ...(args.permission === "granted" ? { next: "If a message was waiting on this, send it now." } : {}) } };
      }),
  },

  // ── Agreements ──
  {
    name: "set_agreement_signers",
    label: "Updating who signs",
    description: "Put a signer's email or corrected name on an agreement that isn't out for signature. Use it when send_agreement_for_signature says an email is missing: ask the person for it. Changing a signer on an approved document means it is approved again.",
    kind: "draft",
    minimumRole: "office",
    input: { type: "object", properties: { agreementId: ID("The agreement's id."), signers: { type: "array", minItems: 1, maxItems: 10, items: { type: "object", properties: { party: { type: "string", max: 160, description: "Which party: their role (company, customer…) or name on the document." }, email: text("Their email, as the person gave it.", 200), name: text("Their name, when it changes.", 160) } } } } },
    run: (ctx, args) =>
      attempt(async () => {
        const next = await signersFor(ctx, args);
        if (typeof next === "string") return refused(next);
        await perform(ctx, "companyAgreements.setParties", { agreementId: next.agreement._id, parties: next.parties });
        const missing = next.parties.filter((row) => row.signer && !row.email).map((row) => row.name);
        const after = (await ctx.db.get(next.agreement._id))!;
        return { status: "done", summary: `Updated who signs ${next.agreement.title}`, data: { agreementId: after._id, state: after.workflow, ...(missing.length ? { stillNeedsEmailFor: missing } : {}) }, agreement: { agreementId: after._id, version: after.currentVersion } };
      }),
  },
  {
    name: "remind_signers",
    label: "Reminding the signers",
    description: "Email a reminder to the people who still have to sign an agreement, once the person approves. At most one a day.",
    kind: "write",
    minimumRole: "office",
    confirm: true,
    input: { type: "object", properties: { agreementId: ID("The agreement's id.") } },
    preview: (ctx, args) =>
      attempt(async () => {
        const agreement = await load({ ...ctx, companyId: ctx.company._id } as unknown as Parameters<typeof load>[0], args.agreementId as string);
        const tried = await rehearse(ctx, "agreementSigning.remindSigners", { agreementId: agreement._id });
        if (!tried.ok) return refused(tried.why);
        return approve(`Remind who still has to sign ${agreement.title}`, [`${tried.result.reminded} ${tried.result.reminded === 1 ? "person is" : "people are"} emailed a reminder with their signing link.`], { agreement: agreement._id, version: agreement.currentVersion, count: tried.result.reminded });
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const done = await perform(ctx, "agreementSigning.remindSigners", { agreementId: args.agreementId as string });
        return { status: "done", summary: `Reminding ${done.reminded} ${done.reminded === 1 ? "person" : "people"}`, data: { reminded: done.reminded } };
      }),
  },

  // ── Recruiter ──
  {
    name: "set_role_pay",
    label: "Approving the role's pay",
    description: "Set the pay the Owner approves for a role, which is the only pay its offers can carry. Hourly for an employee role, a share of the job for a contractor role. Use it when an offer is stopped because pay isn't approved: ask the Owner, and never suggest a number as theirs.",
    kind: "write",
    minimumRole: "owner",
    specialist: "recruiter",
    confirm: true,
    input: { type: "object", properties: { needId: ID("The role's id (hiringNeeds)."), hourlyDollars: { type: "number", optional: true, min: 0, max: 1000 }, sharePercent: { type: "number", optional: true, min: 0, max: 100 }, note: text("Anything that goes with it.", 500) } },
    preview: (ctx, args) =>
      attempt(async () => {
        const need = await rowOf(ctx, "hiringNeeds", args.needId);
        if (!need) return refused("No such role in this company.");
        const pay = payOf(args);
        if (!pay) return refused(need.engagement === "contractor" ? "Ask what share of the job's price this contractor role pays, as a percentage." : "Ask what this role pays an hour.");
        return ready(ctx, "hiringNeeds.setCompensation", { needId: need._id, pay, note: args.note as string | undefined }, () => approve(`Approve ${pay.kind === "hourly" ? `$${(pay.hourlyCents / 100).toFixed(2)} an hour` : `${pay.shareBps / 100}% of the job`} for ${need.title}`, ["Offers for this role carry this pay from now on. Offers already sent don't change.", args.note as string | undefined], { need: need._id, pay, note: args.note ?? null, was: need.compensation?.pay ?? null }));
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const need = await rowOf(ctx, "hiringNeeds", args.needId);
        const pay = payOf(args);
        if (!need || !pay) return refused("No such role in this company, or no pay given.");
        await perform(ctx, "hiringNeeds.setCompensation", { needId: need._id, pay, note: args.note as string | undefined });
        return { status: "done", summary: `Approved the pay for ${need.title}`, data: { needId: need._id }, link: { href: "/app/agents/recruiter/hiring-needs", label: "Hiring Needs" } };
      }),
  },
  {
    name: "send_job_application",
    label: "Sending the application",
    description: "Email a role's application to people by address, each with their own private link, once the person approves. The role must be open. Someone already applying is skipped.",
    kind: "write",
    minimumRole: "manager",
    specialist: "recruiter",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { needId: ID("The role's id (hiringNeeds)."), people: { type: "array", minItems: 1, maxItems: 50, items: { type: "object", properties: { email: { type: "string", max: 200 }, name: text("Their name.", 80) } } } } },
    preview: (ctx, args) =>
      attempt(async () => {
        const need = await rowOf(ctx, "hiringNeeds", args.needId);
        if (!need) return refused("No such role in this company.");
        const people = args.people as { email: string; name?: string }[];
        const tried = await rehearse(ctx, "applications.sendApplication", { needId: need._id, recipients: people });
        if (!tried.ok) return refused(tried.why);
        const going = tried.result.filter((row) => row.outcome === "sent");
        const not = tried.result.filter((row) => row.outcome !== "sent");
        if (!going.length) return refused(not.map((row) => `${row.email}: ${row.detail}`).join(" "));
        return approve(`Email the ${need.title} application to ${going.length} ${going.length === 1 ? "person" : "people"}`, [`To: ${going.map((row) => row.email).join(", ")}.`, "Each gets the company's invitation with their own private link.", ...not.map((row) => `Not sent to ${row.email}: ${row.detail}`)], { need: need._id, rev: need.rev ?? 0, to: going.map((row) => row.email) });
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const need = await rowOf(ctx, "hiringNeeds", args.needId);
        if (!need) return refused("No such role in this company.");
        const results = await perform(ctx, "applications.sendApplication", { needId: need._id, recipients: args.people as { email: string; name?: string }[] });
        const sent = results.filter((row) => row.outcome === "sent").length;
        if (!sent) return refused(results.map((row) => `${row.email}: ${row.detail}`).join(" "));
        return { status: "done", summary: `Sent the application to ${sent} ${sent === 1 ? "person" : "people"}`, data: { results }, link: { href: "/app/agents/recruiter/applicants", label: "Applicants" } };
      }),
  },
  {
    name: "add_interview_times",
    label: "Adding interview times",
    description: "Add a stretch of time someone on the team can hold interviews, once the person approves; it is cut into interview-length times. Applicants waiting for a time are then invited to pick one. Use it when interviews are held up because there are no times.",
    kind: "write",
    minimumRole: "manager",
    specialist: "recruiter",
    confirm: true,
    input: { type: "object", properties: { from: { type: "string", max: 16, description: "YYYY-MM-DDTHH:MM on the company's clock." }, to: { type: "string", max: 16, description: "YYYY-MM-DDTHH:MM, the same day." }, interviewer: text("The team member's name. The person asking when left out.", 160) } },
    preview: (ctx, args) =>
      attempt(async () => {
        const input = await interviewArgs(ctx, args);
        if (typeof input === "string") return refused(input);
        const tried = await rehearse(ctx, "interviews.addSlots", input.args);
        if (!tried.ok) return refused(tried.why);
        if (!tried.result.length) return refused("Those times are already on their interview calendar.");
        return approve(`Add ${tried.result.length} interview time${tried.result.length === 1 ? "" : "s"} with ${input.name}`, [`${when(input.args.startsAt, ctx.company.timezone)} to ${when(input.args.endsAt, ctx.company.timezone)}.`, "Applicants waiting for a time are sent the link to choose one."], { ...input.args, count: tried.result.length });
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const input = await interviewArgs(ctx, args);
        if (typeof input === "string") return refused(input);
        const made = await perform(ctx, "interviews.addSlots", input.args);
        return { status: "done", summary: `Added ${made.length} interview time${made.length === 1 ? "" : "s"}`, data: { times: made.length }, link: { href: "/app/agents/recruiter/interviews", label: "Interviews" } };
      }),
  },

  // ── Marketing ──
  {
    name: "list_marketing_posts",
    label: "Reading the posts",
    description: "A month's organic posts with their ids, words, state and what each still needs. Read it before approving or publishing one.",
    kind: "read",
    minimumRole: "manager",
    specialist: "marketing",
    input: { type: "object", properties: { month: { type: "string", max: 7, description: "YYYY-MM." } } },
    run: async (ctx, args) => {
      const month = args.month as string;
      if (!/^\d{4}-\d{2}$/.test(month)) return refused("Give the month as YYYY-MM.");
      const rows = await ctx.db.query("marketingContentItems").withIndex("by_company_month", (q) => q.eq("companyId", ctx.company._id).eq("month", month)).take(100);
      const posts = rows.filter((row) => row.state !== "archived");
      return { status: "done", summary: `${posts.length} post${posts.length === 1 ? "" : "s"} in ${month}`, data: { posts: posts.map((row) => ({ itemId: row._id, day: row.day, channel: row.channel, title: row.title, caption: row.caption, state: row.state, needs: row.needs })) }, link: { href: "/app/agents/marketing/content-creative", label: "Open Content" } };
    },
  },
  {
    name: "approve_marketing_post",
    label: "Approving the post",
    description: "Approve one draft post (itemId from list_marketing_posts) once the person has read its exact words. It isn't published by this: publish_marketing_post does that next.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { itemId: ID("The post's id.") } },
    preview: (ctx, args) =>
      attempt(async () => {
        const post = await rowOf(ctx, "marketingContentItems", args.itemId);
        if (!post) return refused("No post with that id in this company.");
        return ready(ctx, "marketingContent.approveItem", { itemId: post._id, revision: post.revision }, () => approve(`Approve the post "${post.title}"`, [post.caption, `For ${post.day}. It isn't published by approving it.`], { post: post._id, revision: post.revision }));
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const post = await rowOf(ctx, "marketingContentItems", args.itemId);
        if (!post) return refused("No post with that id in this company.");
        await perform(ctx, "marketingContent.approveItem", { itemId: post._id, revision: post.revision });
        return { status: "done", summary: `Approved "${post.title}"`, data: { itemId: post._id, next: "Not published yet. publish_marketing_post publishes or schedules it." }, link: { href: "/app/agents/marketing/content-creative", label: "Open Content" } };
      }),
  },

  // ── Retention ──
  {
    name: "ask_visit_feedback",
    label: "Asking for feedback",
    description: "Ask a client how one completed visit went, by text or email with a private link, once the person approves. A client is asked once about a visit. It follows Retention's permission: on Ask me first it then waits in Approvals.",
    kind: "write",
    minimumRole: "manager",
    specialist: "retention",
    confirm: true,
    input: { type: "object", properties: { jobId: ID("The completed visit's id.") } },
    preview: (ctx, args) =>
      attempt(async () => {
        const job = await rowOf(ctx, "jobs", args.jobId);
        if (!job) return refused("No such visit in this company.");
        const tried = await rehearse(ctx, "retentionAgent.requestFeedback", { jobId: job._id });
        if (!tried.ok) return refused(tried.why);
        if (tried.result.status === "already") return refused("They were already asked about this visit.");
        return approve(`Ask ${await nameOf(ctx, job.customerId)} how the visit on ${when(job.startsAt, ctx.company.timezone)} went`, [tried.result.status === "awaiting_approval" ? "Retention asks before writing, so the message then waits in Approvals." : "They get a short message with a private link to answer."], { job: job._id, status: tried.result.status });
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const job = await rowOf(ctx, "jobs", args.jobId);
        if (!job) return refused("No such visit in this company.");
        const done = await perform(ctx, "retentionAgent.requestFeedback", { jobId: job._id });
        const waits = done.status === "awaiting_approval";
        return { status: waits ? "proposed" : "done", summary: waits ? "The feedback request is waiting in Approvals" : "Asked for feedback", data: { caseId: done.caseId, state: done.status }, link: waits ? { href: "/app/approvals", label: "Open Approvals" } : { href: "/app/agents/retention", label: "Open Retention" } };
      }),
  },
  {
    name: "invite_client_back",
    label: "Writing to the former client",
    description: "Send a former client a message inviting them back, in words the person approves here first. Give a specific reason for them; no price, discount or anything free. It follows Retention's permission: on Ask me first it then waits in Approvals.",
    kind: "write",
    minimumRole: "manager",
    specialist: "retention",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { customerId: ID("The former client's id."), message: { type: "string", max: 1200, description: "The whole message." }, reason: { type: "string", max: 600, description: "Why them, why now." } } },
    preview: (ctx, args) =>
      attempt(async () => {
        const customer = await rowOf(ctx, "customers", args.customerId);
        if (!customer) return refused("No such client in this company.");
        const tried = await rehearse(ctx, "retentionAgent.prepareReturnOffer", { customerId: customer._id, body: args.message as string, reason: args.reason as string });
        if (!tried.ok) return refused(tried.why);
        if (!tried.result.ok) return refused(tried.result.words);
        return approve(`Invite ${customer.name} back`, [args.message as string, tried.result.words], { customer: customer._id, message: args.message, status: tried.result.status });
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const customer = await rowOf(ctx, "customers", args.customerId);
        if (!customer) return refused("No such client in this company.");
        const done = await perform(ctx, "retentionAgent.prepareReturnOffer", { customerId: customer._id, body: args.message as string, reason: args.reason as string });
        if (!done.ok) return refused(done.words);
        const waits = done.status === "awaiting_approval";
        return { status: waits ? "proposed" : "done", summary: waits ? `The message to ${customer.name} is waiting in Approvals` : `Writing to ${customer.name}`, data: { caseId: done.caseId, state: done.status, words: done.words }, link: waits ? { href: "/app/approvals", label: "Open Approvals" } : { href: "/app/agents/retention", label: "Open Retention" } };
      }),
  },
];

async function permissionFor(ctx: ToolCtx, args: Record<string, unknown>): Promise<{ name: string; args: ScreenArgs<"consent.record"> } | string> {
  const kind = args.who as "customer" | "cleaner" | "applicant";
  const row = kind === "customer" ? await rowOf(ctx, "customers", args.id) : kind === "cleaner" ? await rowOf(ctx, "cleaners", args.id) : await rowOf(ctx, "applicants", args.id);
  if (!row) return `No such ${kind === "customer" ? "client" : kind} in this company.`;
  return {
    name: row.name ?? "this applicant",
    args: { recipient: { kind, id: row._id } as ScreenArgs<"consent.record">["recipient"], channel: args.channel as "sms" | "email", category: args.about as "operational", status: args.permission as "granted", source: args.how as "verbal", evidence: args.proof as string },
  };
}

function hoursArgs(ctx: ToolCtx, hours: { weekday: number; startMinute: number; endMinute: number }[]): ScreenArgs<"settings.saveBusiness"> {
  return { expectedRevision: revisionOf(ctx.company), name: ctx.company.name, timezone: ctx.company.timezone, hours, services: businessSettingsOf(ctx.company).services };
}

async function interviewArgs(ctx: ToolCtx, args: Record<string, unknown>) {
  const team = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.company._id)).take(200)).filter((row) => row.status === "active");
  const wanted = (args.interviewer as string | undefined)?.toLowerCase();
  const found = wanted ? team.filter((row) => (row.name ?? row.email).toLowerCase().includes(wanted)) : [ctx.member];
  if (found.length !== 1) return found.length ? `Which one: ${found.map((row) => row.name ?? row.email).join(", ")}?` : `No one called "${String(args.interviewer)}" is on the team.`;
  return { name: found[0].name ?? found[0].email, args: { interviewerId: found[0]._id, startsAt: localInstant(args.from as string, ctx.company.timezone), endsAt: localInstant(args.to as string, ctx.company.timezone) } };
}
