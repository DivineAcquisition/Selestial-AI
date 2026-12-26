/** Lesson 1. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
import { execFileSync } from "node:child_process";
const button = (name) => (p) => p.getByRole("button", { name, exact: typeof name === "string" });
const heading = (words) => (p) => p.getByText(words, { exact: true });
const title = (words) => (p) => p.getByRole("heading", { level: 1 }).filter({ hasText: words });
const next = (p) => p.getByRole("contentinfo").getByRole("button").last();
const option = (words) => (p) => p.locator("label, [role=checkbox], [role=radio]").filter({ hasText: words });
const dlg = (p) => p.getByRole("dialog");
/** A question's screen, close enough to read: its drawing, its answers and the button under them. */
const ASK = [420, 360, 600, 290];
/** On to the next question: one picture dissolves into the other. */
const on = (c, words) => c.click(next, { then: title(words), settle: 1300, fade: 0.32 });

export default {
  n: 1,
  id: "setup-company",
  title: "Set up your company and find your first result",
  task: "Reopen the first item Selestial saved for you, and name the next decision it needs.",
  start: { path: "/app", label: "Home. A new account opens on “Set up your company” instead." },
  hide: ['css:[class*="--app-dock-offset"]', "Finish this draft", "1 thing left"],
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
        c.say(0); await c.look(null, { dur: 0.6 }); await c.scroll({ to: (p) => p.getByRole("button", { name: "Create company" }), top: 640 }, { s: 0.6 });
        await c.click((p) => p.getByRole("checkbox").first());
        await c.click((p) => p.getByRole("button", { name: "Create company" }), { then: title("on your team?"), settle: 1500, fade: 0.4, after: 0.2 });
        await c.look(null, { dur: 0.7 });
        if (process.env.AFTER_CREATE) execFileSync("bash", ["-c", process.env.AFTER_CREATE], { stdio: "inherit" });
      },
    },
    {
      id: "team", step: "Choose your team", say: ["Selestial's agents each take one kind of work. So pick the work you want help with.", "This owner needs quotes answered, and jobs covered. That's Sales, and Dispatch.", "Not sure who you need? Say it in your own words, and Selestial suggests who can help."],
      async do(c) {
        const sales = option("Answer leads and prepare quotes"), cover = option("Keep jobs covered"), own = (p) => p.getByText("Or tell us in your own words");
        c.say(0); c.wait(1.6); c.say(1, 1.4); await c.click(sales, { at: [0.3, 0.5], settle: 1100, after: 0.7 }); await c.click(cover, { at: [0.3, 0.5], settle: 1100, after: 1 });
        c.say(2); await c.scroll({ to: own, top: 300 }, { s: 1 }); await c.ring((p) => own(p).locator("xpath=ancestor-or-self::summary[1]"), { pad: 5, hold: 3 }); c.unring();
      },
    },
    {
      id: "first", step: "Choose what comes first", say: ["You'll get help with both. But one is prepared first, so choose the one that would change your week.", "For this owner, that's answering leads and preparing quotes."],
      async do(c) {
        const q = heading("Which first?"), one = (p) => p.getByRole("radiogroup", { name: "Prepare first" }).getByRole("radio").first();
        await c.scroll({ to: q, top: 330 }, { s: 0.7 }); c.say(0); await c.look(q, { zoom: 1.4, dy: 60, dx: 60 });
        c.say(1); await c.click(one, { at: [0.4, 0.5], settle: 600, after: 0.8 }); await c.look(null, { dur: 0.7 });
        await on(c, "What’s your website?");
      },
    },
    {
      id: "site", step: "Your website, if you have one", say: ["Next, your website. Enter it, and choose Read it. Selestial shows you what it found, and uses it only after you choose That's right.", "We don't have one yet, and that's fine. Choose I don't have a website."],
      async do(c) {
        const none = (p) => p.getByRole("checkbox", { name: /have a website/ });
        c.say(0); await c.look([432, 120, 576, 420], { zoom: 1.3 }); await c.ring((p) => p.getByRole("button", { name: "Read it" }), { pad: 6, hold: 5 }); c.unring();
        c.say(1); await c.click(none, { settle: 800, after: 0.8 }); await c.look(null, { dur: 0.7 }); await on(c, "Where are you based?");
      },
    },
    {
      id: "essentials", step: "Confirm the basics", say: ["Then, where you're based. Your name and time zone are already here, so just check them.", "And the kinds of cleaning you do. We look after homes, and small offices too."],
      async do(c) {
        const place = (p) => p.getByLabel(/City and state/); c.say(0); await c.look(place, { zoom: 1.35, dy: 90 }); await c.type(place, "Austin, TX", { rate: 0.07 });
        for (const [label, hold] of [["Company name", 0.9], ["Time zone", 1.2]]) await c.ring((p) => p.getByText(label, { exact: true }).locator("xpath=ancestor::*[contains(@class, 'rounded')][1]"), { pad: 3, radius: 18, hold }); c.unring(); await c.look(null, { dur: 0.6 }); await on(c, "What do you clean?");
        c.say(1); await c.click(option(/^Homes$/), { settle: 900, after: 0.5 }); await c.click(option(/^Offices and businesses$/), { settle: 900, after: 0.8 }); await on(c, "Do you already have prices");
      },
    },
    {
      id: "work", step: "Answer their questions", say: ["Now each agent asks its own questions, one at a time. Sales goes first. If your prices aren't settled, choose I'll finish pricing later. It won't hold you up.", "Say how often you'd like customers to come back, and how you price a clean.", "Then how new customers reach you, and the areas you serve.", "Skip anything you're not sure of. Dispatch has questions too, and those can wait. Choose Do the rest later."],
      async do(c) {
        c.say(0); c.wait(1.4); await c.look(ASK, { zoom: 1.22 }); c.wait(1.4); await c.click(option("I'll finish pricing later"), { settle: 700, after: 1 }); await on(c, "How often would you like");
        c.say(1); await c.click(option(/^Every two weeks$/), { settle: 600, after: 0.5 }); await on(c, "How do you price a clean?"); await c.click(option(/^By bedrooms and bathrooms$/), { settle: 600, after: 0.5 }); await on(c, "How do new customers");
        c.say(2); await c.click(option(/^Phone calls$/), { settle: 500, after: 0.2 }); await c.click(option(/^Google/), { settle: 500, after: 0.3 }); await on(c, "Which areas do you serve?");
        await c.type((p) => p.getByRole("textbox"), "Austin and Round Rock", { rate: 0.045 }); await c.sleep(900); await on(c, "What number should customers");
        c.say(3); c.wait(0.5); await on(c, "Where is your schedule kept"); await c.click(button("Do the rest later"), { then: title("what they’ll make"), settle: 1500, fade: 0.35, after: 0.3 }); await c.look(null, { dur: 0.8 });
      },
    },
    {
      id: "review", step: "Check what they'll make", say: ["Before anything is prepared, you see what each agent will make. Press a sheet to read it.", "Here's what we clean, what a customer will be asked, and one decision still open: our rates."],
      async do(c) {
        const sheet = button(/^Answer leads and prepare quotes/); c.say(0); await c.look(sheet, { zoom: 1.3, dx: 100, dy: -10 }); c.wait(1.8); await c.look(null, { dur: 0.6 });
        await c.click(sheet, { then: heading("Services offered"), settle: 900, fade: 0.3 });
        c.say(1); await c.look(dlg, { zoom: 1.4, dy: -90 }); await c.ring((p) => heading("Services offered")(p).locator("xpath=ancestor::*[self::div or self::section or self::li][1]"), { pad: 2, hold: 1.2 }); await c.ring((p) => heading("The form asks for")(p).locator("xpath=ancestor::*[self::div or self::section or self::li][1]"), { pad: 2, hold: 1.8 }); c.unring();
        await c.look(dlg, { zoom: 1.4, dy: 120 }); await c.ring((p) => p.getByText("Your rates: example prices", { exact: false }).locator("xpath=ancestor::div[1]"), { pad: 2, hold: 2.4 }); c.unring();
      },
    },
    {
      id: "fix", step: "Correct a detail", say: ["Now, one detail is wrong. We also clean in Pflugerville, and it isn't here. Choose Edit details.", "It takes you back through your answers. Continue to the one that's wrong, and change it.", "This line helps Sales answer, do you come to me? It doesn't limit who can book. That's set by the ZIP codes in your company profile."],
      async do(c) {
        const where = (p) => dlg(p).getByText("Austin and Round Rock"), area = (p) => p.getByRole("textbox"); c.say(0);
        await c.ring(where, { pad: 5, radius: 9, label: "Pflugerville is missing", side: "right", hold: 2.6 }); c.unring();
        await c.click(button("Edit details"), { then: title("Do you already have prices"), settle: 1300, fade: 0.35 }); await c.look(ASK, { zoom: 1.22, dur: 0.6 });
        c.say(1); await on(c, "How often would you like"); await on(c, "How do you price a clean?"); await on(c, "How do new customers"); await on(c, "Which areas do you serve?");
        await c.look(area, { zoom: 1.35, dy: -40 }); await c.type(area, "Austin, Round Rock and Pflugerville", { clear: true, rate: 0.045 }); await c.sleep(900);
        c.say(2); await c.ring((p) => p.getByText(/it does not limit who can book/), { pad: [-120, 5], radius: 10, hold: 5.4 }); c.unring(); await c.look(null, { dur: 0.7 });
        await on(c, "What number should customers"); await on(c, "Where is your schedule kept"); await c.click(button("Do the rest later"), { then: title("what they’ll make"), settle: 1500, fade: 0.35 });
      },
    },
    {
      id: "build", step: "Agree to the drafts", say: ["Press the sheet again. There it is.", "Now check what you're agreeing to. Setup only prepares private drafts. It publishes, sends, and spends nothing.", "If you don't have a plan yet, this page shows the plans that cover your team, and the price, before you pay.", "When that looks right, choose Build my workspace."],
      async do(c) {
        const where = (p) => dlg(p).getByText("Austin, Round Rock and Pflugerville"), only = (p) => p.getByText(/^Setup only prepares private drafts/), may = (p) => p.getByText("What they may do on their own");
        c.say(0); await c.click(button(/^Answer leads and prepare quotes/), { then: where, settle: 900, fade: 0.3 }); await c.look(dlg, { zoom: 1.4, dy: 120 }); await c.ring(where, { pad: 5, radius: 9, label: "Corrected", side: "right", hold: 1.6 }); c.unring(); await c.look(null, { dur: 0.6 });
        await c.click((p) => dlg(p).getByRole("button", { name: "Close" }), { settle: 700, fade: 0.25 }); await c.click(may, { then: only, settle: 700, fade: 0.25 });
        c.say(1); await c.look(only, { zoom: 1.4, dy: -30, dx: 30 }); await c.ring(only, { pad: [9, 4], radius: 9, hold: 4 }); c.unring(); await c.look(null, { dur: 0.7 }); c.say(2); await c.scroll(-600, { s: 0.6 }); c.wait(4.6); c.say(3);
        await c.click(button("Build my workspace"), { then: title("Your team is setting up"), settle: 500, fade: 0.35, after: 1.2 });
        await c.ready(title("got a team"), 2200); await c.cut(0.5); c.wait(0.4);
      },
    },
    {
      id: "results", step: "See what's ready, and what's yours", say: ["In a few moments, there's real work to look at.", "Open Everything they made. Seven drafts are ready for you to review.", "And two decisions are waiting on you. Dispatch can't cover a visit until you add cleaners and set up texting."],
      async do(c) {
        c.say(0); c.wait(1.2); const all = (p) => p.getByText("Everything they made"), count = (p) => p.getByText(/^7 drafts are ready/); c.say(1);
        await c.scroll({ to: all, top: 300 }, { s: 0.8 }); await c.click(all, { then: count, settle: 900, fade: 0.25 }); await c.look(count, { zoom: 1.35, dy: 90 }); await c.ring(count, { hold: 2, pad: [10, 6], radius: 10 }); c.unring();
        c.say(2); const add = heading("Add cleaners who are ready for work"), text = heading("Set up texting so job offers reach cleaners"), row = (t) => (p) => t(p).locator("xpath=ancestor::*[.//a][1]");
        await c.look(null, { dur: 0.6 }); await c.scroll({ to: add, top: 400 }, { s: 1.1 }); await c.look(row(add), { zoom: 1.35, dy: 20 }); await c.ring(row(add), { pad: [12, 6], hold: 2 }); await c.ring(row(text), { pad: [12, 6], hold: 1.8 }); c.unring();
      },
    },
    {
      id: "open-draft", step: "Open your first result", say: ["Let's open one. This is our Standard clean, drafted from the answers we just gave.", "It says what's included, and it has a price. But it's an example price, and the page tells you so. It isn't live until you check it, and publish it.", "So that's our next decision. Is this what we charge?"],
      async do(c) {
        const row = heading("Standard clean"), open = (p) => p.getByRole("link", { name: "Open: Standard clean" }), banner = (p) => p.getByText(/prices are still the template/);
        c.say(0); await c.look(null, { dur: 0.6 }); await c.scroll({ to: row, top: 360 }, { s: 0.8 }); await c.click(open, { then: banner, settle: 1800, fade: 0.45, after: 0.3 });
        c.say(1); c.wait(1.2); await c.look(banner, { zoom: 1.45, dx: 160, dy: 40 }); await c.ring(banner, { hold: 3.6, pad: [10, 5], radius: 9 }); c.unring(); await c.look(null); c.say(2); c.wait(1.2);
      },
    },
    {
      id: "resume", step: "Come back any time", say: ["You can stop here. Everything is saved. Return to setup, and choose Open my workspace.", "This is Home, and it's where you'll start from now on. Your drafts and decisions wait under Ready for your review.", "Choose Open beside any of them, and you're back in that draft.", "If your company is already in Selestial, begin right here, on Home. While setup is still open, choose Open setup to go back to your answers."],
      async do(c) {
        c.say(0); await c.click((p) => p.getByRole("link", { name: /Return to setup/ }).or(p.getByRole("button", { name: /Return to setup/ })), { then: title("got a team"), settle: 1800, fade: 0.4 });
        const ready = (p) => p.getByText(/^Ready for your review/), setup = (p) => p.getByRole("link", { name: "Open setup" }).or(p.getByRole("button", { name: "Open setup" }));
        await c.click(button("Open my workspace"), { then: ready, settle: 2600, fade: 0.45, after: 0.3 }); c.say(1); c.wait(1.6); await c.scroll({ to: ready, top: 330 }, { s: 0.9 });
        const list = (p) => ready(p).locator("xpath=ancestor-or-self::*[.//a[contains(., 'Open')]][1]"); await c.look(list, { zoom: 1.2 }); await c.ring(list, { hold: 2.6, pad: [8, 6] }); c.unring();
        c.say(2); await c.point((p) => p.getByRole("link", { name: /^Open: Residential booking/ })); c.wait(1); c.say(3); await c.look(setup, { zoom: 1.4, dx: 150, dy: 90 }); await c.ring(setup, { hold: 3 });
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
