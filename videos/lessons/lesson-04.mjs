/** Lesson 4. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
const APP = process.env.APP ?? "http://localhost:3100";
const button = (name) => (p) => p.getByRole("button", { name, exact: typeof name === "string" });
const dlg = (p) => p.getByRole("dialog");
const heading = (words) => (p) => p.getByText(words, { exact: true });
const need = (label) => (p) => p.locator("li, div").filter({ hasText: new RegExp("^" + label) }).filter({ has: p.getByRole("button", { name: "Waive" }) }).last();
const link = (name) => (p) => p.getByRole("link", { name, exact: true }).last();
const stat = (label) => (p) => p.locator("main").getByText(label, { exact: true }).first().locator("xpath=ancestor::*[translate(., '0123456789', '') != .][1]"); // the tile: the label and its number

/** Opens a client's next visit, and goes to who could do it. */
async function visit(c, name, fade = 0.4) {
  await c.goto("/app/clients"); await c.ready(heading(name), 1200); await c.loc(heading(name)).click(); await c.ready((p) => p.getByText("Next visit"), 1600); await c.cut(fade);
}
const who = heading("Who Dispatch would ask, best first");
async function toWho(c) {
  await c.click((p) => p.getByRole("button", { name: "Open the visit" }).first(), { then: heading("Current situation"), settle: 1700, fade: 0.3 });
  await c.scroll({ to: who, top: 250 }, { s: 1.4, over: [1150, 500] });
}

export default {
  n: 4,
  id: "setup-cleaners",
  title: "Get a cleaner ready for their first assignment",
  task: "Open one visit that has no cleaner, and say exactly what's in the way and where you'd fix it.",
  start: { path: "/app/cleaners", label: "Cleaners" },
  // The second is a note about how this recording copy is set up, not something an owner sees.
  hide: ['css:[class*="--app-dock-offset"]', "line:TAX_ID_KEY"],
  // Starts where lesson 3 stops. Off camera, Maya Torres is added by hand (no invitation is sent), everything needed
  // before work is settled except their phone, and they are made active: the state the owner's question is about.
  async before({ page, goto, ready, sleep }) {
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto("/app/cleaners"); await ready((p) => p.getByText("Invite your first cleaner"), 1500);
    await page.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 3000 }).catch(() => {});
    await page.getByRole("button", { name: "More", exact: true }).click(); await page.getByText("Add manually").click(); await sleep(900);
    await dlg(page).getByLabel("Full name").fill("Maya Torres"); await dlg(page).getByLabel("Email").fill("maya.torres@example.com"); await dlg(page).getByLabel("Service areas").fill("78701, 78704"); await dlg(page).getByLabel("Confirmed skills").fill("standard clean");
    for (const day of ["Mon", "Tue", "Thu"]) await dlg(page).getByRole("checkbox", { name: day }).click();
    await dlg(page).getByRole("button", { name: "Add cleaner" }).click(); await page.waitForURL(/open=/); const id = new URL(page.url()).searchParams.get("open");
    await page.goto(`${APP}/app/cleaners/${id}/onboarding`); await ready(heading("Needed before work"), 1500);
    const settle = async (label, action, note, confirm) => { await need(label)(page).getByRole("button", { name: action }).click(); await dlg(page).locator("textarea").fill(note); await dlg(page).getByRole("button", { name: confirm }).click(); await dlg(page).waitFor({ state: "hidden" }); await sleep(1200); };
    await settle("Working agreement", "Waive", "Signing on Maya's first day, in person.", "Waive");
    await settle("How your jobs work", "Mark as done", "Went through it together.", "Accept");
    await settle("Dress code and expectations", "Mark as done", "Went through it together.", "Accept");
    await page.getByRole("button", { name: "Make active" }).click(); await ready((p) => p.getByText(/The engagement is active, but/).first(), 1200);
    await goto("/app/cleaners"); await ready(heading("Ready for assignments"), 1800);
  },
  beats: [
    { id: "open", card: "question", say: ["I added a cleaner. So why can't I put them on tomorrow's job?", "Because being on your team, and being ready for this visit, are two different things. Let's find out what's missing."] },
    {
      id: "roster", step: "Find who isn't ready", say: ["Open Cleaners. Maya Torres is on the team. But look at the top. Ready for assignments: zero.", "Open Maya. They're active, and still, no work can be offered. The reason is right here. Phone and details."],
      async do(c) {
        await c.shot(0.3); c.say(0); await c.look(null); await c.ring((p) => p.getByText("Maya Torres").last().locator("xpath=.."), { pad: [10, 8], hold: 1.8 }); await c.ring(stat("Ready for assignments"), { pad: 2, hold: 2.2 }); c.unring();
        c.say(1); await c.click((p) => p.getByText("Maya Torres").last(), { then: heading("Open full profile"), settle: 900, fade: 0.25 }); await c.click(heading("Open full profile"), { then: heading("Readiness"), settle: 1500, fade: 0.35 });
        const ready = (p) => heading("Readiness")(p).locator("xpath=.."); await c.look(ready, { zoom: 1.45, dx: 190, dy: 10 }); await c.ring(ready, { pad: [8, 4], hold: 3 }); c.unring();
      },
    },
    { id: "stages", card: "stages", say: ["People reach this list in two ways. You add someone who already works for you. Or Recruiter does it for you, when an applicant accepts your offer.", "An applicant isn't on your team yet.", "In onboarding, they're working through your checklist.", "Ready means two things. An Owner or a Manager made them active, and everything needed before work is done."] },
    {
      id: "list", step: "Read the checklist", say: ["Open Onboarding and Documents, and find Needed before work.", "Most of Maya's list is settled. The working agreement says Waived, with the reason. That isn't a signature. It's a choice only the Owner can make, and it stays on the record.", "One item isn't started. Verify their number, and confirm their details."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.6 }); await c.click(link("Onboarding & Documents"), { then: heading("Needed before work"), settle: 1200, fade: 0.3 }); await c.scroll({ to: heading("Needed before work"), top: 110 }, { s: 1.1 });
        const waived = (p) => p.getByText(/^Waived: Signing/); c.say(1); await c.look(waived, { zoom: 1.4, dx: 230, dy: 90 }); await c.ring(waived, { pad: [9, 4], radius: 8, hold: 4.6 }); c.unring();
        c.say(2); await c.ring((p) => p.getByText("Phone and details", { exact: true }).last().locator("xpath=.."), { pad: [10, 5], hold: 3 }); c.unring();
      },
    },
    {
      id: "phone", step: "Finish what's missing", say: ["There's no number on file, so add it first. Choose Edit details, and enter their mobile phone.", "Then choose Mark as done, and write what you checked. Accepting says a person checked it, so call the number before you do.", "And that's the change you're looking for. Ready for assignments. Every requirement for work is met."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.6 }); await c.scroll(-3000, { s: 0.8 }); await c.click(button("Edit details"), { then: dlg, settle: 900, fade: 0.25 }); await c.look((p) => dlg(p).getByLabel(/phone/i), { zoom: 1.4, dy: 60 });
        await c.type((p) => dlg(p).getByLabel(/phone/i), "512-555-0147", { rate: 0.06 }); await c.look(null, { dur: 0.6 }); await c.click((p) => dlg(p).getByRole("button", { name: "Save" }), { settle: 1800, fade: 0.3 });
        c.say(1); await c.scroll({ to: heading("Needed before work"), top: 110 }, { s: 0.9 }); await c.click((p) => need("Phone and details")(p).getByRole("button", { name: "Mark as done" }), { then: dlg, settle: 800, fade: 0.25 }); await c.look(dlg, { zoom: 1.5 });
        await c.type((p) => dlg(p).locator("textarea"), "Called the number. Maya answered.", { rate: 0.045 }); c.wait(1.2); await c.click((p) => dlg(p).getByRole("button", { name: "Accept" }), { settle: 2200, fade: 0.3 }); await c.look(null, { dur: 0.6 });
        c.say(2); await c.scroll(-3000, { s: 0.9 }); const ok = heading("Ready for assignments"); await c.look(ok, { zoom: 1.35, dx: 300, dy: 0 }); await c.ring((p) => ok(p).locator("xpath=ancestor::*[.//*[contains(text(),'Every requirement')]][1]"), { pad: [10, 6], hold: 2.8 }); c.unring();
      },
    },
    {
      id: "hours", step: "Check where and when they work", say: ["Ready still has limits. Open Availability and Jobs. Maya works Monday, Tuesday and Thursday, eight to five. Dispatch never offers a time outside these hours.", "And under Overview, the ZIP codes they cover. Only two. Remember that."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.6 }); await c.click(link("Availability & Jobs"), { then: heading("Time away and single dates"), settle: 1300, fade: 0.3 }); const week = (p) => p.getByText("Weekly hours", { exact: true }).last(); await c.look(week, { zoom: 1.4, dx: 230, dy: 130 }); c.wait(4.4);
        c.say(1); await c.look(null, { dur: 0.6 }); await c.click(link("Overview"), { then: heading("Service areas"), settle: 1300, fade: 0.3 }); await c.scroll({ to: heading("Service areas"), top: 420 }, { s: 0.9 }); await c.look(heading("Service areas"), { zoom: 1.45, dy: 20 }); await c.ring((p) => heading("Service areas")(p).locator("xpath=.."), { pad: [10, 6], hold: 2.2 }); c.unring();
      },
    },
    {
      id: "first", step: "Ask the visit", say: ["Now check a real visit. Open the client, then Open the visit. This is Priya's clean, on Tuesday the fifth of January.", "Scroll to Who Dispatch would ask. Still nobody. Show who can't be asked, and it tells you why. Maya has no pay set."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.5 }); await visit(c, "Priya Raman"); await c.ring((p) => p.getByText("Next visit").locator("xpath=.."), { pad: [8, 4], hold: 1.6 }); c.unring(); await toWho(c);
        c.say(1); await c.look(who, { zoom: 1.5, dx: 40, dy: 60 }); await c.click((p) => p.getByRole("button", { name: /^Show the 1 who/ }), { settle: 800, after: 0.4 }); await c.ring((p) => p.getByText(/has no pay set/).last(), { pad: [9, 5], radius: 8, hold: 3.4 }); c.unring();
      },
    },
    {
      id: "pay", step: "Set how they're paid", say: ["Pay lives in Revenue, under Team Pay. Only the Owner sets it. From Cleaners, choose Team Pay, then Set pay.", "We pay Maya a share of each job. Forty-five percent. Then Save pay method."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.5 }); await c.goto("/app/cleaners"); await c.ready(heading("Ready for assignments"), 1300); await c.cut(0.4); await c.click((p) => p.getByRole("link", { name: /^Team Pay/ }), { then: heading("1 cleaner has no pay set"), settle: 1300, fade: 0.35 });
        await c.click(button("Set pay"), { then: heading("Share of each job"), settle: 900, fade: 0.25 });
        const share = (p) => dlg(p).locator('input[placeholder="40"]'); c.say(1); await c.look(share, { zoom: 1.45, dy: 40 }); await c.type(share, "45", { rate: 0.2 }); await c.click(button("Save pay method"), { settle: 1900, after: 0.8 }); await c.look(null, { dur: 0.6 });
      },
    },
    {
      id: "again", say: ["Back to Priya's visit. Now there's someone to ask.", "Maya is free then. They work in that ZIP code. And you can see what they'd earn: eighty-seven seventy-five.", "Nothing has been sent. Maya only hears about it when you choose to offer it."],
      async do(c) {
        c.say(0); await visit(c, "Priya Raman"); await toWho(c); const card = (p) => p.getByRole("button", { name: /^Offer to Maya Torres/ }).locator("xpath=ancestor::*[contains(., 'is free then')][1]");
        c.say(1); await c.look(card, { zoom: 1.5, dy: 0 }); await c.ring(card, { pad: 3, hold: 4.4 }); c.say(2); c.wait(2.4); c.unring();
      },
    },
    {
      id: "second", step: "Ready, but not for this one", say: ["Now Marcus's clean, on Wednesday. Same cleaner, just as ready. And Dispatch can't ask them.", "This one is about the address. Maya doesn't work in seven, eight, seven, four, five. Wednesday isn't one of their days, either.", "If that's out of date, ask Maya, then change it in Edit details. If it's right, this visit needs someone else."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.5 }); await visit(c, "Marcus Bell"); await toWho(c); await c.look(who, { zoom: 1.5, dx: 40, dy: 60 });
        c.say(1); await c.click((p) => p.getByRole("button", { name: /^Show the 1 who/ }), { settle: 800, after: 0.4 }); await c.ring((p) => p.getByText(/does not work in 78745/).last(), { pad: [9, 5], radius: 8, hold: 5 }); c.say(2); c.wait(3); c.unring();
      },
    },
    { id: "fix", card: "fix", say: ["So when a cleaner can't be assigned, ask three questions.", "Are they ready? Check their onboarding.", "Can we work out their pay? Check Team Pay.", "Do they work there, and then? Check their areas and hours."] },
    { id: "task", card: "task", say: ["Your turn.", "Open one visit that has no cleaner yet, and read Who Dispatch would ask.", "Say exactly what's in the way, and where you'd fix it.", "Next, we'll set up your email and phone."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 4</div><h1><span data-at=".1" data-fx="line">On the team.</span><span data-at=".25" data-fx="line"><em>Not ready yet.</em></span></h1><p class="lede" data-at="s1">Get a cleaner ready for their first assignment.</p></div></div>`,
    stages: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Three stages.</span><span data-at=".15" data-fx="line"><em>Only the last gets work.</em></span></h2><div class="two"><span class="chip" data-at="s0+2.2">Added by you, in Cleaners</span><span class="chip" data-at="s0+4.9">Hired through Recruiter</span></div><div class="gate"><div class="tile" data-at="s1"><div class="tk">Applicant</div><div class="ts">In Recruiter. Not on your team.</div></div><div class="arr" data-at="s2">→</div><div class="tile" data-at="s2"><div class="tk">Onboarding</div><div class="ts">In Cleaners, working through your checklist.</div></div><div class="arr" data-at="s3">→</div><div class="tile" data-at="s3"><div class="tk">Ready</div><div class="ts">Made active, with everything needed before work done.</div></div></div></div></div>`,
    fix: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Can’t assign someone?</span><span data-at=".15" data-fx="line"><em>Ask three questions.</em></span></h2><div class="ways"><div class="tile" data-at="s1"><div class="tk">Are they ready?</div><div class="ts">Everything needed before work is done.</div><div class="chip">Onboarding &amp; Documents</div></div><div class="tile" data-at="s2"><div class="tk">Is their pay set?</div><div class="ts">Pay for the visit can be worked out.</div><div class="chip">Revenue, Team Pay</div></div><div class="tile" data-at="s3"><div class="tk">There, and then?</div><div class="ts">The ZIP code, the day and the time.</div><div class="chip">Areas and weekly hours</div></div></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">Find what’s in the way.</span><span data-at=".2" data-fx="line"><em>Then where to fix it.</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>Open a visit with no cleaner</li><li data-at="s1+2"><b>2</b>Read Who Dispatch would ask</li><li data-at="s2"><b>3</b>Name the reason, and the place to fix it</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Set up email and phone for customer conversations</span></div></div></div>`,
  },
};
