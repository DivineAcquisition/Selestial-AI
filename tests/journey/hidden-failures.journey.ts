/**
 * Parts of a page that used to go missing, or go back to how they were, without a word when something failed: each says so
 * where it is, with Retry, and Retry brings it back (docs/reliability/04-errors.md). Over the app's real server functions.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";

import { api } from "../../convex/_generated/api";
import { dispatchPlace } from "../harness";
import { newOwner } from "../onboardingHarness";
import { buildSearch, hiringCompany, screened } from "../screeningHarness";
import { begin, shot, sound, type Journey } from "./journey";

const SIZES = { desk: { viewport: { width: 1280, height: 800 } }, phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } };
const ENV = { RECRUITER_SCREENING: "on", RECRUITER_AUTO_HIRING: "on", PUBLIC_FORM_SECRET: "test-only-server-secret-0123456789", ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789", EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock" };

describe.each(["desk", "phone"] as const)("a part that fails says so where it is (%s)", (size) => {
  let j: Journey;
  let owner: Awaited<ReturnType<typeof newOwner>>;
  let page: Page;
  const kept: Record<string, string | undefined> = {};
  beforeEach(async () => {
    for (const [name, value] of Object.entries(ENV)) { kept[name] = process.env[name]; process.env[name] = value; }
    j = await begin();
    owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe });
    await j.t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
    });
    page = (await j.open("owner-a", SIZES[size])).page;
  });
  afterEach(async () => {
    await j.close();
    for (const name of Object.keys(ENV)) { if (kept[name] === undefined) delete process.env[name]; else process.env[name] = kept[name]; }
  });
  const alert = (words: string) => page.getByRole("alert").filter({ hasText: words });

  it.each([
    ["shifts", "permissions:list", "How Dispatch works didn’t load.", "How Dispatch works", "Closed days"],
    ["client", "clientCare:forRecord", "Care’s requests didn’t load.", "Care has nothing open here", "On your team"],
  ])("a building's %s page", async (part, read, failed, section, beside) => {
    const place = await dispatchPlace(owner.as, owner.companyId);
    await j.t.run((ctx) => ctx.db.patch(place.propertyId, { kind: "office", label: "Northwind HQ" }));
    const address = `/app/clients/${place.customerId}/properties/${place.propertyId}?part=${part}`;
    j.bridge.broken.set(read, "fails");
    await page.goto(address);
    await alert(failed).waitFor({ timeout: 15_000 });
    await page.getByRole("heading", { name: beside }).waitFor();
    await sound(page, `${part} with a part missing`);
    await shot(page, `hidden-${size}-${part}`);
    j.bridge.broken.delete(read);
    await alert(failed).getByRole("button", { name: "Retry" }).click();
    await page.getByText(section, { exact: true }).waitFor();
    expect(await alert(failed).count()).toBe(0);

    // Busy for a moment: it comes back with nothing to press.
    j.bridge.broken.set(read, "busy once");
    await page.reload();
    await page.getByText(section, { exact: true }).waitFor({ timeout: 15_000 });
    expect(j.bridge.broken.size, "it was asked for, and was busy").toBe(0);

    // Not this person's to read: nothing to try again, so nothing is said.
    j.bridge.broken.set(read, "refused");
    j.bridge.asked.clear();
    await page.reload();
    await page.getByRole("heading", { name: beside }).waitFor({ timeout: 15_000 });
    await expect.poll(() => j.bridge.asked.has(read)).toBe(true);
    await expect.poll(() => page.getByText(section, { exact: true }).count()).toBe(0);
    expect(await page.getByRole("alert").count()).toBe(0);
  });

  it("the newest applicants on a role", async () => {
    const s = await hiringCompany(j.t, { owner });
    await screened(s);
    await s.apply("dana@example.test");
    await s.settle();
    await buildSearch(s);
    j.bridge.broken.set("applicantSearch:page", "fails");
    await page.goto(`/app/agents/recruiter/playbook?role=${s.needId}#roles`);
    const failed = alert("The newest applicants didn’t load.");
    await failed.waitFor({ timeout: 15_000 });
    await page.getByText("1 has applied").waitFor();
    await sound(page, "a role without its newest applicants");
    await shot(page, `hidden-${size}-role`);
    // Retry loads the page again. The read works from then on, and not before: Convex keeps a failed answer until it is asked afresh.
    const again = page.waitForEvent("framenavigated").then(() => j.bridge.broken.delete("applicantSearch:page"));
    await failed.getByRole("button", { name: "Retry" }).click();
    await again;
    await page.getByText("1 has applied").waitFor({ timeout: 15_000 });
    await expect.poll(() => failed.count()).toBe(0);
    expect(j.problems).toEqual([]);
  });

  it.each([
    ["application form", "applicationForms:rename", "Form name", "/app/agents/recruiter/forms"],
    ["booking form", "bookingExperiences:rename", "Experience name", "/app/agents/sales/booking-forms"],
  ] as const)("a new name for an %s", async (kind, call, label, root) => {
    const { companyId } = owner;
    const booking = kind === "booking form";
    if (!booking) await owner.as.mutation(api.applicationForms.ensureStarter, { companyId });
    const id = booking ? await owner.as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" }) : (await owner.as.query(api.applicationForms.overview, { companyId })).forms[0]!.id;
    const stored = () => j.t.run(async (ctx) => ((await ctx.db.get(id as never)) as unknown as { name: string }).name);
    await page.goto(`${root}/${id}`);
    const name = page.getByRole("textbox", { name: label });
    await name.waitFor({ timeout: 15_000 });
    const before = await stored();
    j.bridge.lose = { name: call, when: "before" };
    await name.fill("Spring cleaning");
    await name.press("Enter");
    const failed = alert("The new name isn’t saved.");
    await failed.waitFor();
    // What was typed is still there, and nothing was renamed.
    expect([await name.inputValue(), await stored()]).toEqual(["Spring cleaning", before]);
    await sound(page, `${kind} not renamed`);
    await shot(page, `hidden-${size}-${booking ? "booking" : "application"}-name`, false);
    await failed.getByRole("button", { name: "Retry" }).click();
    await failed.waitFor({ state: "detached" });
    expect([await name.inputValue(), await stored()]).toEqual(["Spring cleaning", "Spring cleaning"]);
    expect(j.problems).toEqual([]);
  });
});
