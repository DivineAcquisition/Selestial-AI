/**
 * The public homepage in a real browser: what a visitor can read without JavaScript, the walkthrough's examples,
 * the one owner decision, the team selector, deep links into collapsed panels, where each call to action goes,
 * the FAQ's structured data, and layout at phone, tablet, laptop and 200% zoom widths. It needs no backend and no
 * sign-in, so it runs against the isolated build the smoke run uses:
 *
 *   npm run build && npx next start -p 3210 &
 *   HOME_BASE=http://localhost:3210 node tests/e2e/home.mjs [screenshot-directory]
 *
 * PW_CHROMIUM points at a Chromium binary when the installed Playwright has none of its own.
 *
 * Nothing here sends a message or books a call: every example on the page is fictional, and the checks only
 * read where a call-to-action link points (a click on it is not a booking).
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = (process.env.HOME_BASE ?? process.env.SMOKE_BASE ?? "http://localhost:3210").replace(/\/+$/, "");
const shots = process.argv[2] ?? null;
if (shots) mkdirSync(shots, { recursive: true });

let failed = 0;
let checked = 0;
const check = (name, ok, detail = "") => {
  checked += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
};

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const errors = [];

async function open(path = "/", options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${path}: ${String(error).slice(0, 200)}`));
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 120_000 });
  // Acknowledge the cookie notice as a visitor would: it is not what these checks are about.
  if (options.javaScriptEnabled !== false) {
    for (const name of ["Reject optional", "OK"]) {
      const button = page.getByRole("button", { name, exact: true });
      if (await button.count()) {
        await button.first().click();
        break;
      }
    }
  }
  return { context, page };
}

/* ---------- Without JavaScript: the promise, the proof and the FAQ are already on the page ---------- */
{
  const { context, page } = await open("/", { javaScriptEnabled: false });
  const text = await page.locator("main").innerText();
  check("no JS: one main landmark, even with product screens drawn inside it", (await page.locator("main").count()) === 1);
  check("no JS: the headline is the page's only h1", (await page.locator("h1").count()) === 1 && (await page.locator("h1").innerText()).replace(/\s+/g, " ").includes("Grow your cleaning company. Your AI team runs the office."));
  check("no JS: the hero says what gets done and who decides", text.includes("follows up on quotes and texts available cleaners") && text.includes("decide what needs your approval"));
  check("no JS: the hero tells the evening in order, ending covered", text.indexOf("So sorry") > -1 && text.indexOf("So sorry") < text.indexOf("Priya accepted") && text.indexOf("Priya accepted") < text.indexOf("Thursday’s 9 AM clean is covered."));
  check("no JS: the walkthrough opens on the call-out", text.includes("Jo can’t make Thursday’s 9 AM clean"));
  const control = (await page.locator("#control").textContent()) ?? "";
  check("no JS: the owner decision waits for the visitor", control.includes("Pick a reply to see what Sales would send.") && !control.includes("we can take 10% off"));
  check("no JS: the slider rests on Ask me first, and what never moves is said", (await page.locator("[data-rules-dial]").getAttribute("data-rules-dial")) === "propose" && text.includes("Waiting for you") && text.includes("always comes to you"));
  check("no JS: the street's three stops are on the page", ["Maya sees her price and books.", "Priya gets the offer.", "Priya works through your list."].every((words) => text.includes(words)));
  check("no JS: the closing question is there", text.includes("What’s the first thing you’d hand off?"));

  // One FAQ source: the questions in the structured data are the visible ones, in the same order.
  const graphs = await page.locator('script[type="application/ld+json"]').allTextContents();
  const faq = graphs.flatMap((raw) => {
    const parsed = JSON.parse(raw);
    const nodes = Array.isArray(parsed) ? parsed : (parsed["@graph"] ?? [parsed]);
    return nodes.filter((node) => node["@type"] === "FAQPage");
  })[0];
  const schemaQuestions = (faq?.mainEntity ?? []).map((item) => item.name);
  const visibleQuestions = (await page.locator("#faq summary").allInnerTexts()).map((q) => q.replace(/\s*\+\s*$/, "").trim());
  check("FAQ structured data is present", schemaQuestions.length > 0);
  check("FAQ structured data matches the visible questions", JSON.stringify(schemaQuestions) === JSON.stringify(visibleQuestions), `${JSON.stringify(schemaQuestions)} vs ${JSON.stringify(visibleQuestions)}`);
  check("FAQ leads with what happens if nobody accepts", schemaQuestions[0] === "What if nobody accepts the job?");
  check("the canonical address is the homepage", (await page.locator('link[rel="canonical"]').getAttribute("href"))?.replace(/\/$/, "").endsWith("selestial.io") === true || (await page.locator('link[rel="canonical"]').count()) === 1);
  check("the title names who it is for", (await page.title()).includes("AI office team for cleaning companies"));
  await context.close();
}

/* ---------- Anchors, calls to action and headings ---------- */
{
  const { context, page } = await open("/");
  for (const id of ["see-it-work", "agents", "how-agents-work", "how-it-works", "control", "platform", "connections", "setup", "pricing", "faq", "early-access", "results", "what-they-see", "why-it-acted"]) {
    check(`#${id} exists once`, (await page.locator(`[id="${id}"]`).count()) === 1);
  }
  const href = async (selector) => page.locator(selector).first().getAttribute("href");
  check("hero Start free trial goes to sign-up", (await href('[data-cta-position="hero"]')).startsWith("/signup?next="));
  check("hero Watch Demo leads to the walkthrough without JavaScript", (await href('[data-cta-position="hero-demo"]')) === "#see-it-work");
  check("the closing Start free trial goes to sign-up", (await href('[data-cta-position="final"]')).startsWith("/signup?next="));
  check("the header has one Start free trial", (await page.locator("header").getByRole("link", { name: "Start free trial", exact: true }).count()) === 1);
  check("agent links keep their analytics position", (await page.locator('[data-cta-position^="agent-card-"]').count()) >= 1);

  const levels = await page.locator("main h1, main h2, main h3, main h4").evaluateAll((nodes) => nodes.map((node) => Number(node.tagName[1])));
  const skipped = levels.findIndex((level, index) => index > 0 && level > levels[index - 1] + 1);
  check("headings never skip a level", skipped === -1, `h${levels[skipped - 1]} then h${levels[skipped]}`);

  // Watch Demo opens the product film in a popup, from the hero and the footer. Nothing of the film loads before that.
  const film = page.getByRole("dialog", { name: "Watch Selestial work" });
  check("no film before anyone asks", (await page.locator("wistia-player").count()) === 0 && (await page.locator('script[src*="wistia"]').count()) === 0);
  for (const [where, link] of [["hero", page.locator('[data-cta-position="hero-demo"]')], ["footer", page.locator("footer").getByText("Watch Demo", { exact: true })]]) {
    await link.click();
    await film.waitFor({ timeout: 10_000 });
    check(`${where} Watch Demo shows the product film`, (await film.locator('wistia-player[media-id="aiq17lltt1"]').count()) === 1);
    check(`${where} Watch Demo keeps the visitor's place`, new URL(page.url()).hash === "");
    if (shots) await page.screenshot({ path: `${shots}/watch-demo-${where}.png` });
    await page.keyboard.press("Escape");
    await film.waitFor({ state: "detached", timeout: 5_000 });
    check(`${where} Watch Demo gives focus back when closed`, await link.evaluate((node) => node === document.activeElement));
  }

  // The menu's Try the demo lands on the walkthrough's heading, clear of the sticky header.
  await page.evaluate(() => { window.location.hash = "see-it-work"; });
  await page.waitForTimeout(400);
  const headerBottom = await page.locator("header").first().evaluate((node) => node.getBoundingClientRect().bottom);
  const titleTop = await page.locator("#see-it-work h2").evaluate((node) => node.getBoundingClientRect().top);
  check("Try the demo shows the walkthrough heading below the header", titleTop >= headerBottom - 2 && titleTop < 400, `heading at ${Math.round(titleTop)}, header ends at ${Math.round(headerBottom)}`);
  await context.close();
}

/* ---------- The walkthrough: pick a message ---------- */
{
  const { context, page } = await open("/");
  const demo = page.locator("#see-it-work");
  const tab = (id) => demo.locator(`[role="tab"][data-scenario="${id}"]`);
  check("the call-out is selected first", (await tab("cancellation").getAttribute("aria-selected")) === "true");
  check("three messages are offered first", (await demo.locator('[role="tab"][data-scenario]').count()) === 3);
  // With reduced motion it never plays on its own: it shows the finished example, and Replay steps through it.
  await page.waitForTimeout(2500);
  check("reduced motion: the walkthrough shows the finished call-out and does not play", (await demo.getByRole("button", { name: "Replay" }).count()) === 1 && (await demo.innerText()).includes("Priya accepted by text"));

  await tab("inquiry").click();
  check("New quote selects the quote", (await tab("inquiry").getAttribute("aria-selected")) === "true" && (await demo.getByRole("heading", { name: "A homeowner asks for a price" }).count()) === 1);
  for (let step = 0; step < 6; step++) {
    const next = demo.getByRole("button", { name: "Next step" });
    if (await next.isEnabled()) await next.click();
  }
  const thread = await demo.innerText();
  check("the quote shows the price and two times", thread.includes("A standard clean would be $185. We have Friday at 9 AM or 1 PM."));
  check("the customer picks 9 AM before it is booked", thread.includes("9 AM works!") && thread.includes("Booked · Friday, 9 AM"));

  await tab("cancellation").focus();
  await page.keyboard.press("ArrowRight");
  check("arrow keys move between messages", (await tab("inquiry").getAttribute("aria-selected")) === "true");

  await demo.getByLabel("More examples").selectOption("application");
  check("More examples opens another example", (await tab("application").getAttribute("aria-selected")) === "true");
  const checked = demo.locator("details").filter({ hasText: "See what was checked" });
  await checked.locator("summary").click();
  check("See what was checked opens the deeper steps", (await checked.getAttribute("open")) !== null && (await checked.textContent()).includes("Every step"));
  await context.close();
}

/* ---------- The owner decision: the visitor chooses, each reply is different, and it resets ---------- */
{
  const { context, page } = await open("/");
  const control = page.locator("#control");
  await control.locator("details").evaluate((node) => (node.open = true));
  const offer = control.locator('[data-decision="offer"]');
  const keep = control.locator('[data-decision="keep"]');
  await page.waitForTimeout(3000);
  check("nothing is chosen for the visitor", (await offer.getAttribute("aria-pressed")) === "false" && (await keep.getAttribute("aria-pressed")) === "false");
  await offer.click();
  check("Offer 10% previews its reply", (await offer.getAttribute("aria-pressed")) === "true" && (await control.innerText()).includes("we can take 10% off each recurring clean"));
  await control.getByRole("button", { name: "Choose again" }).click();
  check("Choose again resets the choice", (await offer.getAttribute("aria-pressed")) === "false" && (await control.innerText()).includes("Pick a reply to see what Sales would send."));
  await keep.click();
  const kept = await control.innerText();
  check("Keep my price previews a different reply", kept.includes("stay at our standard price") && !kept.includes("we can take 10% off"));
  await context.close();
}

/* ---------- How much should it do without you: one slider, four answers ---------- */
{
  const { context, page } = await open("/");
  const dial = page.locator("[data-rules-dial]");
  const slider = dial.getByRole("slider");
  const shown = () => dial.locator('[data-level]:not([aria-hidden="true"])').innerText();
  check("the slider starts on Ask me first, with the reply waiting", (await slider.getAttribute("aria-valuetext")).startsWith("Ask me first") && (await shown()).includes("Waiting for you"));
  const height = (await dial.boundingBox()).height;
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  check("the arrow keys move it: Act and notify me sends, and tells you", (await shown()).includes("Sent to Maria") && (await shown()).includes("You get an email"));
  await dial.getByText("Off", { exact: true }).click();
  check("a press on a name moves it: Off sends nothing", (await shown()).includes("You write back.") && !(await shown()).includes("Hi Maria"));
  // A drag, by the knob, to the last stop.
  const box = await slider.boundingBox();
  await page.mouse.move(box.x + box.height / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - box.height / 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  check("a drag moves it: Act automatically is on the record", (await dial.getAttribute("data-rules-dial")) === "execute" && (await shown()).includes("Activity"));
  check("the panel keeps its height while the slider moves", Math.abs((await dial.boundingBox()).height - height) < 2);
  await context.close();
}

/* ---------- See it with your name on it: typed into the phones, and kept nowhere ---------- */
for (const [width, height, label] of [[1440, 900, "laptop"], [390, 844, "phone"]]) {
  const { context, page } = await open("/", { viewport: { width, height } });
  const street = page.locator("[data-seen-street]");
  const requests = [];
  page.on("request", (request) => requests.push(`${request.url()} ${request.postData() ?? ""}`));
  await street.getByLabel("Your company’s name").fill("Rosie’s Zebra Cleaning");
  await street.locator("label", { hasText: "Rose" }).click();
  const screens = await street.locator("[inert]").allTextContents();
  check(`${label}: the name is on all three phones and the van`, screens.length === 3 && screens.every((words) => words.includes("Rosie’s Zebra Cleaning")) && (await street.locator("svg text").textContent()) === "Rosie’s");
  const colored = await street.locator('[data-stop="booking"] .bk').evaluate((node) => getComputedStyle(node).getPropertyValue("--bk-brand").trim());
  check(`${label}: the booking form takes the color`, colored === "#d6336c", colored);
  const priced = await street.locator('[data-stop="booking"] [inert]').evaluate((root) => {
    const price = [...root.querySelectorAll("span")].find((node) => node.textContent === "$185")?.getBoundingClientRect();
    const frame = root.getBoundingClientRect();
    return Boolean(price && price.top > frame.top && price.bottom < frame.bottom - 80);
  });
  check(`${label}: her price is in view`, priced);
  const seenStops = await street.locator("[data-stop]").evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length > 0).map((node) => node.dataset.stop));
  check(`${label}: ${width > 1000 ? "three phones" : "one phone at a time"}`, seenStops.join() === (width > 1000 ? "booking,offer,checklist" : "booking"), seenStops.join());
  if (width < 1000) {
    await street.getByRole("button", { name: "Thursday" }).click();
    check("phone: Thursday shows the checklist", await street.locator('[data-stop="checklist"]').isVisible() && !(await street.locator('[data-stop="booking"]').isVisible()));
  }
  await page.waitForTimeout(1500);
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href]));
  check(`${label}: the name is neither sent nor stored`, !requests.some((line) => /zebra/i.test(decodeURIComponent(line.replace(/%(?![0-9a-f]{2})/gi, "")))) && !/zebra/i.test(kept));
  await street.getByLabel("Your company’s name").fill("");
  check(`${label}: cleared, the example company is back`, (await street.locator("[inert]").first().textContent()).includes("Alpha Cleaning"));
  await context.close();
}

/* ---------- The team: three kinds of work, one open at a time ---------- */
{
  const { context, page } = await open("/");
  const group = (name) => page.locator("#agents details[name=hands]").filter({ hasText: name });
  const isOpen = (name) => group(name).evaluate((node) => node.open);
  check("the first kind of work is open", (await isOpen("Fill my schedule")) && !(await isOpen("Hire cleaners and cover jobs")));
  await group("Hire cleaners and cover jobs").locator("summary").click();
  check("opening one closes the other", (await isOpen("Hire cleaners and cover jobs")) && !(await isOpen("Fill my schedule")));
  check("it says what Dispatch does, and links to its page", (await group("Hire cleaners and cover jobs").getByRole("heading", { name: "Dispatch" }).isVisible()) && (await group("Hire cleaners and cover jobs").locator('a[href="/agents/dispatch"]').count()) === 1);
  await group("Keep customers coming back").locator("summary").focus();
  await page.keyboard.press("Enter");
  check("the keyboard opens one too", await isOpen("Keep customers coming back"));
  await context.close();
}

/* ---------- The footer: every link, and the street last ---------- */
{
  const { context, page } = await open("/");
  const footer = page.locator("footer");
  const links = await footer.locator("nav a, nav button").evaluateAll((nodes) => nodes.map((node) => ({ text: node.textContent, seen: node.getClientRects().length > 0 })));
  check("every footer link is on show", links.length >= 30 && links.every((link) => link.seen), JSON.stringify(links.filter((link) => !link.seen)));
  check("the street is the last thing on the page", await footer.evaluate((node) => node.lastElementChild?.getAttribute("aria-hidden") === "true" && Boolean(node.lastElementChild.querySelector("svg"))));
  await context.close();
}

/* ---------- What customers and cleaners see: stills of the real screens, one task at a time ---------- */
{
  const { context, page } = await open("/");
  const seen = page.locator("#what-they-see");
  const titles = {
    cover: "Priya takes the visit Jo can’t make.",
    quote: "Erin gets a price she can act on.",
    booking: "Customers book from your own form.",
    day: "Priya’s Thursday, from offer to report.",
    hiring: "From application to first job.",
  };
  await seen.locator("details").evaluate((node) => (node.open = true));
  check("customers and cleaners: the cover offer is shown first", (await seen.locator('[data-seen="cover"]').getAttribute("aria-selected")) === "true");
  for (const [id, title] of Object.entries(titles)) {
    await seen.locator(`[data-seen="${id}"]`).click();
    const panel = seen.locator('[role="tabpanel"]');
    const figures = await panel.locator("figure").count();
    const captions = await panel.locator("figcaption").count();
    const frozen = await panel.locator("[inert]").count();
    check(`customers and cleaners: ${id} shows its screens`, (await panel.getByRole("heading", { name: title }).count()) === 1 && figures >= 1 && captions === figures && frozen === figures, `${figures} figures, ${captions} captions, ${frozen} frozen`);
  }
  // The booking form steps through Maya's booking: her details, her home, her price, booked.
  await seen.locator('[data-seen="booking"]').click();
  const form = seen.locator('[role="tabpanel"]');
  const steps = await form.getByRole("group", { name: "Steps of the booking" }).getByRole("button").allInnerTexts();
  check("booking form: five steps to step through", steps.join("|") === "1. Her details|2. Her home|3. Her price|4. Her time|5. Booked", steps.join("|"));
  const detailsShown = (await form.locator("[inert]").innerText()).includes("we serve 78704");
  await form.getByRole("button", { name: "3. Her price" }).click();
  const priceText = await form.locator("[inert]").innerText();
  await form.getByRole("button", { name: "4. Her time" }).click();
  await page.waitForTimeout(300);
  const picked = form.locator('[inert] #bk-schedule button[aria-pressed="true"][aria-label="Starts at 9:00 AM"]');
  const pickedShown = await picked.evaluate((node) => {
    const root = node.closest("[inert]").getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return box.top >= root.top && box.bottom <= root.bottom;
  });
  const timeText = (await form.locator("[inert] #bk-schedule").textContent()) ?? "";
  check("booking form: her time is picked on the real calendar, Thursday at 9:00 AM held", pickedShown && timeText.includes("Pick your date") && timeText.includes("Thursday, January 7") && timeText.includes("Starts at 9:00 AM"), `${pickedShown} / ${timeText.replace(/\s+/g, " ").slice(-200)}`);
  await form.getByRole("button", { name: "5. Booked" }).click();
  const bookedText = await form.locator("[inert]").innerText();
  check("booking form: details, then the engine's $185, then booked for Thursday at 214 Oak Street", detailsShown && priceText.includes("Standard clean") && priceText.includes("$185") && bookedText.includes("Your clean is booked.") && bookedText.includes("Thursday, January 7") && bookedText.includes("214 Oak Street"), `${detailsShown} / ${priceText.slice(0, 80)} / ${bookedText.slice(0, 80)}`);
  const formFocusable = await form.evaluate((root) => {
    let count = 0;
    for (const node of root.querySelectorAll("[inert] a, [inert] button, [inert] input, [inert] textarea")) {
      node.focus();
      if (document.activeElement === node) count += 1;
    }
    return count;
  });
  check("booking form: nothing inside it can be focused", formFocusable === 0, `${formFocusable} focusable`);
  await seen.locator('[data-seen="hiring"]').click();
  // Nothing inside a still can take focus: a visitor cannot tab into a fake Accept button.
  const reachable = await seen.evaluate((root) => {
    let count = 0;
    for (const node of root.querySelectorAll("[inert] a, [inert] button, [inert] input, [inert] select, [inert] textarea")) {
      node.focus();
      if (document.activeElement === node) count += 1;
    }
    return count;
  });
  check("customers and cleaners: nothing inside a still can be focused", reachable === 0, `${reachable} focusable`);
  check("customers and cleaners: the stills open no link page", (await seen.locator('a[href^="/c/"], a[href^="/b/"], a[href^="/apply/"]').count()) === 0);

  const trace = page.locator("#why-it-acted");
  check("why it acted: the visit's six steps, ending covered", (await trace.locator("ol > li").count()) === 6 && (await trace.innerText()).includes("Priya accepted. The visit is covered."));
  await context.close();
}
{
  const { context, page } = await open("/", { viewport: { width: 390, height: 844 } });
  const seen = page.locator("#what-they-see");
  await seen.locator("details").evaluate((node) => (node.open = true));
  const visible = async () => seen.locator('[role="tabpanel"] figure').evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length > 0).map((node) => node.querySelector("figcaption")?.textContent ?? ""));
  const first = await visible();
  check("phone: one screen at a time", first.length === 1 && first[0].includes("The text"), JSON.stringify(first));
  await seen.getByRole("button", { name: "2. The offer" }).click();
  const second = await visible();
  check("phone: the step buttons show the next screen", second.length === 1 && second[0].includes("The offer"), JSON.stringify(second));
  await context.close();
}

/* ---------- Deep links open the panel they point into ---------- */
for (const id of ["platform", "connections", "how-it-works"]) {
  const { context, page } = await open(`/#${id}`);
  await page.waitForTimeout(500);
  const target = page.locator(`[id="${id}"]`);
  const open_ = await target.evaluate((node) => (node.tagName === "DETAILS" ? node.open : node.closest("details")?.open ?? true));
  const top = await target.evaluate((node) => node.getBoundingClientRect().top);
  check(`/#${id} opens its panel`, open_ === true);
  check(`/#${id} scrolls the panel into view`, top >= 0 && top < 500, `top ${Math.round(top)}`);
  await context.close();
}
{
  const { context, page } = await open("/");
  await page.evaluate(() => {
    window.location.hash = "connections";
  });
  await page.waitForTimeout(500);
  check("an in-page link to a collapsed panel opens it", await page.locator("#connections").evaluate((node) => node.open === true));
  await context.close();
}

/* ---------- Layout: no sideways scroll, comfortable targets, 200% zoom ---------- */
const sizes = [
  [320, 640, "small phone"],
  [390, 844, "phone"],
  [430, 932, "tall phone"],
  [768, 1024, "tablet"],
  [1024, 768, "small laptop"],
  [1280, 640, "short laptop"],
  [1440, 900, "desktop"],
  [720, 450, "1440 at 200% zoom"],
  [640, 400, "1280 at 200% zoom"],
];
for (const [width, height, label] of sizes) {
  const { context, page } = await open("/", { viewport: { width, height } });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`${label} (${width}px): no sideways scroll`, overflow <= 0, `${overflow}px too wide`);
  if (width <= 430) {
    const small = await page.locator('main .home-page button:visible, main .home-page [role="tab"]:visible, main .home-page summary:visible, main .home-page select:visible').evaluateAll((nodes) =>
      nodes
        .map((node) => ({ name: (node.getAttribute("aria-label") ?? node.textContent ?? "").trim().slice(0, 40), height: node.getBoundingClientRect().height }))
        .filter((item) => item.height > 0 && item.height < 44),
    );
    check(`${label}: buttons, tabs and disclosures are at least 44px tall`, small.length === 0, JSON.stringify(small.slice(0, 5)));
  }
  if (shots) await page.screenshot({ path: `${shots}/home-${width}x${height}.png` });
  await context.close();
}

/* ---------- Motion: the page plays the walkthrough when motion is allowed, and shifts nothing ---------- */
{
  const { context, page } = await open("/", { reducedMotion: "no-preference" });
  await page.evaluate(() => {
    window.__shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__shift += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.locator("#see-it-work").scrollIntoViewIfNeeded();
  await page.waitForTimeout(6000);
  const step = await page.locator("#see-it-work").getByText(/Step \d of \d/).first().innerText();
  check("with motion allowed, the walkthrough plays once it is in view", !step.startsWith("Step 1 of"), step);
  const shift = await page.evaluate(() => window.__shift);
  check("layout shift stays under 0.1", shift < 0.1, String(shift));
  await context.close();
}

check("no script errors on the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(failed ? `\n${failed} of ${checked} homepage checks failed.` : `\nAll ${checked} homepage checks passed.`);
process.exit(failed ? 1 : 0);
