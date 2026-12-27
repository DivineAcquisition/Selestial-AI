/** Lesson 7. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
const button = (name) => (p) => p.getByRole("button", { name, exact: typeof name === "string" });
const words = (text) => (p) => p.getByText(text, { exact: typeof text === "string" });
const around = (text, inside) => (p) => p.getByText(text, { exact: typeof text === "string" }).first().locator(`xpath=ancestor-or-self::*[contains(., ${JSON.stringify(inside)})][1]`);
const FORMS = "/app/agents/sales/booking-forms";
const formCard = (p) => p.getByRole("link", { name: "Residential booking" }).locator("xpath=ancestor::li[1]");
const rail = (name) => (p) => p.locator('nav[aria-label="Steps and settings"]').getByRole("button", { name });
const panel = (p) => p.locator('aside[aria-label="Controls"]');
const inPanel = (text) => (p) => panel(p).getByText(text, { exact: typeof text === "string" }).first();
const publish = (p) => p.locator("[data-builder-toolbar]").getByRole("button", { name: /^Publish/ });
const pick = (group, name) => (p) => p.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true });
const next = (p) => p.getByRole("button", { name: "Continue", exact: true }).first();
const lastNext = (p) => p.getByRole("button", { name: "Continue", exact: true }).last();
const item = (text, inside) => (p) => panel(p).getByText(text).first().locator(`xpath=ancestor-or-self::*[contains(., ${JSON.stringify(inside)})][1]`);
/** The box around everything from one thing on the screen to another. */
const span = async (c, a, b) => { const [m, n] = [await c.box(a), await c.box(b)]; const x = Math.min(m.x, n.x), y = Math.min(m.y, n.y); return [x, y, Math.max(m.x + m.w, n.x + n.w) - x, Math.max(m.y + m.h, n.y + n.h) - y]; };
const PAGE = { zoom: 1.3 };

/** A customer sends the published form for real, off camera: the office side of the lesson needs a request that isn't a test. */
async function sendAsDana({ page, goto, sleep }) {
  await goto("/b/juniper-cleaning/residential-booking"); await page.locator("#bk-zip").fill("78704"); await next(page).click();
  await page.locator("#bk-first").fill("Dana"); await page.locator("#bk-last").fill("Whitfield"); await page.locator("#bk-email").fill("dana.whitfield@example.com"); await page.locator("#bk-phone").fill("5125550148"); await page.getByRole("button", { name: "See my price" }).click();
  await pick("Bedrooms", "3")(page).click(); await pick("Bathrooms", "2")(page).click(); await sleep(300); await lastNext(page).click(); await page.getByRole("button", { name: "Choose Standard clean" }).click();
  await page.getByRole("radio", { name: "One time" }).click(); await sleep(900); const way = page.getByLabel(/How will the crew get in/).last(); await way.fill("Dana will be home"); await way.blur(); await sleep(1200);
  await page.getByRole("button", { name: "Next month" }).click(); await sleep(1500); await page.getByRole("button", { name: /^January 7/ }).click(); await page.getByRole("button", { name: /^Arrives 9:00/ }).click(); await sleep(1500); await lastNext(page).click();
  await page.locator("#bk-line1").fill("2207 Alder Creek Ln"); await page.locator("#bk-city").fill("Austin"); await page.locator("#bk-state").fill("TX"); await page.keyboard.press("Escape"); await next(page).click();
  await page.getByRole("button", { name: "Send request" }).click(); await page.getByText("Thanks. We have your request.").waitFor(); await sleep(1500);
}

export default {
  n: 7,
  id: "setup-booking-form",
  title: "Test your booking form like a customer",
  task: "Send yourself a test booking, start to finish. Then say what the customer and your office will each see next.",
  start: { path: FORMS, label: "Sales, Booking Forms" },
  hide: ['css:[class*="--app-dock-offset"]'],
  pronounce: { "$243.75": "two hundred forty three dollars and seventy five cents", "$195": "one hundred ninety five dollars" },
  // Starts where lesson 6 stops: the two booking forms setup drafted in lesson 1, never opened.
  async before({ page, goto, ready, sleep }) {
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto("/app"); await ready((p) => p.getByRole("link", { name: /things? needs? you/ }), 2000);
    await page.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 3000 }).catch(() => {}); await sleep(900);
    await goto(FORMS); await ready(formCard, 1500);
  },
  beats: [
    { id: "open", card: "question", say: ["What happens when somebody clicks the booking link on my website?", "The best way to find out is to be that customer. So let's test the form, before anyone else sees it."] },
    {
      id: "read", step: "Open your form", say: ["Open Sales, then Booking Forms. Setup already made this one for you. It's a draft, so customers can't see it yet.", "Read this line. It sends a request. That means a customer asks for a clean here. They don't reserve one.", "Open it, and that choice is under Booking behavior. Book instantly, ask for an estimate, or ask for a walkthrough. We'll keep the estimate."],
      async do(c) {
        await c.shot(0.3); c.say(0); await c.look(null); c.wait(2.6); await c.ring(formCard, { pad: 5, radius: 20, hold: 3.4 }); c.unring();
        c.say(1); await c.look(formCard, { zoom: 1.55 }); await c.ring((p) => formCard(p).getByText(/sends a request/), { pad: [9, 5], hold: 4.6 }); c.unring(); await c.look(null);
        c.say(2); await c.click((p) => p.getByRole("link", { name: "Residential booking" }), { then: publish, settle: 3200, fade: 0.35 }); await c.click(rail("Booking behavior"), { then: inPanel("When a customer finishes"), settle: 900, fade: 0.2 });
        await c.ring((p) => panel(p).getByText("Book instantly", { exact: true }).locator("xpath=ancestor::*[contains(., 'Ask for a walkthrough')][1]"), { pad: 6, hold: 5 }); c.unring();
      },
    },
    {
      id: "fix", step: "See what's missing", say: ["Up here, Publish says three things to fix. Open Publish checklist, and each one is spelled out. We need a booking address. And two services on this form were never published.", "Today we only offer the Standard clean. So open Services, and take the other two off this form. They stay in your list of services.", "Next, Booking rules. The booking address is your company's part of the link. Type it, and save.", "Back to the checklist. Ready to publish. The notes don't stop you, but read them. With no ZIP codes set, this form says yes to every one."],
      async do(c) {
        c.say(0); await c.ring(publish, { pad: 6, hold: 2.2 }); c.unring(); await c.click(rail("Publish checklist"), { then: inPanel("Publish checklist"), settle: 900, fade: 0.2 }); await c.ring(item(/Choose your booking address/, "Open booking rules"), { pad: 5, hold: 2.2 }); await c.ring(await span(c, item(/deep-clean/, "Open Services"), item(/move-in-move-out-clean/, "Open Services")), { pad: 5, hold: 2.2 }); c.unring();
        c.say(1); await c.click(rail(/^Services/), { then: inPanel("Standard clean"), settle: 1000, fade: 0.2 }); await c.click(button("Remove undefined"), { settle: 700, fade: 0.2 }); await c.click(button("Remove undefined"), { settle: 2600, fade: 0.2 });
        c.say(2); await c.goto(FORMS + "?panel=rules"); await c.ready((p) => p.getByLabel("Booking address"), 1500); await c.cut(0.4); await c.type((p) => p.getByLabel("Booking address"), "juniper-cleaning", { rate: 0.05 }); await c.click(button("Save booking rules"), { settle: 2200, fade: 0.25 });
        c.say(3); await c.goto(FORMS); await c.ready(formCard, 900); await c.loc((p) => p.getByRole("link", { name: "Residential booking" })).click(); await c.ready(publish, 3000); await c.loc(rail("Publish checklist")).click(); await c.ready(inPanel("Ready to publish"), 900); await c.cut(0.4);
        await c.ring(item("Ready to publish", "Nothing stops"), { pad: 5, hold: 2 }); await c.ring(item(/No service ZIP codes/, "Open Business details"), { pad: 5, hold: 3.6 }); c.unring();
      },
    },
    {
      id: "be", step: "Be the customer", say: ["Now choose Test booking. This is your real form. But nothing is charged, and nothing is sent.", "I'm Dana. I enter my ZIP code. Then my name, and how to reach me.", "How big is the home? Three bedrooms, two bathrooms."],
      async do(c) {
        c.say(0); await c.page.evaluate(() => { window.open = () => null; }); await c.click((p) => p.locator("[data-builder-toolbar]").getByRole("button", { name: "Test booking" }), { then: (p) => p.locator("#bk-zip"), settle: 900, fade: 0.35 }); c.wait(0.8);
        c.say(1); await c.look((p) => p.locator("form").first(), PAGE); await c.type("#bk-zip", "78704", { rate: 0.09 }); await c.click(next, { then: "#bk-first", settle: 700, fade: 0.25 }); await c.look((p) => p.locator("form").first(), { zoom: 1.2 }); await c.fill([["#bk-first", "Dana"], ["#bk-last", "Whitfield"], ["#bk-email", "dana.whitfield@example.com"], ["#bk-phone", "5125550148"]]); c.wait(0.9);
        await c.click(button("See my price"), { then: pick("Bedrooms", "3"), settle: 900, fade: 0.3 }); c.say(2); await c.look((p) => p.getByRole("radiogroup", { name: "Bedrooms" }).locator("xpath=ancestor::div[contains(., 'Bathrooms')][1]"), PAGE); await c.click(pick("Bedrooms", "3"), { settle: 250 }); await c.click(pick("Bathrooms", "2"), { settle: 250 }); await c.click(lastNext, { then: button("Choose Standard clean"), settle: 1200, fade: 0.3 });
      },
    },
    {
      id: "price", step: "Read every word", say: ["Here's the first surprise. It says, prices below are for this property. But there isn't one. Only, the team replies with a price. I'll fix those words later.", "Choose the clean, and see what it asks. How often. Any extras. How the crew gets in.", "Then a day and a time. Thursday, January 7th, 9 AM. And read this. Preferred time. The team confirms it. So nothing is held yet."],
      async do(c) {
        const lede = words(/^Prices below are for this property/), reply = words("This page sends a request. The team replies with a price.");
        c.say(0); await c.look([lede, reply], { zoom: 1.4 }); await c.ring(lede, { pad: [12, 7], hold: 4 }); await c.ring(reply, { pad: [9, 5], hold: 3 }); c.unring(); await c.look(null);
        c.say(1); await c.click(button("Choose Standard clean"), { then: (p) => p.getByRole("radio", { name: "One time" }), settle: 1200, fade: 0.3 }); await c.scroll({ to: words("How often"), top: 170 }, { s: 0.9 }); await c.click((p) => p.getByRole("radio", { name: "One time" }), { settle: 900 }); await c.scroll({ to: (p) => p.getByLabel(/Pets in the home/).last(), top: 330 }, { s: 1 });
        await c.loc((p) => p.getByLabel(/Pets in the home/).last()).fill("0"); await c.page.keyboard.press("Tab"); await c.sleep(1200); await c.fill([[(p) => p.getByLabel(/How will the crew get in/).last(), "Dana will be home"]]); await c.page.keyboard.press("Tab"); await c.sleep(1200);
        c.say(2); await c.loc((p) => p.getByRole("button", { name: "Next month" })).click(); await c.ready((p) => p.getByRole("button", { name: /^January 7/ }), 1400); await c.scroll({ to: words("Pick your date & time"), top: 150 }, { s: 1 }); await c.click((p) => p.getByRole("button", { name: /^January 7/ }), { then: (p) => p.getByRole("button", { name: /^Arrives 9:00/ }), settle: 900 }); await c.scroll({ to: words(/Select arrival time/), top: 190 }, { s: 0.9 });
        await c.click((p) => p.getByRole("button", { name: /^Arrives 9:00/ }), { then: words(/Preferred time — the team confirms it/i), settle: 1000 }); await c.ring(words(/Preferred time — the team confirms it/i), { pad: [12, 8], hold: 3 }); c.unring(); await c.loc(lastNext).click(); await c.ready("#bk-line1", 1200);
      },
    },
    {
      id: "check", say: ["Next, the address. And it asks about pets. I answered that one already. Customers notice when you ask twice.", "Now the last page before sending. An estimate, $243.75. That's the $195 from lesson 2, plus the first-clean reset, because Dana's new. And underneath, Send your request. Nothing is charged."],
      async do(c) {
        c.say(0); await c.cut(0.35); await c.fill([["#bk-line1", "2207 Alder Creek Ln"], ["#bk-city", "Austin"], ["#bk-state", "TX"]]); await c.page.keyboard.press("Escape"); await c.sleep(300); await c.scroll({ to: words("About the property"), top: 230 }, { s: 0.9 }); await c.ring((p) => p.getByText(/^Pets at the property/).first().locator("xpath=ancestor::div[1]"), { pad: [12, 8], hold: 3.4 }); c.unring();
        await c.loc((p) => p.getByRole("combobox", { name: /Pets/ })).click(); await c.loc((p) => p.getByRole("option", { name: "No pets" })).click(); await c.sleep(300); await c.click(next, { then: button("Send request"), settle: 1200, fade: 0.3 }); await c.scroll(-4000, { s: 0.1 });
        c.say(1); const total = (p) => p.getByText("First-clean reset").first().locator("xpath=ancestor::*[contains(., 'Estimate')][1]"); await c.look(total, { zoom: 1.4 }); await c.ring(total, { pad: 10, hold: 7 }); c.unring(); await c.look(null); await c.scroll({ to: button("Send request"), top: 420 }, { s: 1.1 }); c.wait(1.2);
      },
    },
    {
      id: "last", step: "Is it booked, or not?", say: ["Send it. This last page matters most. At the top, Request received. Good.", "But then it says, ask for a clean every two weeks. I just did ask. And nothing tells me whether my clean is booked."],
      async do(c) {
        c.say(0); await c.click(button("Send request"), { then: words(/^Request received$/i), settle: 1400, fade: 0.35 }); await c.scroll(-4000, { s: 0.1 }); await c.look(words(/^Ask for a clean/), { zoom: 1.35, dy: 40 }); await c.ring(words(/^Request received$/i), { pad: [12, 8], hold: 2.4 }); c.unring();
        c.say(1); await c.ring(around(/^Ask for a clean/, "send a quote"), { pad: [12, 8], hold: 6 }); c.unring();
      },
    },
    {
      id: "reword", step: "Fix what confused you", say: ["So go back to the form, and open Request received. Say it plainly. Thanks. We have your request.", "And underneath. Your clean isn't booked yet. We'll reply with your price, and confirm a time.", "Then the other two. Under Questions, remove the one about pets. And on the Service step, say when they'll see a price."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.4 }); await c.goto(FORMS); await c.ready(formCard, 900); await c.loc((p) => p.getByRole("link", { name: "Residential booking" })).click(); await c.ready(publish, 3000); await c.cut(0.4); await c.click(rail("Request received"), { then: inPanel("Request received"), settle: 900, fade: 0.2 }); await c.look(panel, { zoom: 1.45, dy: -170 }); await c.type((p) => panel(p).locator("input").first(), "Thanks. We have your request.", { rate: 0.05, clear: true });
        c.say(1); await c.fill([[(p) => panel(p).locator("textarea").first(), "Your clean isn't booked yet. We'll reply with your price and confirm a time."]]); await c.ring((p) => panel(p).locator("textarea").first(), { pad: 6, hold: 4 }); c.unring(); await c.look(null);
        c.say(2); await c.click(rail(/^Questions 3|^Questions\s*3/), { then: button("Remove Pets at the property"), settle: 800, fade: 0.2 }); await c.click(button("Remove Pets at the property"), { settle: 700, fade: 0.2 }); await c.click(rail(/Service 1 block|Service\s*1 block/), { then: inPanel("Service step"), settle: 800, fade: 0.2 }); await c.fill([[(p) => panel(p).locator("textarea").first(), "You'll see an estimate before you send. The team confirms the final price."]]); await c.ring((p) => panel(p).locator("textarea").first(), { pad: 6, hold: 2 }); c.unring(); await c.sleep(2200); await c.shot(0.3);
      },
    },
    {
      id: "live", step: "Put it live", say: ["Test again, until nothing surprises you. Then the Owner chooses Publish, and Publish now. Version 1 is live.", "Your booking link is under Share and embed. Copy it, or use the button for your website. If you edit the form later, customers keep seeing this version until you publish again."],
      async do(c) {
        c.say(0); c.wait(1.2); await c.click(publish, { then: button("Publish now"), settle: 800, fade: 0.25 }); await c.click(button("Publish now"), { then: words(/^Version 1 is live/), settle: 900, fade: 0.25 }); c.wait(1);
        c.say(1); await c.page.keyboard.press("Escape"); await c.sleep(700); await c.loc(rail("Share & embed")).click(); await c.ready(inPanel("Booking link"), 900); await c.cut(0.35); await c.look(panel, { zoom: 1.4, dy: -90 }); const web = (name) => (p) => panel(p).getByRole("button", { name }); const at = (n) => (p) => panel(p).locator("input,textarea").nth(n);
        await c.ring(await span(c, at(0), web("Copy link")), { pad: 8, hold: 3 }); await c.ring(await span(c, at(1), web("Copy button")), { pad: 8, hold: 3.4 }); c.unring();
      },
    },
    {
      id: "office", step: "See what your office gets", say: ["Your test didn't create a client, or a task. It's only listed here, under Test bookings. So I sent one more, through the live link, as Dana.", "That one reached the office. On Home, under Open tasks. Booking request, Dana Whitfield. Open it.", "There's Dana's address, the time that would suit, and the estimate Dana saw. And the next step. Contact the customer. Nothing is on your calendar yet."],
      async do(c) {
        await c.look(null, { dur: 0.4 }); await c.goto(FORMS); await c.ready(formCard, 1200); c.say(0); await c.cut(0.4); await c.scroll({ to: words("Recent bookings"), top: 180 }, { s: 0.9 }); await c.click((p) => p.getByRole("checkbox", { name: "Test bookings" }).or(p.locator("label").filter({ hasText: /^Test bookings$/ })), { then: words("Dana Whitfield"), settle: 900, fade: 0.2 }); await c.ring((p) => p.getByRole("row").filter({ hasText: "Dana Whitfield" }), { pad: 3, hold: 5 }); c.unring();
        await sendAsDana(c); await c.goto("/app"); const task = words(/^Booking request: Dana/); await c.ready(task, 2500); await c.loc(words("Open tasks")).evaluate((e) => e.scrollIntoView({ block: "start" })); await c.page.evaluate(() => { let b = document.querySelector("main"); while (b && b.scrollHeight <= b.clientHeight + 4) b = b.parentElement; (b || document.scrollingElement).scrollTop -= 150; }); await c.sleep(500);
        c.say(1); await c.cut(0.4); await c.ring((p) => task(p).first().locator("xpath=ancestor::button[1]"), { pad: 3, hold: 3.2 }); c.unring(); await c.click(task, { then: button("Close as done"), settle: 1200, fade: 0.3 });
        c.say(2); const what = (p) => p.getByText(/^This page sends a request\. The team replies/).last(); await c.look([what, words("Relevant context")], { zoom: 1.4 }); await c.ring(what, { pad: [10, 8], hold: 8 }); c.unring(); await c.look(null);
      },
    },
    { id: "sides", card: "sides", say: ["So here's what each side sees.", "The customer sees that you have their request, and that the time isn't confirmed.", "Your office sees a task on Home, and a new client record. Not a booked clean."] },
    { id: "task", card: "task", say: ["Your turn.", "Send yourself a test booking, from the first page to the last.", "Then say what the customer will see next, and what your office will see.", "Next, we'll turn Dana's request into a booked clean."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 7</div><h1><span data-at=".1" data-fx="line">They click your link.</span><span data-at=".25" data-fx="line"><em>Then what?</em></span></h1><p class="lede" data-at="s1">Test your booking form like a customer.</p></div></div>`,
    sides: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">One request.</span><span data-at=".15" data-fx="line"><em>Two sides.</em></span></h2><div class="clocks"><div class="tile" data-at="s1"><div class="tk">Your customer</div><div class="ts">Request received. Preferred time, not confirmed.</div><div class="chip warn">Not booked yet</div></div><div class="tile" data-at="s2"><div class="tk">Your office</div><div class="ts">A task on Home, and a client record.</div><div class="chip ok">Contact the customer</div></div></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">Be your own</span><span data-at=".2" data-fx="line"><em>first customer.</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>Open Sales, then Booking Forms</li><li data-at="s1+1.8"><b>2</b>Choose Test booking, and go to the last page</li><li data-at="s2"><b>3</b>Say what each side sees next</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Turn a quote request into a booked clean</span></div></div></div>`,
  },
};
