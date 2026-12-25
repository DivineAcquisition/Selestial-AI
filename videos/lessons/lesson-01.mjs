/** Lesson 1. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
import { execFileSync } from "node:child_process";
const box = (name) => (p) => p.getByRole("checkbox", { name });
const cont = (p) => p.getByRole("button", { name: "Continue", exact: true });

export default {
  n: 1,
  id: "setup-company",
  title: "Set up your company and find your first result",
  task: "Reopen the first item Selestial saved for you, and name the next decision it needs.",
  start: { path: "/app", label: "Home. A new account opens on “Set up your company” instead." },
  hide: ["Your team", "Ask Selestial", "Open Selestial", "Finish this draft"],
  async before({ goto, ready }) {
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto("/app"); await ready((p) => p.getByLabel("Company name"), 1500);
  },
  beats: [
    { id: "open", card: "question", say: ["What do I need to tell Selestial, before it can help me?", "Less than you'd think. Let's set up a cleaning company, and get to a first piece of work you can open."] },
    {
      id: "create", step: "Create your company", say: ["Start with your company name, the way your customers know it.", "Then look at the time zone. Selestial reads it from your device. Change it if your business runs on a different clock."],
      async do(c) {
        await c.shot(0.2); await c.say(0); await c.look((p) => p.getByLabel("Company name"), { zoom: 1.45, dy: 90 });
        await c.type((p) => p.getByLabel("Company name"), "Juniper Cleaning Co.", { rate: 0.06 });
        c.say(1); await c.ring((p) => p.getByRole("combobox", { name: /Time zone/ }).locator("xpath=.."), { pad: 4, radius: 11, label: "The clock your business runs on", side: "right", hold: 2.6 });
      },
    },
    { id: "clock", card: "clock", say: ["Here's why that matters.", "Book a clean for nine in the morning, and it's nine on your company's clock. Reminders and deadlines follow it too.", "With the wrong time zone, all of it runs an hour early, or an hour late."] },
    {
      id: "agree", say: ["Agree to the terms, and choose Create company."],
      async do(c) {
        c.say(0); await c.look((p) => p.getByRole("button", { name: "Create company" }), { zoom: 1.45, dy: -90 });
        await c.click((p) => p.getByRole("checkbox").first());
        await c.click((p) => p.getByRole("button", { name: "Create company" }), { then: (p) => p.getByLabel("Tell us in your own words"), settle: 1200, fade: 0.4, after: 0.2 });
        await c.look(null, { dur: 0.7 });
        if (process.env.AFTER_CREATE) execFileSync("bash", ["-c", process.env.AFTER_CREATE], { stdio: "inherit" });
      },
    },
    {
      id: "goals", step: "Say what you want help with", say: ["Now say what you want help with, in your own words.", "Selestial suggests Sales, and shows you which words made it think so. Choose Add.", "Keeping jobs covered is Dispatch's work, and it wasn't suggested. So tick it yourself."],
      async do(c) {
        c.say(0); await c.look((p) => p.getByLabel("Tell us in your own words"), { zoom: 1.5, dy: 60 });
        await c.type((p) => p.getByLabel("Tell us in your own words"), "Help me convert more estimates and keep my schedule covered", { rate: 0.042 });
        await c.ready('section[aria-label="From what you wrote"]', 700); await c.shot(0.2, 0.3);
        c.say(1); await c.ring('section[aria-label="From what you wrote"]', { hold: 2.6 });
        await c.click((p) => p.locator('section[aria-label="From what you wrote"]').getByRole("button", { name: /^Add/ }).first(), { settle: 900 });
        c.say(2); await c.look(box(/^Keep jobs covered/), { zoom: 1.4, dx: 330 });
        await c.click(box(/^Keep jobs covered/), { settle: 900, after: 1 });
      },
    },
    {
      id: "first", step: "Choose what comes first", say: ["You'll get help with both. But one is prepared first, so choose the one that would change your week.", "For this owner, that's answering leads and preparing quotes."],
      async do(c) {
        const q = (p) => p.getByText("Which should we prepare first?");
        await c.look(null, { dur: 0.6 }); await c.scroll({ to: q, top: 330 }); c.say(0);
        await c.look(q, { zoom: 1.5, dy: 30, dx: 190 });
        c.say(1); await c.click((p) => p.getByRole("radio", { name: /Answer leads and prepare quotes/ }), { settle: 600, after: 0.8 });
        await c.look(null, { dur: 0.7 });
        await c.click(cont, { then: (p) => p.getByText("Confirm a few essentials"), settle: 900, fade: 0.35 });
      },
    },
    {
      id: "essentials", step: "Confirm the essentials", say: ["Confirm a few essentials. Your name and time zone are already here, so you only add what's new.", "Where you're based. And the kinds of cleaning you do. We look after homes, and small offices too."],
      async do(c) {
        await c.shot(0.2); c.say(0); await c.look((p) => p.getByText("Confirm a few essentials"), { zoom: 1.3, dx: 200, dy: 200 }); c.wait(1.5);
        c.say(1); await c.type((p) => p.getByLabel(/Where you.re based/), "Austin, TX");
        await c.click((p) => p.getByRole("checkbox", { name: /^Homes/ })); await c.click((p) => p.getByRole("checkbox", { name: /^Offices and businesses/ }), { settle: 900, after: 0.5 });
        await c.look(null, { dur: 0.7 });
        await c.click(cont, { then: (p) => p.getByText("Add what makes your first result useful"), settle: 900, fade: 0.35 });
      },
    },
    {
      id: "work", step: "Explain how you work", say: ["Next, how you work. If your prices aren't settled, choose I'll finish pricing later. It won't hold you up.", "Say how often you'd like customers to come back, and how you price a clean.", "Then how new customers reach you, and the areas you serve."],
      async do(c) {
        const pick = (role, name) => (p) => p.getByRole(role, { name });
        await c.shot(0.2); c.say(0); await c.look((p) => p.getByText("Do you already have prices you want to use?"), { zoom: 1.4, dx: 190, dy: 110 });
        await c.click(pick("radio", /finish pricing later/), { settle: 700, after: 0.8 });
        c.say(1); await c.scroll({ to: (p) => p.getByText("How often would you like customers to come back?"), top: 190 }, { s: 0.8 });
        await c.click(pick("radio", /Every two weeks/)); await c.click(pick("radio", /By bedrooms and bathrooms/), { after: 0.6 });
        c.say(2); await c.scroll({ to: (p) => p.getByText("How do new customers reach you today?"), top: 190 }, { s: 0.8 });
        await c.click(pick("checkbox", /^Phone calls/)); await c.click(pick("checkbox", /^A form on my website/));
        await c.look((p) => p.getByLabel(/Which areas do you serve/), { zoom: 1.4, dx: 0, dy: -60 }); await c.type((p) => p.getByLabel(/Which areas do you serve/), "Austin and Round Rock", { rate: 0.045 }); c.wait(0.4);
        await c.look(null, { dur: 0.7 });
        await c.click(cont, { then: (p) => p.getByText("Review your workspace"), settle: 1300, fade: 0.35 });
      },
    },
    {
      id: "review", step: "Check what it understood", say: ["Before anything is prepared, Selestial shows you what it understood. Read this part slowly.", "Here's what we clean, what a customer will be asked, and one decision still open: our rates.", "Beside each agent, check for On your plan. If one needs a different plan, it says so here. You can look any time in Settings, under Plan and usage."],
      async do(c) {
        await c.shot(0.2); c.say(0); c.wait(1.2); c.say(1);
        await c.look([(p) => p.getByText("Services offered"), (p) => p.getByText("A walkthrough time, or a quote by email")], { zoom: 1.45, dx: 40, dy: 10 });
        c.wait(3); await c.ring((p) => p.getByText("Your rates: example prices are never shown to customers.", { exact: false }).locator("xpath=ancestor::div[1]"), { hold: 1.8 });
        c.unring(); c.say(2); await c.look((p) => p.getByText("On your plan").first(), { zoom: 1.75, dx: 40 });
        await c.ring((p) => p.getByText("On your plan").first(), { pad: 4, label: "Included in your plan", side: "right", hold: 3.2, radius: 20 });
      },
    },
    {
      id: "fix", step: "Correct a detail", say: ["Now, one detail is wrong. We also clean in Pflugerville, and it isn't here. Choose Edit details.", "Open what you've already answered, and change it.", "This line helps Sales answer, do you come to me? It doesn't limit who can book. That's set by the ZIP codes in your company profile."],
      async do(c) {
        const where = (p) => p.getByText("Austin and Round Rock").first(), change = (p) => p.getByRole("button", { name: "Change: Which areas do you serve?" });
        await c.look(null, { dur: 0.6 }); await c.scroll({ to: where, top: 380 }); c.say(0);
        await c.look(where, { zoom: 1.6, dx: 130, dy: 20 }); await c.ring(where, { pad: 5, radius: 9, label: "Pflugerville is missing", side: "right", hold: 2.4 });
        await c.click((p) => p.getByRole("button", { name: "Edit details" }).first(), { then: (p) => p.getByText(/Already answered/), settle: 1000, fade: 0.35 });
        c.say(1); await c.look((p) => p.getByText(/Already answered/), { zoom: 1.35, dx: 160, dy: -60 });
        await c.click((p) => p.getByText(/Already answered/), { then: change, settle: 600 });
        if ((await c.box(change)).y > 640) await c.scroll({ to: change, top: 420 }, { s: 0.6 });
        await c.click(change, { then: (p) => p.getByLabel(/Which areas do you serve/), settle: 600 });
        const area = (p) => p.getByLabel(/Which areas do you serve/);
        if ((await c.box(area)).y > 600) await c.scroll({ to: area, top: 420 }, { s: 0.6 });
        await c.look(area, { zoom: 1.5, dy: -30 });
        await c.type(area, "Austin, Round Rock and Pflugerville", { clear: true, rate: 0.045 });
        c.say(2); await c.ring((p) => p.getByText(/it does not limit who can book/).first(), { pad: [9, 3], radius: 8, hold: 5.2 });
        c.unring(); await c.look(null, { dur: 0.7 });
        await c.click(cont, { then: (p) => p.getByText("Review your workspace"), settle: 1300, fade: 0.35 });
      },
    },
    {
      id: "build", step: "Agree to the drafts", say: ["There it is.", "Now check what you're agreeing to. Setup only prepares private drafts. It publishes, sends, and spends nothing.", "When that looks right, choose Build my workspace."],
      async do(c) {
        const where = (p) => p.getByText("Austin, Round Rock and Pflugerville").first();
        await c.scroll({ to: where, top: 330 }, { s: 0.8 }); c.say(0); await c.ring(where, { pad: 5, radius: 9, label: "Corrected", side: "right", hold: 1.4 }); c.unring();
        const only = (p) => p.getByText(/Setup only prepares private drafts/);
        c.say(1); await c.scroll({ to: only, top: 420 }, { s: 0.7 }); await c.look(only, { zoom: 1.5, dy: 30 }); await c.ring(only, { pad: [9, 3], radius: 8, hold: 3.6 }); c.unring();
        c.say(2); await c.look(null, { dur: 0.8 });
        await c.click((p) => p.getByRole("button", { name: "Build my workspace" }), { then: (p) => p.getByText(/Your team is preparing|drafts ready/).first(), settle: 350, fade: 0.35, after: 0.9 });
        await c.ready((p) => p.getByText(/\d+ drafts ready/).first(), 1800); await c.cut(0.5); c.wait(0.4);
      },
    },
    {
      id: "results", step: "See what's ready, and what's yours", say: ["In a few moments, there's real work to look at.", "Seven drafts are ready for you to review.", "And two decisions are waiting on you. Dispatch can't cover a visit until you add cleaners and set up texting."],
      async do(c) {
        c.say(0); c.wait(0.8); c.say(1); const head = (p) => p.getByText(/\d+ drafts ready/).first();
        await c.look(head, { zoom: 1.35, dx: 120, dy: 130 }); await c.ring(head, { hold: 1.6, pad: 10 }); c.unring();
        c.say(2); const add = (p) => p.getByText("Add cleaners who are ready for work").first();
        await c.look(null, { dur: 0.6 }); await c.scroll({ to: add, top: 380 }, { s: 0.9 }); await c.look(add, { zoom: 1.45, dx: 120, dy: 20 }); await c.ring((p) => add(p).locator("xpath=.."), { pad: 6, hold: 1.6 }); await c.ring((p) => p.getByText("Set up texting so job offers reach cleaners").first().locator("xpath=.."), { pad: 6, hold: 1.6, keep: true });
      },
    },
    {
      id: "open-draft", step: "Open your first result", say: ["Let's open one. This is our Standard clean, drafted from the answers we just gave.", "It says what's included, and it has a price. But it's an example price, and the page tells you so. It isn't live until you check it, and publish it.", "So that's our next decision. Is this what we charge?"],
      async do(c) {
        c.unring(); await c.look(null, { dur: 0.6 }); const row = (p) => p.getByText("Standard clean", { exact: true }).first();
        const open = (p) => p.getByRole("link", { name: "Open: Standard clean" });
        await c.scroll({ to: row, top: 360 }, { s: 0.8 }); c.say(0); await c.look(row, { zoom: 1.4, dx: 220 });
        await c.click(open, { then: (p) => p.getByText(/prices are still the template/), settle: 1500, fade: 0.45, after: 0.3 }); await c.look(null, { dur: 0.7 });
        c.say(1); c.wait(1.2); const banner = (p) => p.getByText(/prices are still the template/);
        await c.look(banner, { zoom: 1.5, dx: 120, dy: 20 }); await c.ring((p) => banner(p).locator("xpath=.."), { hold: 3.4, pad: [9, 3], radius: 8 }); c.unring(); await c.look(null); c.say(2); c.wait(1.2);
      },
    },
    {
      id: "resume", step: "Come back any time", say: ["You can stop here. Everything is saved. Return to setup, and choose Open my workspace.", "This is Home, and it's where you'll start from now on. Your drafts and decisions wait under Ready for your review.", "Choose Open beside any of them, and you're back in that draft.", "If your company is already in Selestial, begin right here, on Home. While setup is still open, choose Open setup to go back to your answers."],
      async do(c) {
        c.say(0); await c.click((p) => p.getByRole("link", { name: /Return to setup/ }).or(p.getByRole("button", { name: /Return to setup/ })).first(), { then: (p) => p.getByText(/drafts ready/).first(), settle: 1400, fade: 0.4 });
        const mine = (p) => p.getByRole("button", { name: /Open my workspace/ }).or(p.getByRole("link", { name: /Open my workspace/ })).first();
        if ((await c.box(mine)).y > 760 || (await c.box(mine)).y < 80) await c.scroll({ to: mine, top: 420 }, { s: 0.7 });
        await c.click(mine, { then: (p) => p.getByText(/Ready for your review/).first(), settle: 2200, fade: 0.45, after: 0.3 });
        c.say(1); await c.look([270, 270, 1160, 370], { pad: 14 }); await c.ring([297, 431, 1102, 182], { hold: 2.4, pad: [8, 4] }); c.unring();
        c.say(2); await c.point((p) => p.getByRole("link", { name: /^Open: Residential booking/ }).or(p.getByRole("link", { name: /^Open/ }))); c.wait(1); c.say(3); const setup = (p) => p.getByRole("link", { name: "Open setup" }).or(p.getByRole("button", { name: "Open setup" })).first();
        await c.look(setup, { zoom: 1.5, dx: 120, dy: 80 }); await c.ring(setup, { hold: 3 });
      },
    },
    { id: "task", card: "task", say: ["Your turn.", "From Home, open the first item under Ready for your review.", "Then finish this sentence: before this goes live, I need to decide…", "Next, we'll check a price together."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 1</div><h1><span data-at=".1" data-fx="line">What does Selestial</span><span data-at=".25" data-fx="line"><em>need to know first?</em></span></h1><p class="lede" data-at="s1">Set up your company, and open your first result.</p><div class="faces" data-at="s1+.4"><img src="@agents/sales.webp"><img src="@agents/dispatch.webp"><img src="@agents/recruiter.webp"><img src="@agents/customer-care.webp"><img src="@agents/quality.webp"></div></div></div>`,
    clock: `<div class="card day"><div class="mid wide"><h2><span data-at="0" data-fx="line">Nine in the morning,</span><span data-at=".15" data-fx="line"><em>on whose clock?</em></span></h2><div class="clocks"><div class="tile" data-at="s1"><div class="tk">Austin company, Central Time</div><div class="big">9:00 <small>AM</small></div><div class="ts">when the clean starts in Austin</div><div class="chip ok" data-at="s1+2.6">Reminders and deadlines on time</div></div><div class="tile" data-at="s2"><div class="tk">Set to Eastern Time by mistake</div><div class="big">8:00 <small>AM</small></div><div class="ts">when 9 AM Eastern happens in Austin</div><div class="chip warn" data-at="s2+1.5">Everything runs an hour early</div></div></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">Open your first item.</span><span data-at=".2" data-fx="line"><em>Name the next decision.</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>Home, then Ready for your review</li><li data-at="s1+1"><b>2</b>Open the first item</li><li data-at="s2"><b>3</b>“Before this goes live, I need to decide…”</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Build a service and check what a customer will pay</span></div></div></div>`,
  },
};
