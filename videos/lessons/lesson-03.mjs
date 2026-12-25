/** Lesson 3. What it says, what it does in the app, and its cards. See README.md for how a lesson is written. */
import { fileURLToPath } from "node:url";
const sample = (f) => fileURLToPath(new URL(`samples/${f}`, import.meta.url));
const button = (name) => (p) => p.getByRole("button", { name, exact: typeof name === "string" });
const dlg = (p) => p.getByRole("dialog"), field = (label) => (p) => dlg(p).getByLabel(label);
const file = (name) => (p) => p.locator("main").getByText(name, { exact: true }).locator("xpath=ancestor::*[.//*[@role='combobox']][1]");
const heading = (words) => (p) => p.getByText(words, { exact: true });

export default {
  n: 3,
  id: "setup-clients",
  title: "Bring in clients, properties and upcoming cleans",
  task: "Pick one customer you know, and check they arrived once, at the right address, with the right next visit.",
  start: { path: "/app/clients", label: "Clients" },
  hide: ['css:[class*="--app-dock-offset"]'],
  // Starts where lesson 2 stops: the same company, with its Standard clean published at $130 and no clients.
  async before({ page, goto, ready }) {
    await fetch(`${process.env.AUTH ?? "http://127.0.0.1:8787"}/run?id=${process.env.RUN ?? "lesson1"}`);
    await goto("/app/clients"); await ready((p) => p.getByText("No clients yet"), 1500);
    await page.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 3000 }).catch(() => {}); await ready(null, 1200);
  },
  beats: [
    { id: "open", card: "question", say: ["Can I move my schedule over, without losing customers, or booking them twice?", "Yes, if you check each step on the way in. Let's bring in a small one together."] },
    {
      id: "hand", step: "Add one client by hand", say: ["If you're just starting, or only have a few clients, you don't need a file. In Clients, choose Add, then Add a client by hand.", "Their name. A way to reach them. And the address you clean.", "That's Priya, with one property, and nothing booked yet. Remember this client. They'll turn up again."],
      async do(c) {
        await c.shot(0.4); c.say(0); await c.click((p) => p.getByRole("button", { name: /^Add$/ }), { then: heading("Add a client by hand"), settle: 350 });
        await c.click(heading("Add a client by hand"), { then: dlg, settle: 700, fade: 0.25 }); await c.look(dlg, { zoom: 1.35, dy: -40 });
        c.say(1); await c.type(field("Name"), "Priya Raman", { rate: 0.05 }); await c.type(field("Email"), "priya.raman@example.com", { rate: 0.028 });
        await c.fill([[field("Phone"), "512-555-0121"]]); await c.look(dlg, { zoom: 1.35, dy: 110 });
        await c.type(field(/^Address/), "1408 Elm Hollow Dr", { rate: 0.035 }); await c.fill([[field("City"), "Austin"], [field("State"), "TX"], [field("Postal code"), "78704"]]);
        await c.look(null, { dur: 0.7 }); await c.click((p) => dlg(p).getByRole("button", { name: "Add client" }), { then: (p) => p.getByText("Nothing is booked."), settle: 1300, fade: 0.4, after: 0.3 });
        c.say(2); await c.look((p) => p.getByRole("heading", { name: "Priya Raman" }), { zoom: 1.35, dx: 260, dy: 120 }); await c.ring((p) => p.getByText("Nothing booked").first().locator("xpath=.."), { pad: [10, 6], hold: 2.6 }); c.unring();
      },
    },
    {
      id: "source", step: "Choose where your records are", say: ["For everyone else, open Settings, then Import and Migration.", "Choose the software you use today, and you'll see how to export from it. We keep ours in a spreadsheet, so we'll choose Other software or CSV."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.6 }); await c.goto("/app/migration"); await c.ready((p) => p.getByText("Where is your data now?"), 1500); await c.cut(0.45); await c.ring((p) => p.getByText("Import & Migration").first(), { pad: [8, 4], radius: 9, hold: 1.6 }); c.unring();
        c.say(1); await c.look((p) => p.getByRole("radio", { name: /Jobber/ }), { zoom: 1.35, dx: 180, dy: 150 }); c.wait(1.6);
        const other = (p) => p.getByRole("radio", { name: /Other software or CSV/ }); await c.look(null, { dur: 0.6 }); await c.scroll({ to: other, top: 330 }, { s: 0.9 }); await c.click(other, { settle: 1000, after: 0.7 });
        await c.click(button("Continue"), { then: heading("Add your files"), settle: 900, fade: 0.35 });
      },
    },
    {
      id: "files", step: "Add your files", say: ["We've exported three files. Our customers, our upcoming visits, and our past visits.", "Selestial says what it thinks each one holds, and why. Check all three, and change any it got wrong.", "The last two matter most. Upcoming bookings go on your schedule. Service history never does."],
      async do(c) {
        c.say(0); await c.point(button("Choose files")); await c.loc((p) => p.locator("input[type=file]")).setInputFiles([sample("juniper-customers.csv"), sample("juniper-upcoming-visits.csv"), sample("juniper-past-visits.csv")]);
        await c.ready((p) => p.getByText("juniper-past-visits.csv"), 2500); await c.cut(0.3);
        const one = file("juniper-customers.csv"), two = file("juniper-upcoming-visits.csv"), three = file("juniper-past-visits.csv");
        await c.scroll({ to: one, top: 110 }, { s: 1 }); c.say(1); await c.look(one, { zoom: 1.3, dy: 110 }); await c.ring(one, { hold: 2.4, pad: 4 }); c.unring();
        c.say(2); await c.look(null, { dur: 0.6 }); await c.scroll({ to: two, top: 120 }, { s: 0.8 }); await c.look([two, three], { zoom: 1.28 }); await c.ring(two, { hold: 2, pad: 4, label: "Goes on the schedule", side: "right" }); await c.ring(three, { hold: 2.4, pad: 4, label: "Only to read", side: "right" }); c.unring();
        await c.look(null, { dur: 0.6 }); await c.click(button("Continue"), { then: heading("Organize your information"), settle: 1200, fade: 0.35 });
      },
    },
    {
      id: "columns", step: "Check the columns", say: ["Now check how your columns were read. Beside each field are the first values from your file. If you see names beside Customer name, it's right.", "If your file has a customer ID, keep it. It tells apart two rows with the same name, and recognizes them if you import again.", "Confirm each file. Then say how your dates are written, and confirm your time zone. A visit on the fifth of January shouldn't land on the first of May."],
      async do(c) {
        const cell = (name) => (p) => p.getByRole("combobox", { name: `Column for ${name}` }).locator("xpath=ancestor::tr[1]");
        await c.scroll({ to: cell("ID in the old system"), top: 200 }, { s: 0.9 }); c.say(0); await c.look(cell("Customer name"), { zoom: 1.45, dy: 70 }); await c.ring(cell("Customer name"), { hold: 3.4, pad: 0 });
        c.say(1); await c.ring(cell("ID in the old system"), { hold: 4.6, pad: 0 }); c.unring();
        c.say(2); await c.look(null, { dur: 0.6 }); await c.scroll(-3000, { s: 0.6 }); await c.click(button("Confirm columns"), { settle: 1500, after: 0.4 });
        for (let i = 0; i < 2; i++) { await c.loc(button("Confirm columns")).click(); await c.sleep(1600); }
        const dates = (p) => p.getByText("Dates and times", { exact: true }); await c.scroll({ to: dates, top: 170 }, { s: 1.1 }); await c.look([(p) => p.getByText(/^Month \/ day/), button(/^Confirm America/)], { zoom: 1.4, dy: 30 });
        await c.click((p) => p.getByText(/^Month \/ day/), { at: [0.2, 0.5], settle: 900, after: 0.5 }); await c.click(button(/^Confirm America/), { settle: 1500, after: 0.6 });
        await c.look(null, { dur: 0.6 }); await c.click(button("Continue"), { then: heading("Review & fix"), settle: 2200, fade: 0.35 });
      },
    },
    {
      id: "group", step: "Fix what's flagged", say: ["Here's the step that prevents surprises. Six records are ready. Two need you.", "This dental office is in the file twice, at two addresses. That's one client with two properties, so choose Group them."],
      async do(c) {
        c.say(0); await c.look((p) => p.getByRole("button", { name: /Ready to create/ }), { zoom: 1.35, dx: 300, dy: 90 }); await c.ring((p) => p.getByRole("button", { name: /Possible duplicates/ }), { pad: 3, hold: 1.4 }); await c.ring((p) => p.getByRole("button", { name: /Needs your review/ }), { pad: 3, hold: 1.4 }); c.unring();
        const ask = (p) => p.getByText("Lakeview Family Dental: one commercial account?"); c.say(1); await c.look(ask, { zoom: 1.4, dx: 160, dy: 20 }); c.wait(2);
        await c.click(button("Group them"), { settle: 2600, after: 0.8 });
      },
    },
    {
      id: "twin", say: ["And here's Priya again, marked as a possible duplicate.", "Same email, same phone, same address. This is the client we added by hand. So choose Same customer, keep it as is.", "Nothing is merged until you choose. If two people only share a phone number, keep them separate."],
      async do(c) {
        const row = (p) => p.getByRole("button", { name: /^Priya Raman/ }); c.say(0); await c.look(null, { dur: 0.6 }); await c.scroll({ to: row, top: 260 }, { s: 0.7 }); await c.click(row, { settle: 1000, after: 0.4 });
        const why = (p) => p.getByText(/Same email and same phone/); c.say(1); await c.scroll({ to: why, top: 330 }, { s: 0.9 }); await c.look(why, { zoom: 1.4, dx: 120, dy: 40 }); await c.ring(why, { pad: [9, 5], radius: 9, hold: 3 }); c.unring();
        await c.click(button(/^Same customer: keep/), { settle: 2600, after: 0.6 }); c.say(2); await c.look(null, { dur: 0.8 }); await c.scroll(-3000, { s: 0.8 });
        await c.ring((p) => p.getByRole("button", { name: /Ready to create/ }), { pad: 3, hold: 2.2 }); c.unring();
      },
    },
    { id: "words", card: "words", say: ["Before you import, know three words.", "Past visits come in as history. You can read them, and nothing else happens.", "Upcoming visits come in on hold. They're on your schedule, but Dispatch doesn't offer them to anyone.", "And when you release them, Dispatch starts finding cleaners."] },
    {
      id: "import", step: "Import", say: ["Continue to import, and read this part. Nobody is messaged, and nothing is charged, because a record was imported.", "Now start the import.", "Seven records created. One matched, and that one is Priya."],
      async do(c) {
        c.say(0); await c.click(button("Continue to import"), { then: heading("Nothing goes live yet"), settle: 1500, fade: 0.35 }); await c.look((p) => p.getByText(/^No customer, applicant or cleaner is messaged/), { zoom: 1.35, dx: -20, dy: 60 }); await c.ring((p) => p.getByText(/^No customer, applicant or cleaner is messaged/), { pad: [8, 3], radius: 8, hold: 2.6 }); c.unring();
        c.say(1); await c.look(null, { dur: 0.6 }); await c.scroll({ to: button("Start the import"), top: 520 }, { s: 0.9 }); await c.click(button("Start the import"), { settle: 500, after: 0.4 });
        await c.ready(heading("Import finished"), 1800); await c.scroll({ to: heading("Import finished"), top: 220 }, { s: 0.4 }); await c.cut(0.45);
        c.say(2); await c.look([(p) => p.getByText("Created", { exact: true }).first(), (p) => p.getByText("Failed", { exact: true }).first()], { zoom: 1.4, dy: 20 }); c.wait(2.2); await c.look(null, { dur: 0.6 });
        await c.click((p) => p.getByRole("button", { name: "Verify the results" }).last(), { then: heading("Everything in your files is accounted for"), settle: 1500, fade: 0.35 });
      },
    },
    {
      id: "hold", step: "Leave visits on hold", say: ["First, the count. Four customer rows: three created, one matched. Every row in your files is accounted for.", "Further down is the Activation review. This is where held visits wait.", "Turn on is what releases them. It tells you what's missing, too. No cleaner is active yet. So we'll leave it off, for now."],
      async do(c) {
        const table = (p) => p.getByRole("table").first(); c.say(0); await c.look(table, { zoom: 1.3, dy: 10 }); await c.ring((p) => table(p).getByRole("row", { name: /^Customers/ }), { pad: 0, hold: 3 }); c.unring();
        const act = heading("Activation review"); c.say(1); await c.look(null, { dur: 0.6 }); await c.scroll({ to: act, top: 120 }, { s: 1.3 }); await c.look([(p) => p.getByText(/^2 imported visits/), (p) => p.getByText("Turn on", { exact: true })], { zoom: 1.3, dy: 110 }); await c.ring((p) => p.getByText(/^2 imported visits/), { pad: [9, 4], radius: 8, hold: 2 });
        c.say(2); await c.ring((p) => p.getByText("Turn on", { exact: true }), { pad: [26, 6], radius: 9, hold: 2 }); await c.ring((p) => p.getByText(/^No cleaner is active yet/), { pad: [9, 4], radius: 8, hold: 3 }); c.unring();
      },
    },
    {
      id: "trace", step: "Trace one customer", say: ["Now trace one customer, all the way through. Go back up, and open Priya.", "One Priya. One address. And one next visit: Tuesday, January fifth, at nine.", "Under Services, that visit is booked, with no cleaner yet. And below it, the clean from December, from your old system, to read only."],
      async do(c) {
        const link = (p) => p.getByRole("link", { name: /^Priya Raman/ }); c.say(0); await c.look(null, { dur: 0.6 }); await c.scroll({ to: heading("Open your imported records"), top: 260 }, { s: 1 }); await c.click(link, { then: (p) => p.getByText("Next visit"), settle: 1800, fade: 0.4 });
        c.say(1); await c.look((p) => p.getByText("Next visit").locator("xpath=.."), { zoom: 1.35, dx: 180, dy: 0 }); await c.ring((p) => p.getByText("Next visit").locator("xpath=.."), { pad: [8, 4], hold: 2.6 }); c.unring(); await c.look(null, { dur: 0.7 }); await c.ring((p) => p.getByRole("link", { name: /^1408 Elm Hollow Dr/ }), { pad: 3, hold: 1.4 }); c.unring();
        c.say(2); await c.click((p) => p.getByRole("link", { name: "Services", exact: true }).last(), { then: heading("From your old system"), settle: 1200, fade: 0.3 }); await c.look(heading("Booked visits"), { zoom: 1.3, dx: 330, dy: 110 }); await c.ring((p) => p.getByText("Tue, Jan 5, 9:00 AM").locator("xpath=.."), { pad: [10, 6], hold: 2 }); await c.ring((p) => p.getByText(/^Dec 8, 2026/).locator("xpath=.."), { pad: [10, 6], hold: 2.6 }); c.unring();
      },
    },
    {
      id: "sites", say: ["Check the dental office the same way. One client, and both addresses."],
      async do(c) {
        c.say(0); await c.look(null, { dur: 0.5 }); await c.goto("/app/clients"); await c.ready(heading("Lakeview Family Dental"), 1500); await c.cut(0.4);
        await c.click(heading("Lakeview Family Dental"), { then: (p) => p.getByText("Properties (2)"), settle: 1500, fade: 0.35 }); await c.look((p) => p.getByText("Properties (2)"), { zoom: 1.4, dx: 60, dy: 130 }); await c.ring((p) => p.getByText("600 Congress Ave", { exact: true }).locator("xpath=ancestor::a[1]"), { pad: 3, hold: 1.2 }); await c.ring((p) => p.getByText("1502 South Lamar Blvd", { exact: true }).locator("xpath=ancestor::a[1]"), { pad: 3, hold: 1.6, keep: true });
      },
    },
    { id: "task", card: "task", say: ["Your turn. Pick one customer you know well.", "Check they're there once, at the right address, with the right next visit.", "If one of those is wrong, fix it before you release anything.", "Next, let's get a cleaner ready for that visit."] },
  ],
  cards: {
    question: `<div class="card night"><div class="mark" data-at="-.3"><img src="@brand/selestial-logo-white.svg"></div><div class="mid"><div class="kick" data-at="-.2">Lesson 3</div><h1><span data-at=".1" data-fx="line">Move everyone over.</span><span data-at=".25" data-fx="line"><em>Book nobody twice.</em></span></h1><p class="lede" data-at="s1">Bring in clients, properties and upcoming cleans.</p></div></div>`,
    words: `<div class="card day"><div class="mid"><h2><span data-at="0" data-fx="line">Imported</span><span data-at=".15" data-fx="line"><em>isn’t the same as active.</em></span></h2><div class="ways"><div class="tile" data-at="s1"><div class="tk">History</div><div class="ts">Past visits. Yours to read.</div><div class="chip">Never on the schedule</div></div><div class="tile" data-at="s2"><div class="tk">On hold</div><div class="ts">Upcoming visits, as they arrive.</div><div class="chip">Offered to nobody</div></div><div class="tile" data-at="s3"><div class="tk">Released</div><div class="ts">After you choose Turn on.</div><div class="chip">Dispatch finds cleaners</div></div></div></div></div>`,
    task: `<div class="card night"><div class="mid"><div class="kick" data-at="0">Your turn</div><h1><span data-at=".05" data-fx="line">Check one customer</span><span data-at=".2" data-fx="line"><em>all the way through.</em></span></h1><ol class="todo"><li data-at="s1"><b>1</b>There once</li><li data-at="s1+1.2"><b>2</b>At the right address</li><li data-at="s1+2.4"><b>3</b>With the right next visit</li></ol><div class="next" data-at="s3"><img src="@brand/selestial-logo-white.svg"><span>Next: Get a cleaner ready for their first assignment</span></div></div></div>`,
  },
};
