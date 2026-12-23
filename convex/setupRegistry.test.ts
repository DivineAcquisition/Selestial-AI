/**
 * The coverage contract: an outcome an Owner can choose has everything it needs to be real, from its questions to the page
 * its result opens on. Adding a card without its first work fails here (convex/lib/setup/registry.ts).
 */
import { readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { outputRole, OUTPUT_KINDS_KNOWN } from "./lib/activation/outputs";
import { inputsKeyOf, planFor, supporting, TEMPLATES, wantedFor, type Snapshot, type TemplateId } from "./lib/activation/plan";
import { AGENT_IDS } from "./lib/billing/catalog";
import { actionDef } from "./lib/permissionCatalog";
import { leadHeadline } from "./lib/setup/build";
import { OUTCOME_IDS, OUTCOMES } from "./lib/setup/outcomes";
import { PRIORITY_INFO } from "./lib/setup/path";
import { previewFor } from "./lib/setup/preview";
import { DECISION_FIX, questionsOf, REGISTRY } from "./lib/setup/registry";
import { allowedDuringSetup, safeSetupPath } from "./lib/setup/routes";
import { PRIORITIES, type Priority } from "./lib/setup/schema";

const plan = Object.fromEntries(AGENT_IDS.map((agent) => [agent, { ok: true, words: "" }])) as Snapshot["plan"];
const EMPTY: Snapshot = {
  now: 1_790_000_000_000,
  companyName: "Harbor Home Cleaning",
  plan,
  paused: [],
  facts: { areas: "Baltimore", categories: ["residential"], phone: null, email: null, location: "Baltimore, MD", workforce: ["employees"] },
  sales: { activeServices: 0, draftServiceId: null, bookingPageId: null, agreementId: null, openInquiries: 0, inquiryIds: [], approvedAnswers: 0, proposedAnswers: 0, firstBatchDecided: false, replyLevel: "propose" },
  recruiter: { openNeeds: 0, openNeedId: null, draftNeedId: null, inbox: "none", applications: 0, inviteLevel: "propose" },
  dispatch: { upcomingJobs: 0, uncoveredJobs: 0, uncoveredJobIds: [], readyCleaners: 0, cleanersWithoutAvailability: 0, canText: false, offerLevel: "propose" },
  retention: { completedJobs: 0, activePlans: 0, customers: 0, openCases: 0, guaranteeWritten: false, reviewLink: false, feedbackAfterFirst: true, feedbackLevel: "propose" },
  canEmail: false,
};

/** Every page the app has, as route patterns, so a link to a page that doesn't exist fails here. */
function pages(): RegExp[] {
  const root = path.resolve(__dirname, "../src/app/(product)/app");
  const out: RegExp[] = [];
  const walk = (dir: string, url: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name === "page.tsx") out.push(new RegExp(`^${url || "/app"}$`));
      if (entry.isDirectory()) walk(path.join(dir, entry.name), `${url || "/app"}/${entry.name.startsWith("[") ? "[^/]+" : entry.name}`);
    }
  };
  walk(root, "");
  return out;
}
const PAGES = pages();
const exists = (href: string) => PAGES.some((page) => page.test(href.split(/[?#]/)[0]));

describe("every selectable outcome is real", () => {
  it("has one registry entry each, and nothing extra", () => {
    expect(Object.keys(REGISTRY).sort()).toEqual([...OUTCOME_IDS].sort());
    for (const value of PRIORITIES) expect(PRIORITY_INFO.some((row) => row.id === value), value).toBe(true);
  });

  for (const id of OUTCOME_IDS) {
    it(`${id}: questions, first work, outputs, permission, preview and reachable destinations`, () => {
      const entry = REGISTRY[id];
      const priority = id as Priority;
      expect(questionsOf(id).length).toBeGreaterThan(0);

      // Its own agent does its first task, as the focus and beside another focus.
      const own = wantedFor(priority, EMPTY).map(([template]) => template).filter((template) => TEMPLATES[template].agent === OUTCOMES[id].agent);
      expect(own.length).toBeGreaterThan(0);
      for (const template of own) expect(entry.templates, template).toContain(template);
      const beside = supporting(priority, EMPTY);
      expect(beside).not.toBeNull();
      expect(entry.templates).toContain(beside);
      for (const [focus, secondary] of [[priority, []], [id === "sales" ? "quality" : "sales", [priority]]] as [Priority, Priority[]][]) {
        const planned = planFor(focus, secondary, EMPTY).filter((row) => row.agent === OUTCOMES[id].agent);
        expect(planned.some((row) => row.state === "queued" || row.blocker), `${id} beside ${focus}`).toBe(true);
      }

      // At least one thing it leaves is a draft or a decision, and every kind is classified.
      for (const kind of entry.outputs) expect(OUTPUT_KINDS_KNOWN, kind).toContain(kind);
      expect(entry.outputs.some((kind) => outputRole(kind) !== "finding")).toBe(true);
      for (const key of entry.permissions) expect(actionDef(key), key).toBeTruthy();

      // Where it opens is a real page the Owner may reach before leaving setup.
      for (const href of [...entry.destinations, OUTCOMES[id].href]) {
        expect(exists(href), `${href} is a page`).toBe(true);
        expect(allowedDuringSetup(href), `${href} is reachable in setup`).toBe(true);
        expect(safeSetupPath(href), href).toBe(href);
      }

      // A preview made from the Owner's own details, that says what it won't do.
      const preview = previewFor({ company: "Harbor Home Cleaning", priority, secondary: [], answers: {}, facts: { "company.location": "Baltimore, MD", "services.categories": ["residential"] }, access: [] }).selections[0];
      expect(preview).toMatchObject({ outcome: id, primary: true, state: "prepared" });
      expect(preview.makes).toMatch(/ will /);
      expect(preview.sections.length).toBeGreaterThan(0);
      expect(preview.limits.length).toBeGreaterThan(0);

      // Each result is named for what it is once it exists.
      for (const template of entry.templates) expect(leadHeadline(priority, { key: `activation:${template}`, source: "activation", agent: null, title: "x", state: "ready", words: "", outputs: [], action: null, retry: null })).not.toBe("x is ready");
    });
  }

  it("sends every known decision straight to where it is fixed, and that page exists and opens from setup", () => {
    for (const [key, fix] of Object.entries(DECISION_FIX)) {
      expect(exists(fix.href), key).toBe(true);
      expect(safeSetupPath(fix.href), key).toBe(fix.href);
    }
  });

  it("every blocker a first task can carry leads to a page the Owner can open from setup", () => {
    const blocked: Snapshot = { ...EMPTY, facts: { ...EMPTY.facts, areas: null, categories: [], workforce: ["employees", "contractors"] }, recruiter: { ...EMPTY.recruiter, inbox: "broken" } };
    for (const variant of [EMPTY, blocked, { ...blocked, paused: [...AGENT_IDS] }, { ...blocked, stopped: true }, { ...blocked, plan: Object.fromEntries(AGENT_IDS.map((agent) => [agent, { ok: false, words: "Not on your plan." }])) as Snapshot["plan"] }] as Snapshot[]) {
      for (const id of OUTCOME_IDS) for (const row of planFor(id as Priority, [], variant, 40)) if (row.blocker) {
        expect(exists(row.blocker.action.href), `${row.template}: ${row.blocker.action.href}`).toBe(true);
        expect(safeSetupPath(row.blocker.action.href), `${row.template}: ${row.blocker.action.href}`).toBe(row.blocker.action.href);
      }
    }
  });

  it("gives each chosen outcome a first task before any gets a second, in any order", () => {
    const rotate = <T,>(list: readonly T[], by: number) => [...list.slice(by), ...list.slice(0, by)];
    for (let by = 0; by < OUTCOME_IDS.length; by += 1) {
      const [focus, ...secondary] = rotate(OUTCOME_IDS, by) as Priority[];
      const round = planFor(focus, secondary, EMPTY);
      expect(round.length).toBeLessThanOrEqual(8);
      for (const id of OUTCOME_IDS) expect(round.some((row) => row.agent === OUTCOMES[id].agent), `${id} with ${focus} first`).toBe(true);
    }
  });

  it("notices only the answers a template reads", () => {
    const key = (template: TemplateId, over: Partial<Snapshot> = {}) => inputsKeyOf(template, { ...EMPTY, ...over });
    const monthly = { recurring: { cadence: "monthly" as const, lapseDays: null, channels: [], oneTimeCustomers: 0, plan: { exists: false, edited: false, reviewed: false, inputsKey: null } } };
    expect(key("retention.follow_up_plan", monthly)).not.toBe(key("retention.follow_up_plan"));
    for (const template of ["recruiter.role_draft", "marketing.campaign_draft", "quality.standard_draft"] as const) expect(key(template, monthly)).toBe(key(template));
  });
});
