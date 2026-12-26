/** Lesson 5. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
const button = (name) => (p) => p.getByRole("button", { name, exact: typeof name === "string" });
const heading = (words) => (p) => p.getByText(words, { exact: true });
const dlg = (p) => p.getByRole("dialog");
const holding = (words, inside) => (p) => p.getByText(words, { exact: true }).last().locator(`xpath=ancestor::*[contains(., ${JSON.stringify(inside)})][1]`);
const settings = "/app/settings/messaging";

export default {
  n: 5,
  id: "setup-communication",
  title: "Set up email and phone for customer conversations",
  task: "Say whether your email and your texting can send, and which address customers see. Then find one customer conversation.",
  start: { path: settings, label: "Settings, Email & texting" },
  hide: ['css:[class*="--app-dock-offset"]'],
  // Starts where lesson 4 stops. Two made-up emails have been handed to the app's own mail receiver and to Care's
  // own intake by a local-only function (docs/tutorials/lessons-review.md): no mail service is involved.
  async before({ page, goto, ready, sleep }) {
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto(settings); await ready(heading("Business email"), 1800);
    await page.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 3000 }).catch(() => {});
    await page.getByRole("button", { name: "Got it" }).click({ timeout: 2000 }).catch(() => {}); await sleep(900);
  },
  beats: [
    { id: "open", card: "question", say: ["Where will customer messages show up? And which address, or number, will they come from?", "One page answers most of that. Let's read it, then find a conversation."] },
    {
      id: "email", step: "Check your business email", say: ["Open Settings, then Email and Texting. Business email comes first, and here it says Ready. If yours doesn't, the line underneath says why.", "Under Sending identity is what customers see. Hiring has its own address. Everything else goes out as Juniper Cleaning Co., Team, from this one.", "It belongs to your company. And a conversation stays on the address it started from."],
      async do(c) {
        await c.shot(0.3); c.say(0); await c.look(null); c.wait(2.4); await c.ring(holding("Business email", "Ready"), { pad: [2, 0], hold: 2.4 }); c.unring();
        const team = (p) => p.getByText(/^Everything else \(Sales/).locator("xpath=.."); c.say(1); await c.look(team, { zoom: 1.35, dx: 170, dy: -30 }); await c.ring(team, { pad: 2, hold: 5 }); c.unring(); c.say(2); c.wait(2);
      },
    },
    {
      id: "gmail", step: "Or use your own Gmail", say: ["Want to use the inbox you already have? Choose Connect Gmail instead. That opens Connected Apps, where you pick Gmail, then Connect Gmail.", "Say what the inbox is for. Then find this box. Let agents send as this address.", "Leave it off, and Selestial only reads. Turn it on, and agents can reply as you. The next step is Google's own sign-in, so I'll stop here. If an inbox ever disconnects, this is where you reconnect it."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.6 }); await c.click((p) => p.getByRole("link", { name: "Connect Gmail instead" }), { then: heading("Provider readiness"), settle: 1800, fade: 0.35 });
        await c.scroll({ to: (p) => p.getByRole("button", { name: /^Gmail / }), top: 300 }, { s: 1.4 }); await c.click((p) => p.getByRole("button", { name: /^Gmail / }), { then: dlg, settle: 1000, fade: 0.25 });
        await c.click((p) => dlg(p).getByRole("button", { name: "Connect Gmail" }), { then: button("Connect a Gmail inbox"), settle: 900, fade: 0.25 }); await c.click(button("Connect a Gmail inbox"), { then: heading("What is this inbox for?"), settle: 700, fade: 0.2 });
        c.say(1); await c.ring(heading("What is this inbox for?"), { pad: [8, 4], hold: 1.4 }); c.unring(); const send = (p) => dlg(p).getByText("Let agents send as this address").locator("xpath=ancestor::label[1]"); await c.scroll({ to: send, top: 330 }, { s: 1.3, over: [1150, 500] });
        await c.look(send, { zoom: 1.4 }); await c.ring(send, { pad: [6, 5], hold: 2.4 }); c.say(2); c.wait(4.4); c.unring(); await c.look(null, { dur: 0.7 });
      },
    },
    { id: "three", card: "three", say: ["So keep three things apart.", "Reading. Selestial can see the message.", "Sending. It can write back from your address.", "And asking. Whether an agent checks with you first. You set that for each action, and it's our next lesson."] },
    {
      id: "inbox", step: "Find a conversation", say: ["Now the messages themselves. Open Inbox, then Email. Priya has written in, and it says Needs you. A person answers this one.", "First, who is it? There's a note to check the sender, because Priya wrote in directly, instead of answering one of our emails.", "So compare the address with their client record. Same name, same address."],
      async do(c) {
        c.say(0); await c.goto("/app/inbox"); await c.ready((p) => p.getByRole("tab", { name: "Email" }), 1500); await c.cut(0.4); await c.click((p) => p.getByRole("tab", { name: "Email" }), { then: heading("Reply by email"), settle: 1300, fade: 0.3 }); await c.ring((p) => p.getByRole("button").filter({ hasText: "No subject" }), { pad: 2, hold: 2.6 }); c.unring();
        const note = (p) => p.getByText(/This didn.t come from the person/).last(); c.say(1); await c.look(note, { zoom: 1.35, dy: 40 }); await c.ring((p) => note(p).locator("xpath=ancestor::*[contains(., 'Every two weeks?')][1]"), { pad: [6, 4], hold: 4.4 }); c.unring();
        c.say(2); await c.goto("/app/clients"); await c.ready(heading("Priya Raman"), 1200); await c.loc(heading("Priya Raman")).click(); await c.ready((p) => p.getByText("Next visit"), 1600); await c.look(null, { dur: 0.4 }); await c.cut(0.4);
        await c.look((p) => p.getByText("priya.raman@example.com").first(), { zoom: 1.4, dx: 120, dy: 60 }); await c.ring((p) => p.getByText("priya.raman@example.com").first(), { pad: [9, 5], radius: 8, hold: 2.4 }); c.unring();
      },
    },
    {
      id: "reply", step: "See where a reply comes from", say: ["Back in the conversation, look on the right. Sent from is the address your answer will use.", "And this box is yours. No agent drafted it. You type, and nothing leaves until you choose Send reply.", "I won't send this one."],
      async do(c) {
        c.say(0); await c.goto("/app/inbox?tab=email"); await c.ready(heading("Reply by email"), 1500); await c.look(null, { dur: 0.4 }); await c.cut(0.4); const from = (p) => p.getByText("Sent from", { exact: true }).locator("xpath=following-sibling::*[1]"); await c.look(from, { zoom: 1.4, dx: -120 }); await c.ring(from, { pad: [8, 4], radius: 10, hold: 2.8 }); c.unring();
        const area = (p) => p.getByLabel("Reply by email"); c.say(1); await c.look(area, { zoom: 1.35, dy: -40 }); await c.type(area, "Hi Priya, yes, we can. I'll confirm the price and write back today.", { rate: 0.04 }); await c.ring((p) => p.getByRole("button", { name: /^Send reply/ }), { pad: 4, hold: 1.8 }); c.say(2); c.wait(1.6); c.unring();
      },
    },
    {
      id: "care", step: "Find a reply an agent wrote", say: ["When Care handles a message, look in Care, under Requests. Marcus asked a question, and Care wrote this reply.", "But read the red line. Email needs the address messages are sent from. So it never reached Marcus. A written reply isn't a sent one."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.4 }); await c.goto("/app/agents/customer-care/requests"); await c.ready(button(/^Marcus Bell/), 1500); await c.cut(0.4); await c.click(button(/^Marcus Bell/), { then: heading("What it has done"), settle: 1500, fade: 0.3 });
        const wrote = (p) => p.getByText(/^Hi Marcus, this is/).first(); await c.scroll({ to: wrote, top: 420 }, { s: 0.9, over: [1100, 600] }); await c.look(wrote, { zoom: 1.45, dy: 30 }); await c.ring(wrote, { pad: 4, hold: 1.8 });
        c.say(1); await c.ring((p) => p.locator("main span").filter({ hasText: /^\s*· Email needs the address messages are sent from\.$/ }).first(), { pad: [2, 5], radius: 8, hold: 5 }); c.unring();
      },
    },
    {
      id: "fix", step: "Fix what's in the way", say: ["Email and Texting says the same thing, further down. Can your company send messages? Email, blocked. Choose Fix.", "Under Emails are sent from, enter your business email address. Then Save messaging.", "And now, Ready for email. Customers still see the address under Sending identity. Marcus still hasn't been sent anything. That's your choice, back in the request."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.4 }); await c.goto(settings); await c.ready(heading("Can your company send messages?"), 1800); await c.cut(0.4); await c.scroll({ to: heading("Can your company send messages?"), top: 90 }, { s: 1.5 });
        const blocked = holding("Email is not set up", "Fix"); await c.ring(blocked, { pad: 3, hold: 2 }); c.unring(); await c.click((p) => blocked(p).getByRole("link", { name: /Fix/ }), { settle: 1200, fade: 0.4 });
        const field = (p) => p.getByLabel("Emails are sent from"); await c.scroll({ to: field, top: 330 }, { s: 0.7 }); c.say(1); await c.look(field, { zoom: 1.35, dx: 60 }); await c.type(field, "hello@junipercleaning.example.com", { rate: 0.045 }); await c.look(null, { dur: 0.6 }); await c.scroll({ to: button("Save messaging"), top: 560 }, { s: 0.8 }); await c.click(button("Save messaging"), { settle: 2200, fade: 0.3 });
        c.say(2); await c.scroll({ to: heading("Can your company send messages?"), top: 90 }, { s: 1.1 }); await c.ring(holding("Ready for email", "Ready"), { pad: 3, hold: 3.4 }); c.unring();
      },
    },
    {
      id: "texting", step: "Check your texting number", say: ["Texting is separate. Business texting says Not configured. There's no number yet, so no agent can text.", "Set up business texting takes you through it. Your business, what you'll send, permission to text, your number, then review and submit.", "Then the phone carriers decide. Until they approve you, texting stays blocked. The last step, Getting you ready, shows where it stands."],
      async do(c) {
        c.say(0); await c.scroll({ to: heading("Business texting"), top: 110 }, { s: 1.1 }); await c.ring(holding("Business texting", "Not configured"), { pad: [2, 0], hold: 2.8 }); c.unring();
        c.say(1); await c.click((p) => p.getByRole("link", { name: /Set up business texting/ }).first(), { then: heading("What kind of business is this?"), settle: 1500, fade: 0.35 }); const steps = (p) => p.getByRole("button", { name: /Permission to text/ }).locator("xpath=ancestor::*[contains(., 'Getting you ready')][1]"); await c.ring(steps, { pad: [6, 6], hold: 5.4 });
        c.say(2); c.wait(2.8); await c.ring((p) => p.getByRole("button", { name: /Getting you ready/ }), { pad: 4, hold: 2.6 }); c.unring();
      },
    },
    { id: "words", card: "words", say: ["Three words tell you where you stand.", "Ready. You can use it.", "Not connected, or not configured. Nobody has set it up yet.", "Blocked. Something's missing, and Fix takes you to it.", "While you wait on texting, email still works. And you can call a client, then log the call."] },
    { id: "task", card: "task", say: ["Your turn.", "Open Email and Texting. Say whether each one can send, and which address customers will see.", "Then open Inbox, and find one customer conversation.", "Next, you'll decide what your agents can do without asking."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 5</div><h1><span data-at=".1" data-fx="line">Where do customer</span><span data-at=".25" data-fx="line"><em>messages show up?</em></span></h1><p class="lede" data-at="s1">Set up email and phone for customer conversations.</p></div></div>`,
    three: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Reading isn’t replying.</span><span data-at=".15" data-fx="line"><em>Keep three things apart.</em></span></h2><div class="ways"><div class="tile" data-at="s1"><div class="tk">Reading</div><div class="ts">Selestial can see the message.</div><div class="chip">Connecting an inbox</div></div><div class="tile" data-at="s2"><div class="tk">Sending</div><div class="ts">It can write back from your address.</div><div class="chip">Let agents send as this address</div></div><div class="tile" data-at="s3"><div class="tk">Asking</div><div class="ts">Whether an agent checks with you first.</div><div class="chip">Agent permissions</div></div></div></div></div>`,
    words: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Three words</span><span data-at=".15" data-fx="line"><em>tell you where you stand.</em></span></h2><div class="ways"><div class="tile" data-at="s1"><div class="tk">Ready</div><div class="ts">You can use it.</div></div><div class="tile" data-at="s2"><div class="tk">Not connected</div><div class="ts">Or Not configured. Nobody has set it up yet.</div></div><div class="tile" data-at="s3"><div class="tk">Blocked</div><div class="ts">Something’s missing. Choose Fix.</div></div></div><div class="two"><span class="chip" data-at="s4">Waiting on texting? Email still works.</span><span class="chip" data-at="s4+2.4">Call a client, then Log a call</span></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">Can you send?</span><span data-at=".2" data-fx="line"><em>And from where?</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>Open Settings, then Email &amp; texting</li><li data-at="s1+1.6"><b>2</b>Name each status, and the address customers see</li><li data-at="s2"><b>3</b>Find one customer conversation in Inbox</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Decide what your AI team can do without asking</span></div></div></div>`,
  },
};
