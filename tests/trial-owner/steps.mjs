/**
 * What a new owner does on their first day, one function to a step, on whatever page they are given. Written once and run
 * twice: over the app's server functions with stand-in providers (tests/journey/trial-owner.journey.ts), and on the real
 * built app with real sign-in and a real throwaway Convex backend (tests/trial-owner/stack.mjs).
 *
 * Every step uses what a person sees: names of buttons and fields. None reads or writes the database.
 */
import { fillPublicForm } from "./public-form.mjs";

const LONG = 30_000;

/** Presses and holds a "Hold to …" button until it has counted, and waits for it to be ready first. */
async function hold(page, name) {
  const button = page.getByRole("button", { name }).first();
  await button.waitFor({ timeout: LONG });
  await button.scrollIntoViewIfNeeded();
  await page.waitForFunction((el) => !el.disabled, await button.elementHandle(), { timeout: LONG });
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1400);
  await page.mouse.up();
}
/** Opens one of the app's lists by its label and picks an answer. */
async function choose(page, within, label, option) {
  await within.getByLabel(label).first().click();
  await page.getByRole("option", { name: option }).first().click();
  // The list fades as it closes; the next one opened mustn't be mistaken for it.
  await page.getByRole("listbox").waitFor({ state: "hidden" });
}
/** The company's date `days` from today, as a date field takes it. */
export const dayFrom = (days, timeZone = "America/New_York") => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(Date.now() + days * 86_400_000));

/** Half an hour that starts in `hours` hours, to the hour, by the clock on the company's wall. */
export function slotIn(hours, timeZone = "America/New_York") {
  const at = new Date(Date.now() + hours * 3_600_000);
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at);
  return { day: new Intl.DateTimeFormat("en-CA", { timeZone }).format(at), from: `${hour}:00`, to: `${hour}:30` };
}

/** Step 1: names the company. Somebody who pressed "Start free trial" is then shown the plans. */
export async function createCompany(page, name, then = "What should your team help with first?") {
  await page.getByLabel("Company name").fill(name, { timeout: LONG });
  await page.getByRole("checkbox", { name: /I accept the/ }).first().click();
  await page.getByRole("button", { name: "Create company" }).click();
  await page.getByRole("heading", { name: then }).first().waitFor({ timeout: LONG });
}

/** From the plans back to setup, by the button that is there for it. */
export async function returnToSetup(page) {
  await page.getByRole("link", { name: "Return to setup" }).or(page.getByRole("button", { name: "Return to setup" })).first().click({ timeout: LONG });
  await page.getByRole("heading", { name: "What should your team help with first?" }).first().waitFor({ timeout: LONG });
}

/** Step 2: answers the first questions of setup, leaves the rest for later, and opens the workspace. */
export async function finishSetup(page) {
  await page.getByRole("checkbox", { name: /Hire cleaners/ }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("heading", { name: "What’s your website?" }).waitFor({ timeout: LONG });
  await page.getByRole("checkbox", { name: "I don’t have a website" }).click();
  await page.getByText("No problem. We’ll ask you a few things instead.").waitFor({ timeout: LONG });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("heading", { name: "Where are you based?" }).waitFor({ timeout: LONG });
  await page.getByLabel(/City and state/).fill("Baltimore, MD");
  await page.getByRole("button", { name: "Save and exit" }).first().click();
  await page.getByRole("button", { name: "Save and open my workspace" }).click({ timeout: LONG });
  await page.waitForURL((url) => url.pathname === "/app", { timeout: LONG });
}

/** Step 3: puts a ready-made service on sale at the company's own price. */
export async function publishService(page) {
  await page.goto("/app/services/new?mode=template");
  await page.getByRole("button", { name: /^Standard/ }).first().click();
  await page.getByRole("button", { name: "Use this one" }).click();
  await page.waitForURL(/\/app\/services\/(?!new)[^/?]+/, { timeout: LONG });
  const ours = page.getByRole("switch", { name: "These are my prices" });
  await ours.waitFor({ timeout: LONG });
  await ours.click();
  for (const need of await page.getByRole("switch", { name: /^We have it/ }).all()) await need.click();
  await page.getByRole("link", { name: "Check it" }).first().click();
  // The page asks why, and keeps the answer with the version.
  await page.getByLabel(/^Why\?/).fill("Our first service");
  await hold(page, "Hold to publish");
  await page.getByRole("button", { name: "Hold to publish" }).waitFor({ state: "hidden", timeout: LONG });
}

/** Step 4: adds the first client, with where they live. */
export async function addClient(page, { name, email, phone }) {
  await page.goto("/app/clients/new");
  const form = page.getByRole("form", { name: "New client" });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Phone").fill(phone);
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Where you clean").fill("500 Light St");
  await form.getByLabel("City").fill("Baltimore");
  await form.getByLabel("State").fill("MD");
  await form.getByLabel("Postal code").fill("21202");
  await form.getByRole("button", { name: /^(Add|Save)/ }).last().click();
  await page.waitForURL(/\/app\/clients\/(?!new)[^/?]+/, { timeout: LONG });
}

/** Step 5: books a visit for that client from the Calendar. */
export async function bookVisit(page, { client, service, day }) {
  await page.goto("/app/calendar");
  await page.getByRole("button", { name: /^(Add|New|Create)/ }).first().click();
  await page.getByRole("menuitem", { name: /visit/i }).click();
  const form = page.getByRole("dialog", { name: "Add a visit" });
  await choose(page, form, "Customer", client);
  await choose(page, form, "Property", /Light St/);
  await choose(page, form, /^Service$/, service);
  for (const [room, count] of [["Bedrooms", 3], ["Full bathrooms", 2]]) for (let n = 0; n < count; n += 1) await form.getByRole("button", { name: `More: ${room}` }).click();
  await form.getByLabel(/How will the crew get in/).fill("Lockbox by the side door");
  await form.getByLabel("Day", { exact: true }).fill(day);
  await form.getByLabel("Starts").fill("10:00");
  await form.getByRole("button", { name: "Schedule the visit" }).click();
  await form.waitFor({ state: "hidden", timeout: LONG });
}

/** Step 6: finds that visit on the Calendar, in the list view that a phone opens with. */
export async function seeVisit(page, { client, day }) {
  await page.goto(`/app/calendar?view=agenda&date=${day}`);
  await page.locator("main").getByRole("button", { name: new RegExp(`^${client}\\..*Cleaning visits`) }).first().waitFor({ timeout: LONG });
}

/** Starts the free trial of Operate from the plan page. `saveCard`: what happens on Stripe's own page, and the way back. */
export async function startTrial(page, saveCard) {
  await page.goto("/app/settings/billing");
  await page.getByRole("button", { name: "Start your 7-day free trial" }).last().click();
  await page.getByRole("button", { name: /^(Confirm|Start my|Start trial)/ }).first().click({ timeout: LONG });
  await page.getByRole("link", { name: "Use Stripe's secure page instead" }).click({ timeout: LONG });
  await saveCard();
  await page.getByRole("button", { name: "Cancel subscription" }).waitFor({ timeout: LONG });
}

/** Step 7: opens a role to hire for, with its pay. */
export async function postJob(page, { title }) {
  await page.goto("/app/agents/recruiter/hiring-setup#roles");
  await page.getByRole("button", { name: "New role", exact: true }).click({ timeout: LONG });
  await page.getByLabel("Role title").fill(title);
  await page.getByRole("textbox", { name: "Where" }).fill("Baltimore, MD");
  await page.getByLabel("What the work is").fill("Clean homes to our checklist.");
  await page.getByLabel("Availability needed").fill("Weekdays, 8am to 4pm");
  await page.getByRole("button", { name: "Create role" }).click();
  await page.getByRole("button", { name: "Create role" }).waitFor({ state: "hidden", timeout: LONG });
  await page.getByLabel(/Share of each job/).fill("50");
  await page.getByRole("button", { name: "Approve pay" }).click();
  await page.getByText("Approved pay:").first().waitFor({ timeout: LONG });
}

/** Gives a role its own page, and answers with the page's address. */
export async function publishJob(page, { title }) {
  await page.goto("/app/agents/recruiter/hiring-setup#roles");
  await page.getByRole("link", { name: `Open ${title}`, exact: true }).click({ timeout: LONG });
  await page.getByRole("button", { name: `More for ${title}` }).click({ timeout: LONG });
  await page.getByRole("menuitem", { name: /^Give it a public page/ }).click();
  // A new company has no web address yet, so its first public page asks for one, with its own name suggested.
  await page.getByRole("button", { name: "Use this address" }).click({ timeout: LONG });
  return page.getByRole("link", { name: "See the page" }).getAttribute("href", { timeout: LONG });
}

/**
 * Step 8: a cleaner finds the job's page and applies. `page` is theirs, with nobody signed in.
 * @param {import("playwright").Page} page
 * @param {{ url: string; name: string; email: string; seen?: (page: import("playwright").Page, name: string) => Promise<void> }} who
 */
export async function applyForJob(page, { url, name, email, seen }) {
  await page.goto(url);
  const [first, last] = name.split(" ");
  const answers = { "zip|postal": "21201", "full name": name, first, last, email, "phone number": "4105550142", apartment: "", "^city|city \\*|city or area": "Baltimore", "state \\*|region": "MD", street: "12 Light St", years: "3", "hours you want": "20" };
  // They are the only one filling it in, so nothing may say that somebody else changed it.
  const alone = async (at, step) => {
    if (await at.getByText("Changed in another window").count()) throw new Error(`${step}: told that their application was changed somewhere else, when it wasn't`);
    await seen?.(at, step);
  };
  await fillPublicForm(page, "apply", /application (is |was )?(sent|received|submitted|in)|thank you/i, answers, alone);
}

/** The Owner opens the new applicant from the list. */
export async function openApplicant(page, { name }) {
  await page.goto("/app/agents/recruiter/applicants");
  await page.getByText(name).first().click({ timeout: LONG });
  await page.getByTestId("your-turn").waitFor({ timeout: LONG });
}

/**
 * Step 9: decides to interview them, and books the time where the decision was made.
 * @param {import("playwright").Page} page
 * @param {{ name: string; day: string; from?: string; to?: string }} when
 */
export async function bookInterview(page, { name, day, from, to }) {
  await page.getByTestId("your-turn").getByRole("button", { name: "Interview", exact: true }).click();
  await page.getByTestId("your-turn").getByRole("button", { name: "Book the interview" }).click({ timeout: LONG });
  const form = page.getByRole("dialog", { name: "Book an interview" });
  // They are already chosen: this is about the person on the page.
  await form.getByLabel("Applicant").filter({ hasText: name }).waitFor({ timeout: LONG });
  await choose(page, form, "Interviewer", /./);
  await form.getByLabel("Day").fill(day);
  if (from) await form.getByLabel("Starts").fill(from);
  if (to) await form.getByLabel("Ends").fill(to);
  await form.getByLabel("How to join").fill("We will call you");
  await form.getByRole("button", { name: "Book the interview" }).click();
  await form.waitFor({ state: "hidden", timeout: LONG });
}

/**
 * Step 10: offers them the role. It reaches them when the button is let go. Recruiter reminds them a day before their
 * interview. Within that day (`reminder: "due"`) the reminder is ready and is dealt with first. Before it ("planned") the
 * page says when it goes, and the decision is there to be made.
 * @param {import("playwright").Page} page
 * @param {{ name: string; reminder: "due" | "planned" }} who
 */
export async function makeOffer(page, { name, reminder }) {
  await openApplicant(page, { name });
  const turn = page.getByTestId("your-turn");
  if (reminder === "due") await turn.getByRole("button", { name: "Send interview reminder" }).click({ timeout: LONG });
  else await turn.getByText(`Recruiter reminds ${name.split(" ")[0]}`).waitFor({ timeout: LONG });
  await turn.getByRole("button", { name: "Change the words" }).click({ timeout: LONG });
  await turn.getByLabel("When they start").fill("Monday week, after a paid trial shift.");
  await turn.getByLabel("What you expect").fill("Weekdays, 8am to 4pm, to our checklist.");
  await hold(page, "Hold to offer");
  await page.getByRole("heading", { name: `${name.split(" ")[0]} has your offer.` }).waitFor({ timeout: LONG });
}

/** Step 11: connects the company's own Stripe account. `onStripe`: what happens on Stripe's own pages, and the way back. */
export async function connectStripe(page, onStripe) {
  await page.goto("/app/finance/setup");
  await page.getByRole("button", { name: "Connect Stripe" }).click({ timeout: LONG });
  await onStripe();
  await page.getByText("Taking payments").first().waitFor({ timeout: LONG });
}

/** Step 12: makes an invoice for the client, issues it, and sends it by email. */
export async function sendInvoice(page, { client }) {
  await page.goto("/app/finance");
  await page.getByRole("button", { name: "New invoice" }).first().click({ timeout: LONG });
  const start = page.getByRole("dialog", { name: "New invoice" });
  await start.getByRole("radio", { name: /A customer/ }).click();
  await choose(page, start, "Customer", client);
  await start.getByRole("button", { name: "Start draft" }).click();
  await page.getByRole("button", { name: "Add line" }).click({ timeout: LONG });
  const lines = page.getByRole("region", { name: "Lines" });
  await lines.getByPlaceholder("What was done").fill("Standard clean");
  await lines.getByPlaceholder("0.00").fill("185");
  await page.getByRole("button", { name: "Review and issue" }).click();
  await page.getByRole("button", { name: "Issue invoice" }).click({ timeout: LONG });
  await page.getByRole("button", { name: "Send invoice", exact: true }).click({ timeout: LONG });
  // Selestial won't email a customer until somebody says the customer agreed to it.
  await page.getByRole("button", { name: "Record permission" }).first().click({ timeout: LONG });
  const permission = page.getByRole("dialog", { name: /permission/i });
  await permission.getByLabel("Where the proof is kept").fill("Asked for it by email when booking");
  await permission.getByRole("button", { name: "Record permission" }).click();
  await permission.waitFor({ state: "hidden", timeout: LONG });
  await page.getByRole("button", { name: "Approve and send" }).first().click({ timeout: LONG });
  await page.getByRole("button", { name: "Send invoice again" }).waitFor({ timeout: LONG });
  await page.getByRole("region", { name: "Pay link" }).getByText("Sent to the customer").waitFor({ timeout: LONG });
}

export { choose, hold, LONG };
