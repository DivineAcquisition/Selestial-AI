/** Lesson 2. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
const aside = (p) => p.locator('aside[aria-label^="Preview"]');
const sum = (p) => aside(p).locator("details").filter({ hasText: "How it adds up" });
const big = (p) => aside(p).locator("span[aria-hidden]").filter({ hasText: /^\$\d+\.\d\d$/ });

export default {
  n: 2,
  id: "setup-services",
  title: "Build a service and check what a customer will pay",
  task: "Test one home you've already priced, and find any charge that doesn't belong.",
  start: { path: "/app/services", label: "Services" },
  hide: ["Your team", "Ask Selestial", "Open Selestial", "Finish this draft"],
  // Starts where lesson 1 stops: the same company, with the drafts from its setup.
  async before({ goto, ready }) {
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto("/app/services"); await ready((p) => p.getByText("Standard clean", { exact: true }), 2500);
  },
  beats: [
    { id: "open", card: "question", say: ["How do I make sure Selestial quotes a clean the way I price it?", "Test it on a home you already know the price of. Here's how."] },
    {
      id: "find", step: "Open the service", say: ["Open Services. These are the drafts from setup. None of them can be booked yet.", "We'll start with the Standard clean, for homes. Choose Finish."],
      async do(c) {
        const row = (p) => p.getByText("Standard clean", { exact: true });
        await c.shot(0.3); c.say(0); c.wait(1.2); await c.scroll({ to: row, top: 330 }, { s: 0.9 }); await c.look(row, { zoom: 1.35, dx: 330, dy: 60 });
        await c.ring((p) => p.locator("li, article").filter({ has: p.getByText("Standard clean", { exact: true }) }).getByText("Not online yet"), { hold: 1.4, pad: 3, radius: 8 });
        c.say(1); const finish = (p) => p.locator("li, article").filter({ has: p.getByText("Standard clean", { exact: true }) }).getByText("Finish", { exact: true });
        await c.click(finish, { then: (p) => p.getByRole("dialog"), settle: 1500, fade: 0.4, after: 0.4 }); await c.look(null, { dur: 0.7 });
      },
    },
    {
      id: "examples", say: ["First, a warning. These amounts are examples. Selestial doesn't know your market, so it won't publish them until you say they're right.", "We'll come back to this. Close it, and look at the service itself."],
      async do(c) {
        c.say(0); await c.look((p) => p.getByRole("dialog"), { zoom: 1.3 }); c.wait(4); c.say(1); await c.look(null, { dur: 0.7 });
        await c.click((p) => p.getByRole("dialog").getByRole("button", { name: "Close" }), { settle: 900 });
      },
    },
    {
      id: "scope", step: "Check what's included", say: ["Start with what the price buys. What's included, room by room, and just as important, what isn't.", "Further down, how long it takes. Two hours of cleaner time for a small home, and more for each extra room. That's what your schedule will hold."],
      async do(c) {
        const inc = (p) => p.getByText("What's included", { exact: true }), not = (p) => p.getByText("Not included", { exact: true });
        c.say(0); await c.scroll({ to: inc, top: 200 }, { s: 1 }); await c.look(inc, { zoom: 1.4, dx: 220, dy: 190 }); c.wait(1.2);
        await c.scroll({ to: not, top: 330 }, { s: 1 }); await c.ring(not, { hold: 1.2 }); c.unring();
        c.say(1); const time = (p) => p.getByLabel("Base cleaner-time");
        await c.look(null, { dur: 0.6 }); await c.scroll({ to: time, top: 470 }, { s: 1.1 }); await c.look(time, { zoom: 1.45, dx: -100, dy: 20 }); await c.ring((p) => time(p).locator("xpath=.."), { hold: 2.6, label: "Cleaner time, not price", side: "top" }); c.unring();
      },
    },
    {
      id: "method", step: "Choose how you charge", say: ["Now, how you charge. We price homes by bedrooms and bathrooms, so we'll stay with that.", "The base price covers one bedroom and one bathroom. Each extra room adds its own amount."],
      async do(c) {
        const how = (p) => p.getByText("How it's priced", { exact: true });
        await c.look(null, { dur: 0.6 }); await c.scroll({ to: how, top: 150 }, { s: 0.8 }); c.say(0); await c.look(how, { zoom: 1.4, dx: 250, dy: 120 });
        await c.ring((p) => p.getByText("Bedrooms and bathrooms", { exact: true }).locator("xpath=../.."), { hold: 2.2, pad: 5 }); c.unring();
        c.say(1); await c.look((p) => p.getByLabel("Base price"), { zoom: 1.4, dx: 160, dy: 40 }); await c.ring((p) => p.getByLabel("Base price").locator("xpath=.."), { hold: 1.8 }); await c.ring((p) => p.getByLabel("Each extra bedroom").locator("xpath=.."), { hold: 1.4 }); await c.ring((p) => p.getByLabel("Each extra bathroom").locator("xpath=.."), { hold: 1.2 }); c.unring();
      },
    },
    { id: "ways", card: "ways", say: ["Your business may work differently.", "If every clean costs the same, choose Fixed price. If size is what matters, choose Size bands.", "And if you price offices after a walkthrough, open More ways to price, and choose Custom quote. Customers ask for a price, instead of booking one."] },
    {
      id: "known", step: "Test a home you know", say: ["Here's the test. Think of a home you've already priced. Ours has three bedrooms and two bathrooms, and we charge one ninety-five.", "The preview already shows a three bedroom, two bathroom home. It says one eighty-five. That's ten dollars short.", "How it adds up shows you why. The rooms are right. It's the base price that's low."],
      async do(c) {
        c.say(0); await c.look(big, { zoom: 1.5, dx: 60, dy: 40 }); c.wait(4.2);
        c.say(1); await c.ring(big, { hold: 2.6, pad: [8, 3], radius: 10, label: "We charge $195", side: "top" }); c.unring();
        c.say(2); await c.click((p) => sum(p).locator("summary"), { settle: 600, after: 0.3 }); await c.look(sum, { zoom: 1.55, dx: 0, dy: -20 }); await c.ring(sum, { hold: 2.4 }); c.unring();
      },
    },
    {
      id: "fix", step: "Correct the price", say: ["So change the base price, from one twenty, to one thirty.", "And now it matches: one ninety-five. That's our price, for a home we know."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.8 }); await c.type((p) => p.getByLabel("Base price"), "3", { over: [1, 2], rate: 0.3 }); await c.page.keyboard.press("Tab"); await c.sleep(1500); await c.shot(0.3, 0.2);
        c.say(1); await c.look(big, { zoom: 1.5, dx: 60, dy: 40 }); await c.ring(big, { hold: 2.6, pad: [8, 3], radius: 10, label: "Matches", side: "top" }); c.unring();
      },
    },
    {
      id: "oven", step: "Change one detail", say: ["Now change one thing. Open Try an example job, and add the inside of the oven.", "The total goes up to two thirty.", "Look at the lines. The clean is still one ninety-five. The oven is thirty-five, once. If a charge appears here that you'd never ask for, this is where you catch it."],
      async do(c) {
        c.say(0); const tryit = (p) => aside(p).locator("summary", { hasText: "Try an example job" });
        await c.look(tryit, { zoom: 1.4, dy: 220 }); await c.click(tryit, { settle: 700, after: 0.4 });
        await c.click((p) => aside(p).getByRole("checkbox", { name: /^Inside the oven/ }), { settle: 900, after: 0.5 });
        c.say(1); await c.scroll({ to: big, top: 330 }, { s: 1, over: [1200, 500] });
        await c.look(big, { zoom: 1.5, dx: 60, dy: 190 }); await c.ring(big, { hold: 1.2, pad: [8, 3], radius: 10 }); c.unring();
        if (!(await c.loc(sum).evaluate((e) => e.open))) await c.click((p) => sum(p).locator("summary"), { settle: 600 });
        c.say(2); await c.ring(sum, { hold: 5 }); c.unring();
      },
    },
    { id: "adds", card: "sum", say: ["That's the whole check. Base price, plus two more bedrooms, plus one more bathroom.", "Then the extra, by itself. Every line should be one you'd be happy to explain on the phone."] },
    {
      id: "unsure", step: "Not sure of a price yet?", say: ["If your prices aren't ready, leave the service as a draft. The booking form from your setup asks customers to request a quote, so nobody sees an example price."],
      async do(c) { c.say(0); await c.look(null, { dur: 0.7 }); await c.scroll(-3000, { s: 1.2 }); const live = (p) => p.getByText(/not live yet/); await c.look(live, { zoom: 1.5, dx: 60, dy: 90 }); await c.ring(live, { hold: 3, pad: [9, 3], radius: 9 }); c.unring(); },
    },
    {
      id: "confirm", step: "Confirm and publish", say: ["When the price is right, choose Review and publish.", "These are the amounts only you can confirm, extras and discounts included. Read each one.", "Then turn on These prices are right for my market.", "Say why you're making the change, and choose Publish."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.6 }); await c.click((p) => p.getByRole("button", { name: "Review & publish" }), { settle: 1100, after: 0.5 });
        const own = (p) => aside(p).getByText("Only you can confirm these"), sw = (p) => aside(p).getByRole("switch");
        c.say(1); if ((await c.box(own)).y > 420) await c.scroll({ to: own, top: 230 }, { s: 0.8, over: [1200, 500] }); await c.look([own, sw], { zoom: 1.45 }); c.wait(3.4);
        c.say(2, 1.1); await c.click(sw, { settle: 1800, after: 0.6 });
        c.say(3); const why = (p) => aside(p).getByLabel(/Why this change/); await c.look(null, { dur: 0.6 }); if ((await c.box(why)).y > 560) await c.scroll({ to: why, top: 420 }, { s: 0.9, over: [1200, 500] });
        await c.type(why, "Opening price for our Standard clean", { rate: 0.04 });
        const go = (p) => aside(p).getByRole("button", { name: /^Publish/ }); if ((await c.box(go)).y > 760) await c.scroll({ to: go, top: 640 }, { s: 0.6, over: [1200, 500] });
        await c.click(go, { then: (p) => p.getByRole("dialog").or(p.getByRole("alertdialog")), settle: 900, fade: 0.25, after: 0.4 });
      },
    },
    {
      id: "live", step: "Check whether customers can book it", say: ["Read this before you choose Publish. New quotes and new visits will use this price. But customers can't book it online yet.", "Publishing a service never publishes a booking form. That's a separate decision, with its own approval.", "Here's how to check. At the top, live version one, used for new quotes and visits."],
      async do(c) {
        const dlg = (p) => p.getByRole("dialog").or(p.getByRole("alertdialog"));
        c.say(0); await c.look(dlg, { zoom: 1.6 }); c.wait(3.6); await c.ring((p) => dlg(p).getByText(/customers can't book it online yet/), { hold: 2.6 }); c.say(1); c.wait(3.2); c.unring();
        await c.click((p) => dlg(p).getByRole("button", { name: "Publish" }), { then: (p) => p.getByText(/live version 1/), settle: 1800, fade: 0.4, after: 0.2 });
        await c.page.evaluate(() => scrollTo(0, 0)); await c.sleep(300); await c.cut(0.3);
        const live = (p) => p.getByText(/live version 1/); c.say(2); await c.look(live, { zoom: 1.5, dx: 60, dy: 110 }); await c.ring(live, { hold: 3, pad: [9, 3], radius: 9 });
      },
    },
    { id: "gate", card: "gate", say: ["So remember the order. A draft is only yours.", "Publish the service, and your quotes use the price.", "Publish a booking form that offers it, and then customers can book."] },
    { id: "task", card: "task", say: ["Your turn.", "Pick a home you've already priced, and enter it in Try an example job.", "Match the total. Then add one extra, and check that only one line changed.", "Next, we'll bring in your clients."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 2</div><h1><span data-at=".1" data-fx="line">Does Selestial quote</span><span data-at=".25" data-fx="line"><em>the way you price?</em></span></h1><p class="lede" data-at="s1">Build a service, and check what a customer will pay.</p></div></div>`,
    ways: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Price it</span><span data-at=".15" data-fx="line"><em>the way you already do.</em></span></h2><div class="ways"><div class="tile" data-at="s1"><div class="tk">Fixed price</div><div class="ts">Every clean of this kind costs the same.</div><div class="chip">$150 a visit</div></div><div class="tile" data-at="s1+3"><div class="tk">Size bands</div><div class="ts">The price follows the square footage.</div><div class="chip">1,000–1,999 sq ft: $160</div></div><div class="tile" data-at="s2"><div class="tk">Custom quote</div><div class="ts">You set the price after a walkthrough.</div><div class="chip">Under More ways to price</div></div></div></div></div>`,
    sum: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Every line is one <em>you can explain.</em></span></h2><div class="sum" data-at=".2"><p data-at="s0+.7"><span>Base price<small>1 bedroom, 1 bathroom</small></span>$130.00</p><p data-at="s0+2.3"><span>Bedrooms<small>2 more × $20.00</small></span>$40.00</p><p data-at="s0+3.9"><span>Bathrooms<small>1 more × $25.00</small></span>$25.00</p><p data-at="s1"><span>Inside the oven<small>once, per visit</small></span>$35.00</p><p class="tot" data-at="s1+1.2"><span>Total</span><b>$230.00</b></p></div></div></div>`,
    gate: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Two decisions stand</span><span data-at=".15" data-fx="line"><em>before a booking.</em></span></h2><div class="gate"><div class="tile" data-at="s0+1"><div class="tk">Draft</div><div class="ts">Only you and your team can see it.</div></div><div class="arr" data-at="s1">→</div><div class="tile" data-at="s1"><div class="tk">Published service</div><div class="ts">New quotes and visits use this price.</div></div><div class="arr" data-at="s2">→</div><div class="tile" data-at="s2"><div class="tk">Published booking form</div><div class="ts">Customers can book it online.</div></div></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">Match a price</span><span data-at=".2" data-fx="line"><em>you already charge.</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>Open a service, then Try an example job</li><li data-at="s1+2"><b>2</b>Enter a home you’ve already priced</li><li data-at="s2"><b>3</b>Match the total, then add one extra</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Bring in clients, properties and upcoming cleans</span></div></div></div>`,
  },
};
