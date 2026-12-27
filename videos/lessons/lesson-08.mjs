/** Lesson 8. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
const button = (name) => (p) => p.getByRole("button", { name, exact: typeof name === "string" });
const words = (text) => (p) => p.getByText(text, { exact: typeof text === "string" });
const within = (text, inside) => (p) => p.getByText(text, { exact: typeof text === "string" }).first().locator(`xpath=ancestor-or-self::*[contains(., ${JSON.stringify(inside)})][1]`);
const choice = (start) => (p) => p.locator("label").filter({ hasText: start }).first();
const total = (p) => p.getByText("This visit", { exact: true }).last().locator("xpath=ancestor::*[contains(., '$')][1]");
const task = words(/^Booking request: Dana/);
const action = (title) => (p) => p.getByText(title, { exact: true }).first().locator("xpath=ancestor::div[.//button][1]");
/** Brings Home's list of open tasks to the top of the screen, off camera. */
const tasks = async ({ page, loc, ready, goto, sleep }) => { await goto("/app"); await ready(words("Open tasks"), 2600); await loc(words("Open tasks")).evaluate((e) => e.scrollIntoView({ block: "start" })); await page.evaluate(() => { let b = document.querySelector("main"); while (b && b.scrollHeight <= b.clientHeight + 4) b = b.parentElement; (b || document.scrollingElement).scrollTop -= 150; }); await sleep(500); };

export default {
  n: 8,
  id: "setup-first-booking",
  title: "Turn a quote request into a booked clean",
  task: "Take one request from first message to your calendar. Then check it's there once, and whether it still needs a cleaner.",
  start: { path: "/app/agents/sales/internal-booking", label: "Sales, Internal Booking" },
  hide: ['css:[class*="--app-dock-offset"]'],
  pronounce: { "$243.75": "two hundred forty three dollars and seventy five cents", "$195": "one hundred ninety five dollars" },
  // Starts where lesson 7 stops: Dana Whitfield's request, sent through the published form.
  async before(c) {
    const { page, goto, ready, sleep } = c;
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto("/app"); await ready((p) => p.getByRole("link", { name: /things? needs? you/ }), 2000);
    await page.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 3000 }).catch(() => {}); await sleep(900);
    await tasks(c);
  },
  beats: [
    { id: "open", card: "question", say: ["Someone asked for a price. How do I get them onto the schedule?", "It takes a price, a yes, a booking, and a cleaner. Those are four different things. Let's take one customer through them."] },
    {
      id: "read", step: "Read the request", say: ["This is Home. Under Open tasks, there's a booking request. Dana sent it through your booking form.", "Open it, and read Next action. Dana would like Thursday, January 7th, at 9 AM, and saw an estimate of $243.75. Then the part that's yours. Contact the customer.", "One thing isn't on this note. How big the home is. You'll need that for the price, so ask."],
      async do(c) {
        await c.shot(0.3); c.say(0); await c.look(null); await c.ring((p) => task(p).first().locator("xpath=ancestor::button[1]"), { pad: 3, hold: 4 }); c.unring();
        c.say(1); await c.click(task, { then: button("Close as done"), settle: 1200, fade: 0.3 }); const what = (p) => p.getByText(/^This page sends a request\. The team replies/).last(); await c.look([what, words("Relevant context")], { zoom: 1.4 }); await c.ring(what, { pad: [10, 8], hold: 9 }); c.say(2); c.wait(4.5); c.unring();
      },
    },
    {
      id: "who", step: "Check who it is", say: ["Before you add anyone, look in Clients. Search for the name.", "Dana's already here. The form made this record, with the address. So don't add Dana again. And look. Nothing booked."],
      async do(c) {
        const row = (p) => p.getByRole("row").filter({ hasText: "Dana Whitfield" }); c.say(0); await c.look(null, { dur: 0.4 }); await c.goto("/app/clients"); await c.ready(row, 1500); await c.cut(0.4); await c.type((p) => p.getByPlaceholder(/^Search name, contact/), "Dana", { rate: 0.1 }); await c.sleep(900); await c.shot(0.3, 0.2);
        c.say(1); await c.ring(row, { pad: 3, hold: 5 }); c.unring(); await c.ring((p) => row(p).getByText("Nothing booked"), { pad: [12, 9], hold: 2 }); c.unring();
      },
    },
    {
      id: "start", step: "Prepare the estimate", say: ["Now open Sales, then Internal Booking. This is where your office books for a customer. Choose New booking.", "Search for Dana, and choose the address.", "Then the home. I asked, and it's three bedrooms, two bathrooms. Next, the Standard clean."],
      async do(c) {
        c.say(0); await c.goto("/app/agents/sales/internal-booking"); await c.ready(button("New booking"), 1300); await c.cut(0.4); c.wait(2.8); await c.click(button("New booking"), { then: (p) => p.getByLabel(/^Search customers by name/), settle: 3200, fade: 0.35 });
        c.say(1); await c.type((p) => p.getByLabel(/^Search customers by name/), "Dana", { rate: 0.1 }); await c.ready(button(/2207 Alder Creek/), 900); await c.cut(0.2); await c.click(button(/2207 Alder Creek/), { then: (p) => p.getByLabel(/^Bedrooms/), settle: 1500, fade: 0.25 });
        c.say(2); await c.scroll({ to: words("Home details"), top: 260 }, { s: 0.8 }); await c.type((p) => p.getByLabel(/^Bedrooms/), "3", { rate: 0.1 }); await c.type((p) => p.getByLabel(/^Bathrooms/), "2", { rate: 0.1 }); await c.page.keyboard.press("Tab"); await c.sleep(600);
        await c.scroll({ to: "#service", top: 250 }, { s: 1 }); await c.click(choice(/^Standard clean/), { settle: 2600, fade: 0.25 });
      },
    },
    {
      id: "match", step: "Match the price they saw", say: ["Stop here, and read the quote. $195. But your form told Dana $243.75.", "Scroll to Price, and you'll see why. Regular price is for customers you already clean for. Dana's new. So choose First-clean price. And now, the two agree.", "This question is required, too. How will the crew get in. Dana will be home."],
      async do(c) {
        c.say(0); await c.look(total, { zoom: 1.5 }); await c.ring(total, { pad: 10, hold: 5 }); c.unring(); await c.look(null);
        c.say(1); await c.scroll({ to: words("Regular price"), top: 470 }, { s: 1 }); const both = (p) => p.getByText("Regular price", { exact: true }).locator("xpath=ancestor::*[contains(., 'First-clean price')][1]"); await c.ring(both, { pad: 7, hold: 5 }); c.unring(); await c.click(choice(/^First-clean price/), { settle: 2600, fade: 0.25 }); await c.ring(total, { pad: 10, hold: 2.4 }); c.unring();
        c.say(2); await c.type((p) => p.getByLabel(/How will the crew get in/), "Dana will be home", { rate: 0.04 }); await c.page.keyboard.press("Tab"); await c.sleep(1800); await c.shot(0.4, 0.2);
      },
    },
    {
      id: "when", step: "Check the time", say: ["Now the time Dana asked for. January 7th, 9 AM. Selestial checks your cleaners as you go. One's free, and this visit needs one.", "Then how they'll pay. We'll invoice Dana after the clean."],
      async do(c) {
        c.say(0); await c.scroll({ to: "#schedule", top: 250 }, { s: 1 }); await c.point((p) => p.getByLabel("Date", { exact: true })); await c.fill([[(p) => p.getByLabel("Date", { exact: true }), "2027-01-07"]]); await c.sleep(900); await c.click((p) => p.getByRole("combobox", { name: "Arrival time" }), { then: (p) => p.getByRole("option", { name: /^9:00 AM/ }), settle: 600, fade: 0.2 }); await c.click((p) => p.getByRole("option", { name: /^9:00 AM/ }), { then: words(/^Exactly 1 cleaner free/), settle: 1500, fade: 0.25 });
        await c.ring((p) => p.getByText(/^Exactly 1 cleaner free/).first().locator("xpath=ancestor-or-self::*[contains(., 'Last crew available')][1]"), { pad: 7, hold: 4 }); c.unring();
        c.say(1); await c.scroll({ to: "#payment", top: 250 }, { s: 1 }); await c.click(choice(/^Pay after service/), { settle: 2200, fade: 0.25 }); c.wait(0.6);
      },
    },
    {
      id: "quote", step: "Save the quote", say: ["Under Review, start with Save quote. It keeps this price for 14 days. But read what it says. Nothing is booked, and no time is held.", "And nothing was sent to Dana. So call or write, with the price and the time."],
      async do(c) {
        c.say(0); await c.scroll({ to: words("Save a quote"), top: 330 }, { s: 1 }); await c.click(button("Save quote"), { then: words(/^Quote saved/), settle: 900, fade: 0.25 }); await c.ring(action("Save a quote"), { pad: 5, hold: 6.5 }); c.unring();
        c.say(1); await c.scroll({ to: words(/^Quote saved/), top: 560 }, { s: 0.8 }); await c.ring(words(/^Quote saved/), { pad: 5, hold: 4 }); c.unring();
      },
    },
    { id: "four", card: "four", say: ["This is where bookings go wrong. So keep four things apart.", "A saved quote. You have a price.", "A yes. The customer agreed to it.", "A confirmed booking. It's on your calendar.", "And coverage. A cleaner said they'll go."] },
    {
      id: "book", step: "Book it", say: ["Say Dana calls back, and says yes. Open Quotes and Proposals. There's the quote, and it says Held. That's the price, not the time. Choose Continue to booking.", "Under Book and confirm now, choose Confirm booking.", "Booking confirmed, and handed to Dispatch. You may also see a note that no crew is free at that time. That's this booking, filling the spot. Don't book it again."],
      async do(c) {
        c.say(0); await c.goto("/app/agents/sales/quotes-proposals"); await c.ready(words("Continue to booking"), 1500); await c.cut(0.4); await c.ring(words(/^Held until/), { pad: [9, 7], hold: 7 }); c.unring(); await c.click(words("Continue to booking"), { then: button("Confirm booking"), settle: 3600, fade: 0.35 });
        c.say(1); await c.scroll({ to: words("Book and confirm now"), top: 300 }, { s: 1.4 }); await c.click(button("Confirm booking"), { then: words("Booking confirmed"), settle: 2200, fade: 0.35 }); await c.scroll({ to: words("Booking confirmed"), top: 470 }, { s: 0.5 });
        c.say(2); await c.ring(within("Booking confirmed", "Open in Dispatch"), { pad: 6, hold: 3.4 }); await c.ring((p) => p.getByText(/^No crew is free at that time/).first().locator("xpath=ancestor::*[contains(., 'Still needed')][1]"), { pad: 6, hold: 6 }); c.unring();
      },
    },
    {
      id: "once", step: "Check it's there once", say: ["Now prove it. Open Calendar, and go to that week. There's Dana. Thursday, 9 AM. Once.", "Open it. The right customer, the right address. Further down, the price. $243.75.", "And at the top, Needs coverage. Nobody has agreed to do this clean yet."],
      async do(c) {
        const visit = (p) => p.getByRole("button", { name: /^Dana Whitfield\. Cleaning/ }); c.say(0); await c.goto("/app/calendar"); await c.ready(button("Next week"), 1600); await c.cut(0.4); await c.click(button("Next week"), { settle: 1300, fade: 0.25 }); await c.click(button("Next week"), { then: visit, settle: 1500, fade: 0.25 }); await c.ring(visit, { pad: 4, hold: 3 }); c.unring();
        c.say(1); await c.click(visit, { at: [0.5, 0.2], then: words("Needs coverage"), settle: 1400, fade: 0.3 }); await c.ring([878, 274, 540, 56], { pad: 0, hold: 3.4 }); await c.ring((p) => p.getByRole("dialog").getByText("$243.75", { exact: true }).first(), { pad: [12, 8], hold: 2.4 }); c.unring();
        c.say(2); await c.look([865, 0, 575, 240], { zoom: 1.5 }); await c.ring(words("Needs coverage"), { pad: [9, 7], hold: 1.8 }); await c.ring(words(/^No cleaner has been offered this visit/), { pad: [10, 7], hold: 3 }); c.unring();
      },
    },
    {
      id: "close", step: "Close the request", say: ["One loose end. The original request is still open on Home, because booking the clean doesn't close it. Choose Close as done. The customer confirmed. Then Close the task."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.4 }); await tasks(c); await c.cut(0.4); await c.click(task, { then: button("Close as done"), settle: 1200, fade: 0.3 }); c.wait(1); await c.click(button("Close as done"), { then: button("Close the task"), settle: 700, fade: 0.2 }); await c.click((p) => p.getByRole("radio", { name: "The customer confirmed" }), { settle: 400 }); await c.click(button("Close the task"), { then: words("This task is closed."), settle: 900, fade: 0.25 }); c.wait(1);
      },
    },
    { id: "task", card: "task", say: ["Your turn.", "Take one real request, check the client first, and match the price they saw.", "After you book it, find it on your calendar. Is it there once? And does it still need a cleaner?", "Next, we'll find Dana a cleaner, and move the clean to the afternoon."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 8</div><h1><span data-at=".1" data-fx="line">“How much is it?”</span><span data-at=".25" data-fx="line"><em>Now book it.</em></span></h1><p class="lede" data-at="s1">Turn a quote request into a booked clean.</p></div></div>`,
    four: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Four steps.</span><span data-at=".15" data-fx="line"><em>None means the next.</em></span></h2><div class="ways four"><div class="tile" data-at="s1"><div class="tk">Quote saved</div><div class="ts">You have a price.</div></div><div class="tile" data-at="s2"><div class="tk">Customer said yes</div><div class="ts">They agreed to it.</div></div><div class="tile" data-at="s3"><div class="tk">Booking confirmed</div><div class="ts">It’s on your calendar.</div></div><div class="tile" data-at="s4"><div class="tk">Covered</div><div class="ts">A cleaner said they’ll go.</div></div></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">On the calendar.</span><span data-at=".2" data-fx="line"><em>Exactly once.</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>Check Clients before you add anyone</li><li data-at="s1+2.6"><b>2</b>Match the price they already saw</li><li data-at="s2"><b>3</b>Find the clean on your calendar, and check its coverage</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Assign a cleaner and handle a reschedule</span></div></div></div>`,
  },
};
