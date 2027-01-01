/**
 * Recruiter's own pages as the owner opens them: the line people move along, everyone as a sentence, one applicant, the call,
 * the role and how it hires. Real pages over the real functions with made-up people, on a computer and on a phone.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { api } from "../../convex/_generated/api";
import type { Answers } from "../../convex/lib/recruiter/schema";
import { mockEmails } from "../../convex/lib/messaging/email";
import { mockOutbox } from "../../convex/lib/messaging/provider";
import { newOwner } from "../onboardingHarness";
import { accept, buildSearch, hiringCompany, onPath, screened, selfServeOnboarding, type Hiring } from "../screeningHarness";
import { begin, shot, sound, type Journey } from "./journey";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const ENV = { RECRUITER_SCREENING: "on", RECRUITER_AUTO_HIRING: "on", PUBLIC_FORM_SECRET: "test-only-server-secret-0123456789", ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789", EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock", SITE_ORIGIN: "https://selestial.test", APP_ORIGIN: "https://app.selestial.test", EMAIL_FROM: "Selestial <hello@mail.selestial.test>" };

describe("Recruiter's pages", () => {
  let j: Journey;
  const kept: Record<string, string | undefined> = {};
  beforeEach(async () => {
    for (const [name, value] of Object.entries(ENV)) { kept[name] = process.env[name]; process.env[name] = value; }
    mockEmails.length = 0;
    mockOutbox.length = 0;
    j = await begin();
  });
  afterEach(async () => {
    await j.close();
    for (const name of Object.keys(ENV)) { if (kept[name] === undefined) delete process.env[name]; else process.env[name] = kept[name]; }
  });

  /** One role with four openings, and people at every point of the way. */
  async function peopled(): Promise<Hiring & { ids: Record<string, string> }> {
    const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe, name: "Harbor Clean Co." });
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
      await ctx.db.patch(owner.companyId, { recruiter: { sendDays: [] } });
    });
    const s = await hiringCompany(j.t, { owner, name: "Harbor Clean Co.", openings: 4 });
    await selfServeOnboarding(s);
    await screened(s);
    const ids: Record<string, string> = {};
    const apply = async (name: string, answers: Answers = {}, options: { without?: string[] } = {}) => {
      const first = name.split(" ")[0].toLowerCase();
      ids[first] = (await s.apply(`${first}@example.test`, answers, { ...options, name })).applicationId;
      await s.settle();
    };
    await apply("Marcus Bell");
    await apply("Omar Diaz", { "f.turnover_training": false });
    await apply("Jo Wells", {}, { without: ["jobsPerWeek"] });
    await apply("Sam Ortiz", { availableHours: ["Saturday 09:00-16:00"], availableDays: ["Saturday"] });
    await apply("Lena Park", { experienceYears: 0 });
    // From here on the role skips the interview: Recruiter offers it to whoever meets everything, and the Owner has the last yes.
    await onPath(s, "skip_interview_review", { seats: 4 });
    await apply("Dana Reyes");
    await apply("Kai Moss");
    await accept(s, "dana@example.test");
    const target = (first: string) => ({ companyId: s.companyId, applicationId: ids[first] as never });
    await s.as.mutation(api.applications.decide, { ...target("omar"), decision: "hold", reason: "Wants to start in January", hold: { dueAt: Date.now() + 14 * 86_400_000 } });
    ids.ivy = (await s.begin("ivy@example.test", "Ivy Tran")).applicationId;
    await buildSearch(s);
    return { ...s, ids };
  }

  it("opens on where everyone is, and leads everywhere", async () => {
    const s = await peopled();
    const { page } = await j.open("owner-a");
    const phone = (await j.open("owner-a", PHONE)).page;
    const both = async (address: string, ready: (at: Page) => Promise<unknown>, name: string) => {
      for (const at of [page, phone]) {
        await at.goto(address);
        await ready(at);
        await sound(at, `${name}${at === phone ? " on a phone" : ""}`);
        await shot(at, at === phone ? `${name}-390` : name);
      }
    };
    await both("/app/agents/recruiter", (at) => at.getByText("Your call").waitFor(), "6-front");
    await both("/app/agents/recruiter/applicants", (at) => at.getByText("Marcus Bell").waitFor(), "6.1-everyone");
    for (const first of ["marcus", "jo", "sam", "omar", "dana", "kai", "ivy"]) await both(`/app/agents/recruiter/applicants?open=${s.ids[first]}`, (at) => at.getByTestId("your-turn").waitFor(), `6.2-${first}`);
    // The call: what is still open, situations from the work, and what happens then, on one page. Jo left one answer out.
    for (const at of [page, phone]) {
      await at.goto(`/app/agents/recruiter/applicants?open=${s.ids.jo}`);
      await at.getByRole("button", { name: "Call with a guide" }).click();
      if (at === page) await at.getByTestId("open-call").click();
      await at.getByRole("radio", { name: "Put in line" }).click();
      await sound(at, "the call");
      await shot(at, at === phone ? "6.3-call-390" : "6.3-call");
    }
    const role = `/app/agents/recruiter/hiring-setup?role=${s.needId}`;
    await both(role, (at) => at.getByText("of every job").waitFor(), "6.4-role");
    await both(`${role}&section=screening`, (at) => at.getByTestId("on-applicants").getByText("who applied").waitFor(), "6.5-requires");
    await both(`${role}&section=path`, (at) => at.getByTestId("path-standing").waitFor(), "6.6-standing");
    for (const at of [page, phone]) {
      await at.getByRole("button", { name: "Change or approve again" }).click();
      await at.getByTestId("way-skip_interview_auto").click();
      await at.getByText("What you’re approving, in full").waitFor();
      await sound(at, "choosing how it hires");
      await shot(at, at === phone ? "6.6-ways-390" : "6.6-ways");
    }
    expect(j.problems).toEqual([]);
  });

  it("says what didn't load and offers to try again, instead of loading for good", async () => {
    const s = await peopled();
    const { page } = await j.open("owner-a");
    const alert = (words: string) => page.getByRole("alert").filter({ hasText: words });
    /** Breaks some reads, opens a page, sees it say so, puts them right and presses Retry. */
    const broken = async (reads: string[], how: "fails" | "silent", at: string, words: string, name: string, back: () => Promise<unknown>) => {
      for (const read of reads) j.bridge.broken.set(read, how);
      await page.goto(at);
      await alert(words).waitFor({ timeout: 15_000 });
      await sound(page, name);
      await shot(page, name, false);
      // Pressed while it is still broken: here a read is asked for again by itself, which Convex doesn't do for one that failed.
      await Promise.all([page.waitForEvent("load"), alert(words).getByRole("button", { name: "Retry" }).click()]);
      j.bridge.broken.clear();
      await back();
      await alert(words).waitFor({ state: "detached" });
    };
    const APPLICANTS = "/app/agents/recruiter/applicants";
    const marcus = () => page.getByText("Marcus Bell").first().waitFor();
    // No answer at all, first about the list itself, then about the people on it.
    await broken(["applicantSearch:state"], "silent", APPLICANTS, "Applicants didn’t load.", "6.7-applicants-silent", marcus);
    await broken(["applicantSearch:page"], "silent", APPLICANTS, "The list didn’t load.", "6.7-list-silent", marcus);
    // An answer that is a failure.
    await broken(["applicantSearch:page"], "fails", APPLICANTS, "Part of the list didn’t load.", "6.7-list-fails", marcus);
    await broken(["applicantSearch:count"], "fails", APPLICANTS, "Not everyone could be counted.", "6.7-count-fails", marcus);
    await broken(["applicantSearch:page"], "fails", `${APPLICANTS}?layout=board`, "The board didn’t load.", "6.7-board-fails", marcus);
    await broken(["applicantSearch:review"], "fails", `${APPLICANTS}?view=decisions`, "The people waiting for a decision didn’t load.", "6.7-decisions-fail", () => page.getByText("Jo Wells").first().waitFor());
    const front = () => page.getByText("Your call").waitFor();
    await broken(["applicantSearch:count"], "fails", "/app/agents/recruiter", "Your applicants couldn’t be counted.", "6.7-front-fails", front);
    await broken(["recruiter:overview"], "silent", "/app/agents/recruiter", "Recruiter didn’t load.", "6.7-front-silent", front);

    // Preparing the searchable list fails: whoever is there is still shown, it says so, and Retry asks again.
    for (const at of [APPLICANTS, "/app/agents/recruiter"]) {
      await j.t.run(async (ctx) => {
        for (const row of await ctx.db.query("applicationSearchState").collect()) await ctx.db.delete(row._id);
      });
      j.bridge.lose = { name: "applicantSearch:ensure", when: "before" };
      await page.goto(at);
      await alert("Search over everyone isn’t ready.").waitFor();
      await (at === APPLICANTS ? marcus() : front());
      await sound(page, "the searchable list can't be prepared");
      await shot(page, `6.7-search-fails-${at === APPLICANTS ? "list" : "front"}`, false);
      const before = j.bridge.calls.filter((call) => call.name === "applicantSearch:ensure").length;
      await alert("Search over everyone isn’t ready.").getByRole("button", { name: "Retry" }).click();
      await alert("Search over everyone isn’t ready.").waitFor({ state: "detached" });
      expect(j.bridge.calls.filter((call) => call.name === "applicantSearch:ensure").length).toBe(before + 1);
    }
    await buildSearch(s);
    await page.goto(APPLICANTS);
    await page.getByTestId("everyone").waitFor();
    await marcus();
    expect(j.problems).toEqual([]);
  });

  it("reads the same in the dark theme", async () => {
    const s = await peopled();
    const { page } = await j.open("owner-a");
    const role = `/app/agents/recruiter/hiring-setup?role=${s.needId}`;
    for (const [to, at, name] of [
      ["/app/agents/recruiter", "recruiter-home", "6-front-dark"],
      ["/app/agents/recruiter/applicants", "everyone", "6.1-everyone-dark"],
      [`/app/agents/recruiter/applicants?open=${s.ids.marcus}`, "your-turn", "6.2-record-dark"],
      [role, "role-page", "6.4-role-dark"],
      [`${role}&section=screening`, "on-applicants", "6.5-requires-dark"],
      [`${role}&section=path`, "path-standing", "6.6-standing-dark"],
    ] as const) {
      await page.goto(to);
      await page.getByTestId(at).waitFor();
      await page.evaluate(() => document.documentElement.classList.add("dark"));
      await page.waitForTimeout(500);
      await sound(page, name);
      await shot(page, name);
    }
    expect(j.problems).toEqual([]);
  });
});
