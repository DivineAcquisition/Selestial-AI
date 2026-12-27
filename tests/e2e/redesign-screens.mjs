/**
 * The redesigned screens, signed in: setup essentials, Home, Recruiter's overview and Applicants, the other
 * agents' overviews in Recruiter's four parts, the shared empty states and status badges, the consolidated Company sidebar, and record links (`?open=`) on Clients, Cleaners, Sales Pipeline, Dispatch Board,
 * Quality Cases and Care Requests, in a real browser against the real (development) sign-in service and a
 * test backend.
 *
 *   NODE_USE_ENV_PROXY=1 CLERK_SECRET_KEY=... node tests/e2e/redesign-screens.mjs [screenshot-directory]
 *
 * Needs the app running (AUTH_E2E_BASE, default http://localhost:3200) and NEXT_PUBLIC_CONVEX_URL for the
 * same backend. It makes one test person ("+clerk_test@example.com": no email is sent) and removes them at
 * the end. Applicants are made-up test records, never real applicant messages.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

import { ConvexHttpClient } from "convex/browser";

import { assertDevelopment, BASE, CODE, expect, makePerson, passBotCheck, removePerson, reporter, skipWelcomeVideo } from "./auth-lib.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.argv[2] ?? null;
if (shots) mkdirSync(shots, { recursive: true });
const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL ?? "http://127.0.0.1:3210";

const run = Date.now().toString(36);
let page = null;
const errors = [];
const report = reporter(async (count) => {
  if (shots && page && !page.isClosed()) await page.screenshot({ path: `${shots}/fail-${count}.png`, fullPage: true }).catch(() => undefined);
});
const shot = async (name) => (shots ? page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }) : undefined);
const noSidewaysScroll = async () => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll <= width, `Page scrolls sideways: ${scroll} > ${width}`);
};
const browser = await chromium.launch({
  // A machine whose browser does not match this Playwright version can name it (PW_CHROMIUM).
  executablePath: process.env.PW_CHROMIUM || undefined,
  proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "<-loopback>,localhost,127.0.0.1" } : undefined,
});

/** A backend client signed in as the browser's person, for setting up test records. */
async function backend() {
  const token = await page.evaluate(() => window.Clerk.session.getToken({ template: "convex" }));
  const client = new ConvexHttpClient(CONVEX_URL);
  client.setAuth(token);
  return client;
}

const owner = await makePerson(run, "rd", `Tidy-rd-Harbor-${run}-91`, "Rae Owner");
try {
  await assertDevelopment();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
  await passBotCheck(ctx);
  await skipWelcomeVideo(ctx);
  page = await ctx.newPage();
  page.on("pageerror", (error) => errors.push(`${new URL(page.url()).pathname}: ${String(error.message).split("\n")[0]}`));
  const company = `Redesign Check ${run}`;

  await report.check("signs in and creates a company with a time zone", async () => {
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.getByLabel("Email").fill(owner.email);
    await page.getByLabel("Password", { exact: true }).fill(owner.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForFunction(() => !location.pathname.startsWith("/login") || document.querySelector("h1")?.textContent === "Confirm it is you.", null, { timeout: 30000 });
    if ((await page.locator("h1").first().innerText()) === "Confirm it is you.") {
      await page.getByLabel("Code").fill(CODE);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
    }
    await page.getByLabel("Company name").fill(company);
    await page.getByLabel("Time zone").fill("America/Chicago");
    await page.getByRole("option", { name: /Central Time/ }).first().click();
    await page.getByRole("checkbox", { name: /I accept the/ }).first().click();
    await page.getByRole("button", { name: "Create company" }).click();
    await page.getByRole("heading", { name: "Who’s on your team?" }).first().waitFor({ timeout: 45000 });
  });

  await report.check("setup essentials confirms the name and time zone given at creation instead of asking again", async () => {
    await page.getByRole("checkbox", { name: /Hire cleaners/ }).click();
    await page.getByRole("button", { name: /^Continue/ }).first().click();
    await page.getByRole("heading", { name: "What’s your website?" }).waitFor({ timeout: 20000 });
    await page.getByRole("checkbox", { name: "I don’t have a website" }).click();
    await page.getByText("No problem. We’ll ask you a few things instead.").waitFor({ timeout: 20000 });
    await page.getByRole("button", { name: /^Continue/ }).first().click();
    await page.getByRole("heading", { name: "Where are you based?" }).waitFor({ timeout: 20000 });
    expect(await page.getByRole("button", { name: "Change company name" }).isVisible(), "The company name is not shown to confirm");
    expect(await page.getByRole("button", { name: "Change time zone" }).isVisible(), "The time zone is not shown to confirm");
    expect((await page.locator("#setup-timezone").count()) === 0, "The time zone picker is asked again");
    expect(await page.getByText(company).first().isVisible(), "The company name is not shown");
    expect(await page.getByText(/Central Time/).first().isVisible(), "The time zone is not shown");
    // Nothing confirmed a location yet, so it is asked.
    await page.getByLabel(/City and state/).fill("Austin, TX");
    await shot("setup-essentials");
    // Change still opens the picker.
    await page.getByRole("button", { name: "Change time zone" }).click();
    expect(await page.locator("#setup-timezone").isVisible(), "Change did not open the time zone picker");
    await page.getByRole("button", { name: "Save and exit" }).first().click();
    await page.getByRole("button", { name: "Save and open my workspace" }).click({ timeout: 15000 });
    await page.getByRole("button", { name: /Account menu/ }).waitFor({ timeout: 45000 });
  });

  let companyId = null;
  await report.check("test applicants are added (made-up records)", async () => {
    const client = await backend();
    companyId = (await client.query("companies:mine", {})).find((row) => row.name === company)?.companyId;
    expect(companyId, "The new company was not found");
    const needId = await client.mutation("hiringNeeds:create", { companyId, title: "House Cleaner", responsibilities: "Clean homes to our checklist.", location: "Austin, TX", requiredAvailability: "Weekdays", engagement: "contractor", openings: 1 });
    for (const name of ["Jordan Sample", "Casey Example"]) await client.mutation("applications:addManually", { companyId, needId, name, email: `${name.split(" ")[0].toLowerCase()}-${run}+clerk_test@example.com` });
  });

  await report.check("Home opens with agent activity, then decisions and no page error", async () => {
    const before = errors.length;
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    const main = page.locator("main");
    await main.locator("#decisions-title").waitFor({ timeout: 30000 });
    // Section titles are h2; the activity panel's two parts are h3 inside it.
    const titles = await main.locator("h2, h3").allInnerTexts();
    const order = ["Agent activity", "Latest agent updates", "Needs you", "In progress", "Recent activity"];
    const at = order.map(label => titles.findIndex(title => title.trim().startsWith(label)));
    expect(at.every((value, index) => value >= 0 && (!index || at[index - 1] < value)), `Home sections out of order: ${at.join(",")}`);
    const text = await main.innerText();
    const guides = text.indexOf("Getting started");
    expect(guides === -1 || text.indexOf("Needs you") < guides, "Getting started comes before Needs you");
    // The shortcut shows only when the decisions sit below the activity (a narrow page); beside it, it is hidden.
    const shortcut = main.locator('a[href="#decisions"]');
    if (await shortcut.isVisible()) {
      await shortcut.click();
      expect(await main.locator("#decisions").evaluate(node => node === document.activeElement), "Review shortcut missed the decision queue");
      await main.locator("#live-team-title").scrollIntoViewIfNeeded();
    }
    // Setup saves many times; Recent activity shows that as one line with a count, not a wall of repeats.
    const repeats = await page.getByText(/made a change/).count();
    expect(repeats <= 1, `"made a change" is listed ${repeats} times`);
    await noSidewaysScroll();
    await shot("home");
    expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
  });

  await report.check("Recruiter overview answers needs you, working on and completed, with a way to find an applicant", async () => {
    const before = errors.length;
    await page.goto(`${BASE}/app/agents/recruiter`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: /Needs you/ }).first().waitFor({ timeout: 30000 });
    for (const heading of [/Working on/, /Completed/]) expect(await page.getByRole("heading", { name: heading }).first().isVisible(), `Missing section ${heading}`);
    await shot("recruiter-overview");
    expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
  });

  await report.check("Applicants: one Add menu with every way to add, and add-by-hand opens its form", async () => {
    await page.goto(`${BASE}/app/agents/recruiter/applicants`, { waitUntil: "networkidle" });
    await page.getByText("Jordan Sample").first().waitFor({ timeout: 30000 });
    // The first press can land before the page is interactive: press again until the menu opens.
    const menu = page.getByRole("menuitem", { name: "Add one by hand" });
    for (let tries = 0; tries < 5 && !(await menu.isVisible()); tries += 1) {
      await page.getByRole("button", { name: "Add applicants" }).click();
      await menu.waitFor({ timeout: 3000 }).catch(() => undefined);
    }
    for (const item of ["Add one by hand", "Import from a file", "Send the application link"]) expect(await page.getByRole("menuitem", { name: item }).isVisible(), `Menu is missing "${item}"`);
    await shot("applicants-add-menu");
    await page.getByRole("menuitem", { name: "Add one by hand" }).click();
    expect(await page.getByRole("form", { name: "Add an applicant" }).isVisible(), "The add form did not open");
    await page.getByRole("form", { name: "Add an applicant" }).getByRole("button", { name: "Cancel" }).click();
  });

  await report.check("Applicants: search narrows the list and stays when the view changes", async () => {
    const search = page.getByRole("searchbox", { name: "Search applicants by name or role" });
    await search.fill("jordan");
    await page.waitForTimeout(300);
    expect(await page.getByText("Jordan Sample").first().isVisible(), "Jordan is not found");
    expect((await page.getByText("Casey Example").count()) === 0, "Casey still shows after searching for Jordan");
    await page.getByRole("tab", { name: "Needs a decision" }).click();
    await page.waitForURL(/view=decisions/);
    expect((await search.inputValue()) === "jordan", "The search was dropped when the view changed");
    await page.getByRole("tab", { name: "Everyone" }).click();
    expect((await search.inputValue()) === "jordan", "The search was dropped coming back");
    await search.fill("");
  });

  await report.check("Applicants board: an applicant opens beside the board on a wide screen", async () => {
    await page.getByRole("radio", { name: "Board" }).click();
    await page.waitForURL(/layout=board/);
    await page.getByText("Jordan Sample").first().click();
    const aside = page.getByRole("complementary", { name: "Applicant" });
    await aside.waitFor({ timeout: 15000 });
    // The panel is the applicant's own record, not a loading placeholder.
    await aside.getByText("Jordan Sample").first().waitFor({ timeout: 15000 });
    await aside.getByRole("tab", { name: "Overview" }).waitFor({ timeout: 15000 });
    const loading = async () => aside.locator('[data-slot="skeleton"], .animate-pulse').count();
    const until = Date.now() + 20000;
    while ((await loading()) > 0 && Date.now() < until) await page.waitForTimeout(250);
    expect((await loading()) === 0, `The applicant panel is still loading after 20 s (${await loading()} placeholders)`);
    const [board, panel] = await Promise.all([page.getByTestId("board").boundingBox(), aside.boundingBox()]);
    expect(board && panel && panel.x > board.x + board.width - 1, "The applicant did not open beside the board");
    await noSidewaysScroll();
    await shot("applicants-board-open");
  });

  // Agent overviews (workstream 3): every agent answers Recruiter's four questions in the same order: Needs
  // you, Working on, Completed (the last 7 days) and Ask. Setup gaps sit above Needs you, and the page never
  // scrolls sideways or is left loading at 1440, 1000 or 390 px.
  const AGENTS = [
    { path: "sales", name: "Sales" },
    { path: "dispatch", name: "Dispatch" },
    { path: "quality", name: "Quality" },
    { path: "retention", name: "Retention" },
    { path: "customer-care", name: "Care" },
    { path: "marketing", name: "Marketing" },
  ];
  for (const agent of AGENTS) {
    await report.check(`${agent.name} overview answers Needs you, Working on, Completed and Ask, in that order`, async () => {
      const before = errors.length;
      for (const width of [1440, 1000, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${BASE}/app/agents/${agent.path}`, { waitUntil: "networkidle" });
        const main = page.locator("main");
        const headings = ["Needs you", "Working on", "Completed", `Ask ${agent.name}`];
        for (const name of headings) await main.getByRole("heading", { name, exact: true }).last().waitFor({ timeout: 30000 });
        const until = Date.now() + 20000;
        const loading = async () => main.locator('[data-slot="skeleton"], [aria-busy="true"]').count();
        while ((await loading()) > 0 && Date.now() < until) await page.waitForTimeout(250);
        expect((await loading()) === 0, `${agent.name} is still loading at ${width}px`);
        const tops = [];
        for (const name of headings) tops.push((await main.getByRole("heading", { name, exact: true }).last().boundingBox())?.y ?? -1);
        expect(tops.every((top, i) => top > (i ? tops[i - 1] : -1)), `${agent.name} parts out of order at ${width}px: ${tops.join(", ")}`);
        const text = await main.innerText();
        expect(text.includes("last 7 days"), `${agent.name}'s Completed does not say it covers the last 7 days`);
        const gaps = text.search(/Before .+ can do all of its work|Connections and work that need attention/);
        if (gaps > -1) expect(gaps < text.lastIndexOf("Needs you"), `${agent.name}'s setup gaps are below Needs you`);
        await noSidewaysScroll();
        if (width === 1440) await shot(`${agent.path}-overview`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
    });
  }

  // Shareable record links (workstream 1): `<list>?open=<id>` opens the record beside the list on a wide
  // screen and under it below 56rem of content, with the page never scrolling sideways. Made-up records only.
  const records = {};
  await report.check("test client, cleaner and deal are added (made-up records)", async () => {
    const client = await backend();
    const made = await client.mutation("clients:create", { companyId, type: "person", name: `Dana Sample ${run}`, contact: { name: `Dana Sample ${run}`, email: `dana-${run}+clerk_test@example.com` }, addAnyway: true });
    records.client = made.customerId;
    records.cleaner = (await client.mutation("workforce:add", { companyId, person: { name: `Robin Example ${run}`, engagement: "contractor", email: `robin-${run}+clerk_test@example.com` } })).cleanerId;
    try {
      records.deal = await client.mutation("pipeline:create", { companyId, title: `Sample Offices ${run}`, segment: "office", source: "Test" });
    } catch (error) {
      // Pipeline deals need the full plan; a company without one is told so, and the deal check is skipped.
      records.dealRefused = String(error?.message ?? error).split("\n")[0];
    }
    expect(records.client && records.cleaner, "The test records were not created");
  });

  // 1440: a desktop with the sidebar; 1000: the sidebar folds away below 1024 px, so content is about 59rem;
  // 390: a phone. Whether the record belongs beside the list is read from the content width itself.
  const SHAPES = [
    { width: 1440, height: 900 },
    { width: 1000, height: 800 },
    { width: 390, height: 844 },
  ];
  /** Opens `path` and checks the record panel's place: beside the list when there is room, under it when not. */
  async function recordOpens({ path, label, find, list }) {
    for (const shape of SHAPES) {
      await page.setViewportSize({ width: shape.width, height: shape.height });
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
      const aside = page.getByRole("complementary", { name: label });
      await aside.waitFor({ timeout: 30000 });
      await aside.getByText(find).first().waitFor({ timeout: 20000 });
      const loading = async () => aside.locator('[data-slot="skeleton"], [aria-busy="true"]').count();
      const until = Date.now() + 20000;
      while ((await loading()) > 0 && Date.now() < until) await page.waitForTimeout(250);
      expect((await loading()) === 0, `${label} at ${shape.width}px is still loading after 20 s`);
      const [listBox, panelBox] = await Promise.all([page.locator(list).first().boundingBox(), aside.boundingBox()]);
      expect(listBox && panelBox, `${label} at ${shape.width}px: list or panel not found`);
      const beside = panelBox.x >= listBox.x + listBox.width - 1;
      const under = panelBox.y >= listBox.y + listBox.height - 1;
      // @4xl/main: 56rem of content inside the page's padding.
      const room = await page.locator("main").evaluate((node) => {
        const style = getComputedStyle(node);
        return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) >= 56 * 16;
      });
      expect(room ? beside : under, `${label} at ${shape.width}px opened ${beside ? "beside" : under ? "under" : "over"} the list (room beside: ${room})`);
      await noSidewaysScroll();
      await shot(`record-${label.toLowerCase().replace(/\s+/g, "-")}-${shape.width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  await report.check("Clients: ?open= opens the client beside the directory, under it when narrow", async () => {
    const before = errors.length;
    await recordOpens({ path: `/app/clients?open=${records.client}`, label: "Client", find: `Dana Sample ${run}`, list: 'section[aria-label="Client directory"]' });
    // The older ?client= link still opens it.
    await page.goto(`${BASE}/app/clients?client=${records.client}`, { waitUntil: "networkidle" });
    await page.getByRole("complementary", { name: "Client" }).waitFor({ timeout: 20000 });
    expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
  });

  await report.check("Cleaners: ?open= opens the person beside the directory, under it when narrow", async () => {
    const before = errors.length;
    await recordOpens({ path: `/app/cleaners?open=${records.cleaner}`, label: "Cleaner", find: `Robin Example ${run}`, list: 'section[aria-label="Everyone"]' });
    expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
  });

  if (records.deal) {
    await report.check("Sales Pipeline: ?open= opens a hand-added deal on its own page, and Pipeline leads back to the board", async () => {
      const before = errors.length;
      for (const shape of SHAPES) {
        await page.setViewportSize({ width: shape.width, height: shape.height });
        await page.goto(`${BASE}/app/agents/sales/pipeline?open=${records.deal}`, { waitUntil: "networkidle" });
        const deal = page.getByRole("region", { name: "Deal" });
        await deal.getByText("Added by hand").first().waitFor({ timeout: 30000 });
        await noSidewaysScroll();
        await deal.getByRole("button", { name: "Pipeline" }).click();
        await page.locator('section[aria-labelledby^="stage-"]').locator("visible=true").first().waitFor({ timeout: 10000 });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
    });
  } else report.skip("Sales Pipeline record link", records.dealRefused ?? "No deal was created");

  // A link to a record that is gone (or never existed) says so inside the panel; the list keeps working.
  for (const stale of [
    { path: "/app/agents/dispatch/dispatch-board", label: "Visit", heading: "Dispatch Board" },
    { path: "/app/agents/quality/cases", label: "Quality case", heading: "Cases" },
    { path: "/app/agents/customer-care/requests", label: "Client request", heading: "Requests" },
  ]) {
    await report.check(`${stale.heading}: a stale ?open= link says it cannot be opened and leaves the list working`, async () => {
      await page.goto(`${BASE}${stale.path}?open=${records.client}`, { waitUntil: "networkidle" });
      const aside = page.getByRole("complementary", { name: stale.label });
      await aside.getByText(/cannot be opened|isn't on the board/).first().waitFor({ timeout: 30000 });
      expect(await page.getByRole("heading", { name: stale.heading, exact: true }).first().isVisible(), "The page heading is gone");
      await aside.getByRole("button", { name: `Close the ${stale.label.toLowerCase()}` }).click();
      await page.waitForFunction(() => !new URL(location.href).searchParams.has("open"), null, { timeout: 10000 });
      await noSidewaysScroll();
    });
  }

  // ── List toolbars: one row (views, then search, then layout), one Add menu, ?q= kept across views ──────
  const LISTS = [
    { name: "Clients", path: "/app/clients", search: "Search clients", q: run, view: "Residential", add: "Add", items: ["Add a client by hand"], hasRows: true },
    { name: "Cleaners", path: "/app/cleaners", search: "Search cleaners", q: "Robin", add: "Add cleaners", items: ["Add one by hand", "Import from a file"], hasRows: true },
    { name: "Sales Pipeline", path: "/app/agents/sales/pipeline", search: "Search deals", q: "Sample", view: "Commercial", add: "Add", items: ["A deal by hand", "An inquiry for the Sales agent", "Import open prospects"], hasRows: Boolean(records.deal) },
    { name: "Quality Cases", path: "/app/agents/quality/cases", search: "Search cases", q: "oven", view: "Closed" },
    { name: "Retention Recovery", path: "/app/agents/retention/recovery", search: "Search recovery cases", q: "Dana", view: "Closed in the last 90 days" },
    { name: "Care Requests", path: "/app/agents/customer-care/requests", search: "Search requests", q: "Dana", view: "All closed" },
    { name: "Agreements › All", path: "/app/agreements/all", search: "Search agreements", q: "Dana", view: "Drafts", add: "New agreement", items: ["Build with Selestial", "Use a template", "Upload an agreement"] },
    { name: "Revenue › Invoices", path: "/app/finance?tab=invoices", search: "Search invoices", q: "Dana", view: "Overdue" },
  ];
  const join = (path, query) => `${BASE}${path}${path.includes("?") ? "&" : "?"}${query}`;
  for (const list of LISTS) {
    await report.check(`${list.name}: one toolbar row, ?q= arrives in the search and stays when the view changes`, async () => {
      const before = errors.length;
      for (const shape of SHAPES) {
        await page.setViewportSize({ width: shape.width, height: shape.height });
        await page.goto(join(list.path, `q=${encodeURIComponent(list.q)}`), { waitUntil: "networkidle" });
        const toolbar = page.locator('[data-testid="list-toolbar"]').first();
        await toolbar.waitFor({ timeout: 30000 });
        const box = page.getByRole("searchbox", { name: list.search });
        expect((await box.inputValue()) === list.q, `${list.name} at ${shape.width}px: the search box shows "${await box.inputValue()}", not ?q=${list.q}`);
        const loading = async () => page.locator('main [data-slot="skeleton"], main [aria-busy="true"]').count();
        const until = Date.now() + 20000;
        while ((await loading()) > 0 && Date.now() < until) await page.waitForTimeout(250);
        expect((await loading()) === 0, `${list.name} at ${shape.width}px is still loading after 20 s`);
        await noSidewaysScroll();
        await shot(`toolbar-${list.name.toLowerCase().replace(/[^a-z]+/g, "-")}-${shape.width}`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      if (list.view) {
        await page.getByRole("tab", { name: list.view }).first().click();
        await page.waitForTimeout(400);
        expect((await page.getByRole("searchbox", { name: list.search }).inputValue()) === list.q, `${list.name}: the search was dropped when the view changed`);
        expect(new URL(page.url()).searchParams.get("q") === list.q, `${list.name}: ?q= left the address when the view changed`);
      }
      expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
    });
    await report.check(`${list.name}: a search that hides everything says so, differently from an empty list`, async () => {
      await page.goto(join(list.path, `q=zz-nothing-${run}`), { waitUntil: "networkidle" });
      await page.locator('[data-testid="list-toolbar"]').first().waitFor({ timeout: 30000 });
      const said = page.getByText(/^(Nobody|Nothing) matches$|^No (clients|deals|concern|open|agreements|invoices)/).first();
      await said.waitFor({ timeout: 20000 });
      if (list.hasRows) expect(/matches$/.test(await said.innerText()), `${list.name}: expected "Nobody/Nothing matches", got "${await said.innerText()}"`);
    });
    if (list.add) {
      await report.check(`${list.name}: every way to add sits behind one "${list.add}" menu`, async () => {
        await page.goto(`${BASE}${list.path}`, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: list.add, exact: true }).first().click();
        for (const item of list.items) expect(await page.getByRole("menuitem", { name: item }).isVisible(), `${list.name}: the menu is missing "${item}"`);
        await page.keyboard.press("Escape");
      });
    }
  }

  // One look (workstream 4): the screens whose empty states and status badges moved to EmptyState and
  // StatusPill load at every width without scrolling sideways, and a status badge is an icon and words.
  const LOOKS = [
    { name: "Clients", path: "/app/clients", statuses: ["Prospect", "Active", "Paused", "Former"] },
    { name: "Cleaners", path: "/app/cleaners?view=table", statuses: ["Onboarding", "Active", "Paused", "Ready", "Not ready", "Not taking work"] },
    { name: "Services", path: "/app/services" },
    { name: "Agreements", path: "/app/agreements/all" },
    { name: "Knowledge", path: "/app/knowledge" },
    { name: "Revenue", path: "/app/finance" },
    { name: "Marketing campaigns", path: "/app/agents/marketing/campaigns" },
    { name: "Retention", path: "/app/agents/retention" },
    { name: "Help", path: "/app/help" },
  ];
  for (const look of LOOKS) {
    await report.check(`${look.name}: shared empty states and status badges, at 1440, 1000 and 390 px`, async () => {
      const before = errors.length;
      for (const shape of SHAPES) {
        await page.setViewportSize({ width: shape.width, height: shape.height });
        await page.goto(`${BASE}${look.path}`, { waitUntil: "networkidle" });
        const main = page.locator("main");
        await main.locator("h1").first().waitFor({ timeout: 30000 });
        const until = Date.now() + 20000;
        const loading = async () => main.locator('[data-slot="skeleton"], [aria-busy="true"]').count();
        while ((await loading()) > 0 && Date.now() < until) await page.waitForTimeout(250);
        expect((await loading()) === 0, `${look.name} is still loading at ${shape.width}px`);
        await noSidewaysScroll();
      }
      for (const status of look.statuses ?? []) {
        const badges = page.locator('main [data-slot="badge"]').filter({ hasText: new RegExp(`^${status}$`) });
        for (let i = 0; i < (await badges.count()); i++) expect((await badges.nth(i).locator("svg").count()) > 0, `${look.name}: the "${status}" badge has no icon`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      expect(errors.length === before, `Page errors: ${errors.slice(before).join(" | ")}`);
    });
  }

  // Company consolidation (workstream 5): Chat beside Inbox, Knowledge and Agreements under Library, Performance
  // reached from Home. Only labels and grouping changed, so every address still opens its own page; /app/insights
  // now redirects to Performance at /app/reports (December 18, 2026).
  await report.check("Sidebar: Chat next to Inbox, Library holds Knowledge and Agreements, Performance is opened from Home", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    const nav = page.getByRole("navigation", { name: "Main" });
    const wide = nav.getByRole("list", { name: "Company-wide" });
    const labels = (await wide.locator(":scope > li").allInnerTexts()).map((text) => text.split("\n")[0].trim());
    expect(labels.indexOf("Chat") === labels.indexOf("Inbox") + 1, `Company-wide items: ${labels.join(", ")}`);
    expect((await nav.getByRole("link", { name: /^(Reports|Performance)$/ }).count()) === 0, "Reports or Performance is listed in the sidebar");
    const library = nav.getByRole("button", { name: /Library/ });
    expect((await library.getAttribute("aria-expanded")) === "false", "Library is open on Home");
    await library.click();
    for (const name of ["Knowledge", "Agreements"]) await nav.getByRole("link", { name, exact: true }).waitFor({ timeout: 5000 });
    await page.getByRole("link", { name: "Open Performance" }).click();
    await page.waitForURL(/\/app\/reports/);
    expect((await nav.getByRole("link", { name: "Home", exact: true }).getAttribute("aria-current")) === "page", "Home is not highlighted on Performance");
  });
  for (const [path, item] of [["/app/knowledge", "Knowledge"], ["/app/agreements/all", "Agreements"], ["/app/chat", "Chat"], ["/app/chats", "Chat"], ["/app/reports", "Home"]]) {
    await report.check(`${path} still opens its own page, with ${item} highlighted, at 1440, 1000 and 390 px`, async () => {
      for (const shape of SHAPES) {
        await page.setViewportSize({ width: shape.width, height: shape.height });
        await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
        expect(new URL(page.url()).pathname === path, `${path} moved to ${new URL(page.url()).pathname}`);
        await page.locator("main h1").first().waitFor({ timeout: 30000 });
        await noSidewaysScroll();
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: item, exact: true });
      expect((await link.getAttribute("aria-current")) === "page", `${item} is not highlighted on ${path}`);
    });
  }

  await report.check("Applicants on a phone: no sideways scroll, toolbar fits", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/app/agents/recruiter/applicants`, { waitUntil: "networkidle" });
    await page.getByText("Jordan Sample").first().waitFor({ timeout: 30000 });
    await noSidewaysScroll();
    await shot("applicants-phone");
  });
} finally {
  await removePerson(owner.id).catch(() => undefined);
  await browser.close();
}
process.exit(report.done() ? 1 : 0);
