/** Lesson 6. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
const button = (name) => (p) => p.getByRole("button", { name, exact: typeof name === "string" });
const heading = (words) => (p) => p.getByText(words, { exact: true });
const row = (words) => (p) => p.getByText(words, { exact: true }).last().locator("xpath=ancestor::li[1]");
const level = (words) => (p) => row(words)(p).getByRole("combobox");
const option = (name) => (p) => p.getByRole("option", { name });
const card = (p) => p.getByRole("button", { name: "Hold to approve" }).locator("xpath=ancestor::article[1]");
const authorizes = (p) => card(p).locator("[data-authorizes]");
const why = (p) => card(p).locator("summary");
/** Maya's own page, where "Open full page" leads. */
let maya = "";
const REMIND = "Send onboarding links and remind new cleaners about unfinished steps", ACK = "Acknowledge a client's request and ask only for what is missing or unclear";

export default {
  n: 6,
  id: "setup-agents",
  title: "Decide what your AI team can do without asking",
  task: "Put one agent action on Ask me first. Then find your next decision on Home or in Approvals.",
  start: { path: "/app/settings/agents", label: "Settings, Agent permissions" },
  hide: ['css:[class*="--app-dock-offset"]', "line:TAX_ID_KEY"],
  // Starts where lesson 5 stops. The decision it follows is one Recruiter prepared by itself after lesson 4.
  async before({ page, goto, ready, sleep }) {
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto("/app/cleaners"); await ready((p) => p.getByText("Maya Torres").last(), 1200); await page.getByText("Maya Torres").last().click(); maya = await page.getByRole("link", { name: "Open full page" }).last().getAttribute("href");
    await goto("/app"); await ready((p) => p.getByRole("link", { name: /things need you/ }), 2500);
    await page.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 3000 }).catch(() => {}); await sleep(900);
  },
  beats: [
    { id: "open", card: "question", say: ["Can Selestial help me, without sending something I haven't reviewed?", "Yes. You decide that, one action at a time. Let's follow a single decision, from start to finish."] },
    {
      id: "read", step: "Find a decision", say: ["When something is waiting for you, Home says so. Open Approvals, and there it is.", "Recruiter wants to remind Maya about onboarding. Read what a yes means. One text, to one person. That's everything you'd be agreeing to.", "Open Why Recruiter asks for the reasoning. And if you wait, nothing is sent."],
      async do(c) {
        await c.shot(0.3); c.say(0); await c.look(null); await c.ring((p) => p.getByRole("link", { name: /things need you/ }), { pad: [6, 5], radius: 24, hold: 1.8 }); c.unring(); await c.goto("/app/approvals"); await c.ready(button("Hold to approve"), 1800); await c.cut(0.4);
        c.say(1); await c.look(card, { zoom: 1.4, dy: 20 }); c.wait(1.8); await c.ring(authorizes, { pad: [8, 6], radius: 12, hold: 5 }); c.unring();
        c.say(2); await c.click(why, { settle: 600, fade: 0.2 }); await c.scroll({ to: why, top: 420 }, { s: 0.6 }); await c.ring((p) => card(p).getByText(/^3 onboarding steps still to do/).last(), { pad: [10, 6], radius: 10, hold: 1.7 }); await c.ring((p) => card(p).getByText(/^If you wait/).last().locator("xpath=ancestor-or-self::p[1]"), { pad: [10, 6], radius: 10, hold: 2 }); c.unring();
      },
    },
    {
      id: "facts", step: "Check the facts", say: ["Is that right? Open Cleaners, then Maya's page, then Paperwork. Supplies, pay and training still say To do. So the reasoning holds up."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.4 }); await c.goto("/app/cleaners"); await c.ready((p) => p.getByText("Maya Torres").last(), 1200); await c.cut(0.4); await c.click((p) => p.getByText("Maya Torres").last(), { then: (p) => p.getByText("Copy a link to this"), settle: 900, fade: 0.25 });
        await c.goto(maya); await c.ready((p) => p.locator("main h1").first(), 1300); await c.cut(0.35); await c.click((p) => p.getByRole("link", { name: /^Paperwork/ }).last(), { then: heading("Guided steps"), settle: 1200, fade: 0.3 }); await c.scroll({ to: heading("Guided steps"), top: 90 }, { s: 0.8 });
        await c.ring((p) => p.getByText("Guided steps", { exact: true }).locator("xpath=ancestor::*[contains(., 'Complete your training')][1]"), { pad: 2, hold: 2.6 }); c.unring();
      },
    },
    {
      id: "rule", step: "Find the rule behind it", say: ["So why did Recruiter ask, instead of just texting? Open Settings, then Agent permissions, and Manage Recruiter.", "Choose Customize permissions, and you'll see every action it can take. This is ours. Remind new cleaners about unfinished steps. It says Ask me first.", "Open it, and there are four levels."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.4 }); await c.goto("/app/settings/agents"); await c.ready((p) => p.getByRole("link", { name: "Manage Recruiter" }), 1500); await c.cut(0.4); await c.scroll({ to: heading("Your agents"), top: 110 }, { s: 0.9 }); await c.click((p) => p.getByRole("link", { name: "Manage Recruiter" }), { then: button("Customize permissions"), settle: 1500, fade: 0.35 });
        c.say(1); await c.click(button("Customize permissions"), { then: row(REMIND), settle: 900, fade: 0.25 }); await c.scroll({ to: row(REMIND), top: 260 }, { s: 1.5 }); await c.ring(row(REMIND), { pad: [10, 2], hold: 5 }); c.unring();
        c.say(2); await c.click(level(REMIND), { then: option(/^Off/), settle: 600, fade: 0.2 }); c.wait(1.6); await c.page.keyboard.press("Escape"); await c.sleep(400);
      },
    },
    { id: "levels", card: "levels", say: ["Off means the agent never does it.", "Ask me first. It prepares the work, and you decide.", "Act and notify me. It goes ahead, and tells you each time.", "Act automatically. It goes ahead, and you can look it up in Activity."] },
    {
      id: "review", step: "Put an action under review", say: ["Not everything starts on Ask me first. Look at Care. Acknowledging a client's request is set to Act automatically. That's why Care wrote to Marcus without asking.", "Want to see those first? Choose Ask me first. Asking you more often applies right away.", "Going the other way is slower on purpose. It shows what would change, and you have to confirm."],
      async do(c) {
        c.say(0); await c.goto("/app/settings/agents?agent=customer-care"); await c.ready(button("Customize permissions"), 1500); await c.loc(button("Customize permissions")).click(); await c.ready(row(ACK), 900); await c.cut(0.4); await c.scroll({ to: row(ACK), top: 300 }, { s: 1.1 }); await c.ring(row(ACK), { pad: [10, 2], hold: 5.5 }); c.unring();
        c.say(1); await c.click(level(ACK), { then: option(/^Off/), settle: 600, fade: 0.2 }); await c.click(option(/^Ask me first/), { settle: 2200, fade: 0.3 }); await c.scroll({ to: row(ACK), top: 300 }, { s: 0.9 }); await c.ring(row(ACK), { pad: [10, 2], hold: 2 }); c.unring(); c.say(2); c.wait(3);
      },
    },
    {
      id: "decide", step: "Make the decision", say: ["Back to Maya's reminder. Skip turns it down, and asks you why, so the agent knows what to avoid.", "I want this one to go. So I press, and hold. That's how you approve. A stray click won't do it."],
      async do(c) {
        c.say(0); await c.goto("/app/approvals"); await c.ready(button("Hold to approve"), 1800); await c.cut(0.4); await c.look(card, { zoom: 1.4, dy: 20 }); await c.click(button("Skip"), { settle: 700, fade: 0.2 }); const form = (p) => p.getByText(/^Why skip it/).locator("xpath=ancestor::form[1]"); await c.scroll({ to: form, top: 380 }, { s: 0.6 }); await c.look(form, { zoom: 1.4, dy: -90 }); await c.ring(form, { pad: 5, hold: 2.4 }); c.unring(); await c.click(button("Never mind"), { settle: 600, fade: 0.2 });
        c.say(1); await c.point(button("Hold to approve")); c.wait(2.2); await c.page.mouse.down(); const since = Date.now(); for (let last = since; last - since < 1300; ) { await c.sleep(15); await c.shot(Math.min(0.12, (Date.now() - last) / 1000), 0); last = Date.now(); } await c.page.mouse.up(); await c.ready((p) => p.getByText(/^Approved, but/), 900); c.wait(0.4);
      },
    },
    {
      id: "result", step: "Read the result", say: ["Now read what happened. Approved, but it was not carried out. Texting isn't set up yet.", "So Maya hasn't been sent anything. Approved means you allowed it. It doesn't mean it was sent.", "Maya's record says the same thing. Could not be sent, and why."],
      async do(c) {
        await c.scroll(-3000, { s: 0.1 }); const note = (p) => p.getByText(/^Approved, but/).locator("xpath=ancestor::*[contains(., 'Send Maya Torres')][1]"); c.say(0); await c.look(note, { zoom: 1.4, dx: 100, dy: 60 }); await c.ring(note, { pad: [8, 6], hold: 6 }); c.say(1); c.wait(5); c.unring();
        c.say(2); await c.goto(`${maya}/onboarding`); await c.ready((p) => p.getByText("Could not be sent").first(), 1300);
        await c.loc(heading("What Selestial is doing")).evaluate((e) => e.scrollIntoView({ block: "center" })); await c.sleep(300); await c.look(null, { dur: 0.4 }); await c.cut(0.4); await c.ring((p) => p.getByText("Could not be sent", { exact: true }).first().locator("xpath=ancestor::*[contains(., 'onboarding steps still')][1]"), { pad: [8, 6], hold: 2.6 }); c.unring();
      },
    },
    {
      id: "pause", step: "Pause an agent", say: ["And if you want an agent to stop altogether, open it in Agent permissions, and choose Pause.", "Paused, Recruiter starts nothing new. Its settings stay as they are, and Resume brings it back."],
      async do(c) {
        c.say(0); await c.goto("/app/settings/agents?agent=recruiter"); await c.ready(button("Pause Recruiter"), 1800); await c.cut(0.4); const state = (p) => p.getByText("Operating state", { exact: true }).locator("xpath=ancestor::*[contains(., 'Recruiter')][1]"); await c.look(state, { zoom: 1.35, dx: 120, dy: 30 }); await c.click(button("Pause Recruiter"), { then: button("Resume Recruiter"), settle: 900, fade: 0.25 });
        c.say(1); await c.ring(state, { pad: [9, 6], hold: 3 }); c.unring(); await c.click(button("Resume Recruiter"), { then: button("Pause Recruiter"), settle: 900, fade: 0.25 });
      },
    },
    { id: "states", card: "states", say: ["So when you're wondering where some work is, check three places.", "Waiting for you? It's in Approvals.", "Missing a connection? Look for Setup required, or not carried out. The reason is right beside it.", "Already done? It's in Recent activity, on Home."] },
    { id: "task", card: "task", say: ["Your turn.", "Open Agent permissions, choose one agent, and put one action on Ask me first.", "Then find your next decision, on Home or in Approvals.", "Next, we'll test your booking form, the way a customer would."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 6</div><h1><span data-at=".1" data-fx="line">Help me.</span><span data-at=".25" data-fx="line"><em>But ask me first.</em></span></h1><p class="lede" data-at="s1">Decide what your AI team can do without asking.</p></div></div>`,
    levels: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Four levels.</span><span data-at=".15" data-fx="line"><em>One for each action.</em></span></h2><div class="ways four"><div class="tile" data-at="s0"><div class="tk">Off</div><div class="ts">The agent never does it.</div></div><div class="tile" data-at="s1"><div class="tk">Ask me first</div><div class="ts">It prepares the work. You decide.</div></div><div class="tile" data-at="s2"><div class="tk">Act and notify me</div><div class="ts">It goes ahead, and tells you each time.</div></div><div class="tile" data-at="s3"><div class="tk">Act automatically</div><div class="ts">It goes ahead. Look it up in Activity.</div></div></div></div></div>`,
    states: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Where’s that work?</span><span data-at=".15" data-fx="line"><em>Check three places.</em></span></h2><div class="ways"><div class="tile" data-at="s1"><div class="tk">Waiting for you</div><div class="ts">The agent needs your decision.</div><div class="chip">Approvals</div></div><div class="tile" data-at="s2"><div class="tk">Missing a connection</div><div class="ts">Allowed, but it can’t happen yet.</div><div class="chip">Setup required, or not carried out</div></div><div class="tile" data-at="s3"><div class="tk">Already done</div><div class="ts">What people and agents did.</div><div class="chip">Home, Recent activity</div></div></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">Put one action</span><span data-at=".2" data-fx="line"><em>under review.</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>Open Settings, then Agent permissions</li><li data-at="s1+2.4"><b>2</b>Put one action on Ask me first</li><li data-at="s2"><b>3</b>Find your next decision on Home or in Approvals</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Test your booking form like a customer</span></div></div></div>`,
  },
};
