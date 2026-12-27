/**
 * @vitest-environment edge-runtime
 *
 * Migration tutorials: only published ones reach an owner, publishing needs the steps followed in a real
 * account, a new media version reaches every screen, reports flag a tutorial for staff, and analytics hold
 * no more than which tutorial, where and what happened.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { company, refusal, start } from "../tests/harness";
import { ADMIN, staffSetup } from "../tests/trustHarness";
import { api } from "./_generated/api";
import { NOT_FOUND } from "./lib/errors";
import { LIBRARY, matches, PLACEMENTS, relatedLinkProblem, reviewDue, SETUP_SERIES, TUTORIALS, tutorialById } from "./lib/tutorials/catalog";
import { checkGuideWords, wordsOf } from "./lib/tutorials/content";
import { LESSONS_FOR_REVIEW } from "./lib/tutorials/lessons";
import { SETUP_TUTORIALS } from "./lib/tutorials/setup";

const LIBRARY_IDS = LIBRARY.map((guide) => guide.id);

const MEDIA = { version: 2, video: "https://media.example/t/v2.mp4", poster: "https://media.example/t/v2.jpg", captions: "https://media.example/t/v2.vtt", durationSeconds: 84 };

describe("The tutorial catalog", () => {
  it("gives every tutorial a stable id, sources, a check date, steps and a known placement", () => {
    const ids = new Set<string>();
    for (const tutorial of TUTORIALS) {
      expect(ids.has(tutorial.id), tutorial.id).toBe(false);
      ids.add(tutorial.id);
      expect(tutorial.sources.length, tutorial.id).toBeGreaterThan(0);
      expect(tutorial.docsCheckedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(tutorial.steps.length, tutorial.id).toBeGreaterThan(0);
      expect(tutorial.placements.every((placement) => (PLACEMENTS as readonly string[]).includes(placement))).toBe(true);
      // Nothing starts published in a release without the interface checked and the narration reviewed, except a
      // written help guide, which carries the day its steps were reviewed against Selestial's screens instead.
      if (tutorial.defaultState === "published" && !tutorial.library) expect(tutorial.interfaceVerifiedOn && tutorial.transcript).toBeTruthy();
      if (tutorial.library) {
        expect(tutorial.library.reviewedOn, tutorial.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        // Help guides are written: they never claim a recording or a narration that doesn't exist.
        expect(tutorial.media, tutorial.id).toBeNull();
        expect(tutorial.transcript, tutorial.id).toBeNull();
      }
      // Every platform export tutorial ends by sending the owner back to Selestial.
      if (tutorial.platform !== "spreadsheet" && tutorial.platform !== "selestial" && tutorial.steps.length > 1) expect(tutorial.steps.at(-1), tutorial.id).toMatch(/Selestial/);
    }
  });

  it("offers only the selected platform's export, and Selestial's own help for errors", () => {
    const jobberClients = tutorialById("jobber-export-clients")!;
    expect(matches(jobberClients, "setup.source", "jobber")).toBe(true);
    expect(matches(jobberClients, "setup.source", "housecall_pro")).toBe(false);
    // Export guidance is never offered for an unrelated validation error.
    expect(TUTORIALS.filter((tutorial) => matches(tutorial, "import.clients.missing_columns", "jobber")).map((tutorial) => tutorial.id)).toEqual(["selestial-fix-import-errors"]);
    expect(matches(tutorialById("spreadsheet-prepare-clients")!, "import.clients.upload", "jobber")).toBe(false);
  });
});

describe("Tutorial publication", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
  });
  afterEach(() => {
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  it("shows owners only published tutorials, and refuses to publish an unverified one", async () => {
    const t = start();
    const { admin } = await staffSetup(t);
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    // The company-setup videos and the help library ship published. Nothing else does until staff publish it.
    expect((await as.query(api.tutorials.published, { companyId })).map((row) => row.id)).toEqual(["setup-company", "setup-services", "setup-clients", "setup-cleaners", "setup-communication", "setup-agents", "setup-booking-form", "setup-first-booking", ...LIBRARY_IDS]);

    // Jobber's steps are from its help center but not yet followed in an account.
    await expect(admin.mutation(api.tutorials.setState, { tutorialId: "jobber-export-clients", state: "published" })).rejects.toThrow(/real account/);

    // Verified in Selestial itself, with no video yet: published as written steps, never as an empty player.
    await admin.mutation(api.tutorials.setState, { tutorialId: "spreadsheet-prepare-clients", state: "published" });
    const shown = await as.query(api.tutorials.published, { companyId });
    expect(shown.map((row) => row.id)).toEqual(["setup-company", "setup-services", "spreadsheet-prepare-clients", "setup-clients", "setup-cleaners", "setup-communication", "setup-agents", "setup-booking-form", "setup-first-booking", ...LIBRARY_IDS]);
    expect(shown.find((row) => row.id === "spreadsheet-prepare-clients")?.media).toBeNull();
    // The current recordings: the first versions of both are gone from the site.
    expect(shown.filter((row) => row.id.startsWith("setup-")).map((row) => row.media?.video)).toEqual(["/tutorials/setup-company/v3/tutorial.mp4", "/tutorials/setup-services/v2/tutorial.mp4", "/tutorials/setup-clients/v1/tutorial.mp4", "/tutorials/setup-cleaners/v2/tutorial.mp4", "/tutorials/setup-communication/v1/tutorial.mp4", "/tutorials/setup-agents/v2/tutorial.mp4", "/tutorials/setup-booking-form/v1/tutorial.mp4", "/tutorials/setup-first-booking/v1/tutorial.mp4"]);

    // With media and no reviewed transcript, a video is not published.
    await admin.mutation(api.tutorials.setState, { tutorialId: "spreadsheet-prepare-clients", state: "draft" });
    await admin.mutation(api.tutorials.setMedia, { tutorialId: "spreadsheet-prepare-clients", media: MEDIA });
    await expect(admin.mutation(api.tutorials.setState, { tutorialId: "spreadsheet-prepare-clients", state: "published" })).rejects.toThrow(/transcript/);
    await expect(admin.mutation(api.tutorials.setMedia, { tutorialId: "spreadsheet-prepare-clients", media: { ...MEDIA, video: "http://insecure.example/v.mp4" } })).rejects.toThrow(/https/);

    // An owner cannot change publication; staff functions do not even admit they exist.
    expect(await refusal(as.mutation(api.tutorials.setState, { tutorialId: "spreadsheet-prepare-clients", state: "published" }))).toBe(NOT_FOUND);
  }, 20_000); // the first test in this file also loads the whole backend

  it("records use without file contents, and flags a tutorial reported as changed", async () => {
    const t = start();
    const { admin } = await staffSetup(t);
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await admin.mutation(api.tutorials.setState, { tutorialId: "spreadsheet-prepare-clients", state: "published" });

    await as.mutation(api.tutorials.track, { companyId, tutorialId: "spreadsheet-prepare-clients", kind: "opened", placement: "import.clients.upload" });
    await expect(as.mutation(api.tutorials.track, { companyId, tutorialId: "made-up", kind: "opened", placement: "help" })).rejects.toThrow(/catalog/);
    const events = await t.run(async (ctx) => ctx.db.query("tutorialEvents").collect());
    expect(Object.keys(events[0]).sort()).toEqual(["_creationTime", "_id", "at", "companyId", "kind", "placement", "tutorialId"]);

    await as.mutation(api.tutorials.reportOutdated, { companyId, tutorialId: "spreadsheet-prepare-clients", placement: "import.clients.upload", note: "The download menu moved." });
    expect((await as.query(api.tutorials.published, { companyId })).find((row) => row.id === "spreadsheet-prepare-clients")?.reported).toBe(true);
    const list = await admin.query(api.tutorials.staffList, {});
    const row = list.find((item) => item.id === "spreadsheet-prepare-clients")!;
    expect(row.reports).toHaveLength(1);

    // Needs update takes it away from owners until it is reviewed again.
    await admin.mutation(api.tutorials.setState, { tutorialId: row.id, state: "needs_update" });
    expect((await as.query(api.tutorials.published, { companyId })).map((item) => item.id)).toEqual(["setup-company", "setup-services", "setup-clients", "setup-cleaners", "setup-communication", "setup-agents", "setup-booking-form", "setup-first-booking", ...LIBRARY_IDS]);
    await admin.mutation(api.tutorials.resolveReport, { reportId: row.reports[0].id });
    await admin.mutation(api.tutorials.setState, { tutorialId: row.id, state: "published" });
    expect((await as.query(api.tutorials.published, { companyId })).find((item) => item.id === "spreadsheet-prepare-clients")?.reported).toBe(false);

    const metrics = await admin.query(api.tutorials.metrics, { days: 30 });
    expect(metrics.tutorials.find((item) => item.id === row.id)?.counts).toMatchObject({ opened: 1, reported_outdated: 1 });
  });
});

describe("Setup guides", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
  });
  afterEach(() => {
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  it("are eight ordered guides, each beside its task, with a next step inside the app", () => {
    expect(SETUP_SERIES.map((tutorial) => [tutorial.order, tutorial.id])).toEqual([
      [1, "setup-company"],
      [2, "setup-services"],
      [3, "setup-clients"],
      [4, "setup-cleaners"],
      [5, "setup-communication"],
      [6, "setup-agents"],
      [7, "setup-booking-form"],
      [8, "setup-first-booking"],
    ]);
    for (const tutorial of SETUP_SERIES) {
      expect(tutorial.short, tutorial.id).toBeTruthy();
      // The next step is a screen in Selestial, never a page elsewhere.
      expect(tutorial.action.kind === "open" && tutorial.action.href.startsWith("/app"), tutorial.id).toBe(true);
      // A video's words are its transcript: no transcript without the steps having been followed and recorded.
      if (tutorial.transcript) expect(tutorial.interfaceVerifiedOn, tutorial.id).toBeTruthy();
    }
    // Guides 3 to 8 (setup.ts): beside the task and in both getting-started lists, published only by staff.
    expect(SETUP_TUTORIALS.map((tutorial) => tutorial.order)).toEqual([3, 4, 5, 6, 7, 8]);
    for (const tutorial of SETUP_TUTORIALS) {
      expect(tutorial.platform, tutorial.id).toBe("selestial");
      expect(TUTORIALS.some((row) => row.id === tutorial.id)).toBe(true);
      expect(tutorial.placements, tutorial.id).toEqual(expect.arrayContaining(["help", "home.getting_started"]));
      expect(tutorial.placements.length, tutorial.id).toBeGreaterThan(2);
      // Each ships published, with its lesson.
      expect(tutorial.defaultState, tutorial.id).toBe("published");
      expect(tutorial.media, tutorial.id).not.toBeNull();
    }
    // Whatever system the owner came from, a setup guide fits.
    expect(matches(tutorialById("setup-agents")!, "agents.controls", "jobber")).toBe(true);
  });

  it("say a task is done only from the company's records, never from watching", async () => {
    const t = start();
    const { admin } = await staffSetup(t);
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const done = async () => Object.fromEntries((await as.query(api.tutorials.setupStatus, { companyId })).map((row) => [row.id, row.done]));
    expect(Object.values(await done()).every((value) => value === false)).toBe(true);

    // Watching the whole video changes nothing.
    await admin.mutation(api.tutorials.setMedia, { tutorialId: "setup-company", media: MEDIA });
    await admin.mutation(api.tutorials.setState, { tutorialId: "setup-company", state: "published" });
    for (const kind of ["opened", "play_started", "play_completed", "action_selected"] as const) await as.mutation(api.tutorials.track, { companyId, tutorialId: "setup-company", kind, placement: "welcome" });
    expect((await done())["setup-company"]).toBe(false);

    // Saving a service area does.
    const business = await as.query(api.settings.business, { companyId });
    await as.mutation(api.settings.saveBusiness, { companyId, expectedRevision: business.revision, name: business.name, timezone: business.timezone, serviceAreas: ["78701"], hours: business.hours, services: business.services });
    expect(await done()).toMatchObject({ "setup-company": true, "setup-services": false, "setup-clients": false });

    // Another company's records never count.
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect((await other.as.query(api.tutorials.setupStatus, { companyId: other.companyId })).every((row) => !row.done)).toBe(true);
    expect(await refusal(other.as.query(api.tutorials.setupStatus, { companyId }))).toBe(NOT_FOUND);
  });

  it("are recorded and reviewed, and reach owners with their video once staff publish them", async () => {
    // Every guide was followed in the app and its narration reviewed: both are required to publish a video.
    for (const tutorial of SETUP_SERIES) {
      expect(tutorial.interfaceVerifiedOn, tutorial.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(tutorial.transcript?.length ?? 0, tutorial.id).toBeGreaterThan(200);
    }
    const t = start();
    const { admin } = await staffSetup(t);
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await admin.mutation(api.tutorials.setMedia, { tutorialId: "setup-agents", media: { ...MEDIA, transcript: "https://media.example/t/v2.txt" } });
    await admin.mutation(api.tutorials.setState, { tutorialId: "setup-agents", state: "published" });
    const shown = await as.query(api.tutorials.published, { companyId });
    expect(shown.filter((row) => row.id === "setup-agents").map((row) => [row.id, row.guide, row.media?.transcript])).toEqual([["setup-agents", "walkthrough", "https://media.example/t/v2.txt"]]);
    // Staff can take one away from owners again.
    await admin.mutation(api.tutorials.setState, { tutorialId: "setup-communication", state: "draft" });
    expect((await as.query(api.tutorials.published, { companyId })).some((row) => row.id === "setup-communication")).toBe(false);
    // A transcript address must be https or on Selestial's own site.
    await expect(admin.mutation(api.tutorials.setMedia, { tutorialId: "setup-company", media: { ...MEDIA, transcript: "ftp://media.example/t.txt" } })).rejects.toThrow(/https/);
  });
});

describe("The getting-started video that opens by itself", () => {
  it("opens once for a person, whatever device or company they open next", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    expect(await as.query(api.tutorials.welcome, { companyId })).toBe(true);
    await as.mutation(api.tutorials.welcomeShown, { companyId });
    expect(await as.query(api.tutorials.welcome, { companyId })).toBe(false);
    const again = await company(t, "owner-a", "Alpha Two");
    expect(await as.query(api.tutorials.welcome, { companyId: again.companyId })).toBe(false);

    // Someone else's first time is their own.
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await other.as.query(api.tutorials.welcome, { companyId: other.companyId })).toBe(true);
    expect(await refusal(other.as.query(api.tutorials.welcome, { companyId }))).toBe(NOT_FOUND);
  });

  it("doesn't come back for an Owner it already opened for, before the server remembered it", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.tutorials.track, { companyId, tutorialId: "setup-company", kind: "opened", placement: "welcome" });
    expect(await as.query(api.tutorials.welcome, { companyId })).toBe(false);
  });
});

describe("Lessons waiting for review", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
  });
  afterEach(() => {
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  it("belong to a guide that exists, never reuse its live version, and start inside the app", () => {
    for (const [id, lesson] of Object.entries(LESSONS_FOR_REVIEW)) {
      const guide = tutorialById(id);
      expect(guide, id).toBeTruthy();
      expect(lesson.media.version, id).toBeGreaterThan(guide!.media?.version ?? 0);
      expect(lesson.media.durationSeconds, id).toBeLessThanOrEqual(600);
      expect(lesson.start.href, id).toMatch(/^\/app/);
    }
  });

  it("are shown to staff only, and never to an owner", async () => {
    const t = start();
    const { admin } = await staffSetup(t);
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const staff = await admin.query(api.tutorials.staffList, {});
    for (const [id, lesson] of Object.entries(LESSONS_FOR_REVIEW)) expect(staff.find((row) => row.id === id)?.lesson).toMatchObject({ number: lesson.number });
    for (const row of staff) if (!(row.id in LESSONS_FOR_REVIEW)) expect(row.lesson, row.id).toBeNull();
    const shown = JSON.stringify(await as.query(api.tutorials.published, { companyId }));
    for (const lesson of Object.values(LESSONS_FOR_REVIEW)) expect(shown).not.toContain(lesson.media.video);
  });
});

describe("The help library", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
  });
  afterEach(() => {
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  it("has the thirteen guides, each with an audience, an area, working links and a review date", () => {
    expect(LIBRARY_IDS).toEqual([
      "help-activate-first-agent",
      "help-share-application-link",
      "help-hiring-requirements",
      "help-connect-email",
      "help-agent-controls",
      "help-import-records",
      "help-services-pricing",
      "help-phone-messaging",
      "help-credits-charges",
      "help-manage-subscription",
      "help-connection-problems",
      "help-connect-integration",
      "help-revoke-integration",
    ]);
    for (const guide of LIBRARY) {
      expect(guide.library!.audience.length, guide.id).toBeGreaterThan(0);
      expect(guide.placements, guide.id).toContain("help");
      expect(guide.action.kind === "open" && guide.action.href.startsWith("/app"), guide.id).toBe(true);
      // Words staff could save are words a release may ship: the same checks apply.
      expect(() => checkGuideWords(wordsOf(guide)), guide.id).not.toThrow();
      for (const link of guide.library!.related) expect(relatedLinkProblem(link), `${guide.id} ${link.href}`).toBeNull();
    }
  });

  it("lets staff who edit guides draft, publish with a review, and go back to the release's words", async () => {
    const t = start();
    const { admin, reviewer } = await staffSetup(t);
    const { as, companyId } = await company(t, "owner-lib", "Alpha Cleaning");
    const guide = tutorialById("help-connect-email")!;
    const shown = async () => (await as.query(api.tutorials.published, { companyId })).find((row) => row.id === guide.id)!;
    const words = { ...wordsOf(guide), title: "Connect your Gmail" };

    // A reviewer reads guides but can't change them; an owner can't even see the staff functions.
    await expect(reviewer.mutation(api.tutorials.saveGuideDraft, { tutorialId: guide.id, words })).rejects.toThrow();
    expect(await refusal(as.mutation(api.tutorials.saveGuideDraft, { tutorialId: guide.id, words }))).toBe(NOT_FOUND);
    // Only library guides have editable words, and only links into the workspace or to another guide.
    expect(await refusal(admin.mutation(api.tutorials.saveGuideDraft, { tutorialId: "setup-company", words }))).toBe(NOT_FOUND);
    await expect(admin.mutation(api.tutorials.saveGuideDraft, { tutorialId: guide.id, words: { ...words, related: [{ label: "Elsewhere", href: "https://example.com" }] } })).rejects.toThrow();

    // A draft changes nothing an owner reads.
    await admin.mutation(api.tutorials.saveGuideDraft, { tutorialId: guide.id, words });
    expect((await shown()).title).toBe("Connect email");
    const before = (await shown()).contentVersion;

    // Publishing is a review: it needs the confirmation, and records who and when.
    expect(await refusal(admin.mutation(api.tutorials.publishGuideDraft, { tutorialId: guide.id, confirmed: false }))).toMatch(/Confirm/);
    await admin.mutation(api.tutorials.publishGuideDraft, { tutorialId: guide.id, confirmed: true });
    const after = await shown();
    expect(after.title).toBe("Connect your Gmail");
    expect(after.contentVersion).toBeGreaterThan(before);
    const row = (await admin.query(api.tutorials.staffList, {})).find((item) => item.id === guide.id)!;
    expect(row.library).toMatchObject({ live: { revision: 1 }, draft: null, reviewDue: false });
    expect(row.library?.reviewedBy).toBeTruthy();

    // Back to the release's words, kept as a new revision.
    await admin.mutation(api.tutorials.useReleaseWords, { tutorialId: guide.id });
    expect((await shown()).title).toBe("Connect email");

    // Help guides never carry a video, and stay written.
    await expect(admin.mutation(api.tutorials.setMedia, { tutorialId: guide.id, media: MEDIA })).rejects.toThrow(/video/);
    expect(after.media).toBeNull();
  });

  it("marks a guide past its review date, and won't publish it again until someone confirms it", () => {
    const reviewed = LIBRARY[0].library!.reviewedOn;
    const day = Date.parse(`${reviewed}T00:00:00Z`);
    expect(reviewDue(reviewed, day + 30 * 86_400_000)).toBe(false);
    expect(reviewDue(reviewed, day + 181 * 86_400_000)).toBe(true);
  });
});
