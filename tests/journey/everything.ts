/**
 * What every-page.sweep.ts and every-button.sweep.ts share: a company with real work in it, every address of the app with a
 * record to open where one is needed, and what a person would see is wrong with a page.
 *
 * The company is Juniper (convex/lib/presenter): built through the product itself, with clients, cleaners, four weeks of
 * visits, invoices, applicants, complaints, leads and renewals. The addresses come from the files under src/app, so a new
 * page is opened here without being added anywhere. One that needs a record is given the first Juniper has; one Juniper has
 * no record for is reported.
 *
 * What is looked for on each: it drew, nothing it asked for was refused or never answered, it fits the screen, it shows no
 * unfinished value ("undefined", "NaN", a raw date or a name from the code), and every button says what it is.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import type { Page } from "playwright";

import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import { DEMO_ENV, presenter, resetAs, settle } from "../presenterHarness";
import type { Journey } from "./journey";

const ROOT = path.join(process.cwd(), "src/app/(product)/app");
export const addresses = () =>
  readdirSync(ROOT, { recursive: true, encoding: "utf8" })
    // One that only sends people on is checked by src/lib/app/links.test.ts and forward.test.ts.
    .filter((file) => path.basename(file) === "page.tsx" && !/\b(forward|redirect)\(/.test(readFileSync(path.join(ROOT, file), "utf8")))
    .map((file) => `/app/${path.dirname(file)}`.replace(/\/\.$/, "").replace(/\/\([^)]*\)/g, ""))
    .sort();

/** The record an address needs, by its pattern. */
const RECORDS: Record<string, string> = {
  "/app/agents/marketing/campaigns/[campaignId]": "marketingCampaigns",
  "/app/agents/prospector/campaigns/[id]": "prospectorCampaigns",
  "/app/agents/recruiter/forms/[id]": "applicationForms",
  "/app/agents/sales/book/[draftId]": "salesDrafts",
  "/app/agents/sales/booking-forms/[id]": "bookingExperiences",
  "/app/agents/sales/plans/[planId]": "recurringPlans",
  "/app/agents/runs/[runId]": "agentRuns",
  "/app/agreements/[id]": "agreements",
  "/app/agreements/templates/[id]": "agreementTemplates",
  "/app/chat/[id]": "conversations",
  "/app/chat/agent/[id]": "agentThreads",
  "/app/cleaners/[id]/[[...section]]": "cleaners",
  "/app/clients/[id]/[[...section]]": "customers",
  "/app/help/requests/[id]": "supportRequests",
  "/app/knowledge/[id]": "knowledgeEntries",
  "/app/knowledge/sources/[id]": "knowledgeSources",
  "/app/objectives/[objectiveId]": "objectives",
  "/app/services/[id]": "services",
  "/app/services/changes/[id]": "serviceChanges",
  "/app/services/imports/[id]": "serviceImports",
  "/app/services/research/[id]": "serviceResearchBriefs",
};
const FIXED: Record<string, string> = { "/app/chat/updates/[agent]": "/app/chat/updates/dispatch" };

/** Runs in the page: what a person would see is wrong with it. */
export function look() {
  const seen = (item: Element) => {
    const box = item.getBoundingClientRect();
    const style = getComputedStyle(item);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !item.closest("[inert],[aria-hidden=true]");
  };
  const words = document.body.innerText;
  const found: string[] = [];
  for (const line of words.split("\n")) {
    const text = line.trim();
    if (/\bundefined\b|\bNaN\b|Invalid Date|\[object |\bnull\b/.test(text)) found.push(`unfinished value: "${text.slice(0, 120)}"`);
    if (/(^|[^\w/.-])20\d\d-\d\d-\d\d([^\w-]|$)|\d\dT\d\d:\d\d/.test(text)) found.push(`raw date: "${text.slice(0, 120)}"`);
    if (/\+1\d{10}\b/.test(text)) found.push(`raw phone number: "${text.slice(0, 120)}"`);
    if (/(^|\s)[a-z]+_[a-z_]+(\s|$|[.,:])/.test(text)) found.push(`a name from the code: "${text.slice(0, 120)}"`);
  }
  const nameless = [...document.querySelectorAll("button,a[href],input:not([type=hidden]),select,textarea")].filter((item) => {
    if (!seen(item)) return false;
    const labels = (item as HTMLInputElement).labels;
    const by = item.getAttribute("aria-labelledby");
    return !(item.getAttribute("aria-label")?.trim() || (by && by.split(/\s+/).some((id) => document.getElementById(id)?.textContent?.trim())) || (labels && [...labels].some((label) => label.textContent?.trim())) || item.getAttribute("title") || (item as HTMLInputElement).placeholder || item.textContent?.trim() || item.querySelector("img[alt]:not([alt=''])"));
  });
  for (const item of nameless) found.push(`no name: ${item.outerHTML.slice(0, 160)}`);
  const crash = (window as unknown as { __crash?: string[] }).__crash ?? [];
  for (const row of crash) found.push(`crashed: ${row.slice(0, 500)}`);
  if (document.querySelector("[data-missing]")) found.push("no such page");
  const wide = document.documentElement.scrollWidth - window.innerWidth;
  if (wide > 0) found.push(`${wide}px wider than the screen`);
  // Something pushed past the edge, that no one can scroll to: the page itself hides it, so the width alone looks right.
  const cut = [...document.querySelectorAll("button,a[href],input,h1,h2,h3")].filter((item) => {
    if (!seen(item)) return false;
    const box = item.getBoundingClientRect();
    if (box.right <= window.innerWidth + 2 && box.left >= -2) return false;
    if (box.right < 0 || getComputedStyle(item).position === "fixed") return false;
    for (let up = item.parentElement; up && up !== document.body; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX) && up.scrollWidth > up.clientWidth) return false;
    return !item.classList.contains("sr-only");
  });
  for (const item of cut.slice(0, 5)) found.push(`cut off at the edge: "${(item.getAttribute("aria-label") ?? item.textContent ?? "").trim().slice(0, 60)}"`);
  const headings = [...document.querySelectorAll("h1")].filter(seen).length;
  if (headings !== 1) found.push(`${headings} main headings`);
  return { found: [...new Set(found)], links: [...document.querySelectorAll("a[href^='/']")].map((link) => link.getAttribute("href")!), words: words.length };
}
export const waiting = (page: Page) => page.evaluate(() => (window as unknown as { __entries?: () => string[] }).__entries?.() ?? []);
/** The page as it comes to rest: its frame is there, everything it asked for was answered, and its words have stopped changing. */
export async function still(page: Page, most = 9_000) {
  await page.waitForFunction(() => document.querySelector("main") && !/^\s*Loading…?\s*$/.test((document.querySelector("main#content") ?? document.body).textContent ?? "") && (document.querySelector("main#content") ?? document.body).childElementCount > 0, undefined, { timeout: 20_000 });
  const until = Date.now() + most;
  let [before, same] = [-1, 0];
  while (Date.now() < until && same < 3) {
    await page.waitForTimeout(130);
    const now = await page.evaluate(() => (document.querySelector("main#content") ?? document.body).textContent!.length + document.querySelectorAll("button,a").length * 10_000 + document.querySelectorAll("[role=dialog]").length * 7);
    same = now === before && !(await waiting(page)).some((row) => row.endsWith(" waiting")) ? same + 1 : 0;
    before = now;
  }
}

/** Juniper, built with time held still, then handed over as the live product would show it: no presenter settings left on. */
export async function juniper(j: Journey) {
  for (const [name, value] of Object.entries(DEMO_ENV)) vi.stubEnv(name, value);
  vi.useFakeTimers({ now: Date.now() });
  const { companyId } = await resetAs(j.t);
  vi.useRealTimers();
  for (const name of ["PRESENTER_DEMO", "DEMO_DEPLOYMENT", "DEMO_PRESENTERS"]) vi.stubEnv(name, "");
  return companyId;
}
/** What Juniper's reset leaves out and an Owner would have by now, made as they would make it. What can't be made says why. */
export async function lived(j: Journey, companyId: Id<"companies">) {
  vi.stubEnv("CHAT_MODEL", "mock");
  vi.stubEnv("AGENT_LLM_PROVIDER", "mock");
  const as = j.t.withIdentity(presenter);
  const missing: string[] = [];
  const make = async (what: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      missing.push(`${what}: ${(error as Error).message.slice(0, 200)}`);
    }
  };
  const client = await j.t.run(async (ctx) => {
    const customer = (await ctx.db.query("customers").collect()).find((row) => row.companyId === companyId)!;
    const property = (await ctx.db.query("properties").collect()).find((row) => row.customerId === customer._id)!;
    return { customerId: customer._id, propertyId: property._id };
  });
  const links = [{ table: "customers" as const, id: client.customerId }, { table: "properties" as const, id: client.propertyId }];
  vi.useFakeTimers({ now: Date.now() });
  await make("agreement", () => as.mutation(api.companyAgreements.create, { companyId, docType: "recurring_residential", links } as never));
  await make("agreement template", () => as.mutation(api.agreementTemplates.create, { companyId, title: "Home cleaning, every two weeks", docType: "recurring_residential", fromCatalog: true }));
  await make("booking", () => as.mutation(api.sales.startDraft, { companyId, mode: "booking", bookingKind: "one_time", ...client }));
  await make("booking form", () => as.mutation(api.bookingExperiences.create, { companyId, kind: "residential" } as never));
  await make("application form", () => as.mutation(api.applicationForms.create, { companyId, template: "standard_cleaner" }));
  await make("prospecting list", () => as.mutation(api.prospectorCampaigns.create, { companyId, name: "Dental offices" }));
  await make("knowledge", async () => {
    await as.mutation(api.knowledgeBase.start, { companyId } as never);
    const view = (await as.query(api.knowledgeBase.workspace, { companyId })) as unknown as { collections: { id: string }[] };
    await as.mutation(api.knowledgeBase.create, { companyId, collectionId: view.collections[0].id, title: "Pets at home", body: "Ask whether pets will be home, and keep doors to the yard closed." });
  });
  await make("knowledge source", () => as.mutation(api.knowledgeSources.addText, { companyId, label: "Handbook", text: "We arrive within thirty minutes of the time we gave. Cleaners bring their own supplies." }));
  await make("goal", () => as.mutation(api.objectives.saveDraft, { companyId, request: { kind: "sales.net_recurring", mode: "add", amountCents: 500_000, deadline: { kind: "days", days: 60 } }, requestKey: "goal" }));
  await make("recurring plan", async () => {
    const service = await j.t.run(async (ctx) => (await ctx.db.query("services").collect()).find((row) => row.companyId === companyId)!);
    await as.mutation(api.servicePlans.create, { companyId, ...client, serviceId: service._id, kind: "recurring", cadence: "every_14_days", startsOn: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 2 }, start: true } as never);
  });
  await make("help request", () => as.mutation(api.supportRequests.create, { companyId, subject: "A question about invoices", description: "How do I send one again?", area: "billing_plan", kind: "question", blocking: false, context: { page: "/app/finance" }, references: [], attachmentIds: [], clientKey: "help-1" } as never));
  await make("services list", () => as.mutation(api.servicesImports.create, { companyId, kind: "text", name: "Price list", source: "Standard clean $150, deep clean $280, move out clean $350" }));
  await make("services research", () => as.mutation(api.servicesResearch.start, { companyId, question: "What do others charge for a deep clean?", geography: "Austin, TX", web: false, sources: [] }));
  await make("chat", () => as.mutation(api.chat.send, { companyId, text: "What needs me today?", clientKey: "chat-1" }));
  await make("agent chat", () => as.mutation(api.agentChat.send, { companyId, agent: "dispatch", text: "Who is free on Friday?", clientKey: "agent-1" } as never));
  await settle(j.t);
  vi.useRealTimers();
  return missing;
}
export async function addressesFor(j: Journey, companyId: Id<"companies">) {
  const made: { pattern: string; at: string | null }[] = [];
  for (const pattern of addresses()) {
    if (!pattern.includes("[")) made.push({ pattern, at: pattern });
    else if (FIXED[pattern]) made.push({ pattern, at: FIXED[pattern] });
    else {
      const table = RECORDS[pattern];
      const row = table ? await j.t.run(async (ctx) => ((await ctx.db.query(table as "customers").collect()) as { _id: string; companyId?: string }[]).find((item) => item.companyId === companyId)) : null;
      made.push({ pattern, at: row ? pattern.replace(/\/\[\[.*$/, "").replace(/\[[^\]]+\]/, encodeURIComponent(row._id)) : null });
    }
  }
  return made;
}

