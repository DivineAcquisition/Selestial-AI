/**
 * Setup guides 3 to 6: short narrated walkthroughs of Selestial's own screens for a new owner, each beside the
 * task it teaches and in the getting-started collections (Home and Help & tutorials). Guides 1 and 2, Set up
 * your company and Build a service, are in catalog.ts with their own media. All six share the
 * catalog's types, publication state, player and analytics with the migration tutorials.
 *
 * Each guide is recorded from the real application in the local demo environment, with the fictional company
 * Juniper Cleaning Co. (tutorials/SETUP-SERIES.md). `interfaceVerifiedOn` is the day its steps were followed and
 * recorded; `transcript` is the reviewed narration; `media` is filled once the files are uploaded and reviewed.
 * A guide is offered only once staff publish it, and watching one never completes the task it teaches: the
 * getting-started lists read that from the company's records (convex/tutorials.ts, setupStatus).
 *
 * Guides 3 and 4 ship published with the lessons made in videos/lessons. Guides 5 and 6 are still drafts.
 *
 * Only `import type` from catalog.ts here: catalog.ts imports this file.
 */
import type { Tutorial } from "./catalog";
import { siteMedia } from "./siteMedia";

/** In Selestial itself: no outside help article, so the in-product screen is the source. */
const IN_PRODUCT = (title: string, url: string) => [{ title: `Selestial: ${title}`, url }];

export const SETUP_TUTORIALS: Tutorial[] = [
  {
    id: "setup-clients",
    platform: "selestial",
    task: "setup_clients",
    order: 3,
    title: "Bring in clients, properties and upcoming cleans",
    short: "bring in your clients",
    purpose: "Move your customers and schedule over, and check that each one arrived once, at the right address.",
    prerequisites: ["A published service, so imported visits can be matched to it.", "A CSV export from your current system or spreadsheet, if you're importing."],
    role: "The Owner or a Manager.",
    plan: null,
    steps: [
      "Only a few clients? In Clients, choose Add, then Add a client by hand. Enter their name, an email or a phone, and the address you clean.",
      "For everyone else, open Settings, then Import & Migration, and choose where your records are today.",
      "Add your CSV files. Excel files must be saved as CSV first. Check what Selestial thinks each file contains.",
      "In Organize your information, check the values beside each field, then Confirm columns. If your file has a customer ID, keep it. Say how your dates are written and confirm your time zone.",
      "In Review & fix, settle what's flagged. Choose Group them for one business at several addresses, and Same customer: keep it as is for someone you already have.",
      "Choose Continue to import, then Start the import. Importing contacts no one and charges nothing.",
      "In Verify & activate, check that the counts add up. Then open one customer and check their address, next visit and past visits.",
      "Leave imported visits on hold until your cleaners are ready. Turn on, in the Activation review, lets Dispatch start finding cleaners.",
    ],
    format: "Clients, properties and visits in Clients and on the schedule.",
    limitations: [
      "The company in the video, Juniper Cleaning Co., is fictional, and so are its customers.",
      "Keep the customer ID column if your file has one. Without it, a second address of the same business may not come over: check that business after the import.",
      "Only the Owner can turn on imported visits.",
      "Column recognition for other platforms' exports has not yet been tested with real exports.",
    ],
    sources: IN_PRODUCT("Move to Selestial", "/app/migration"),
    docsCheckedOn: "2026-12-25",
    interfaceVerifiedOn: "2026-12-25",
    contentVersion: 2,
    defaultState: "published",
    placements: ["clients.directory", "migration.start", "home.getting_started", "help"],
    action: { kind: "open", label: "Open Move to Selestial", href: "/app/migration" },
    transcript: "Can I move my schedule over, without losing customers, or booking them twice? Yes, if you check each step on the way in. Let's bring in a small one together.\n\nIf you're just starting, or only have a few clients, you don't need a file. In Clients, choose Add, then Add a client by hand. Their name. A way to reach them. And the address you clean. That's Priya, with one property, and nothing booked yet. Remember this client. They'll turn up again.\n\nFor everyone else, open Settings, then Import and Migration. Choose the software you use today, and you'll see how to export from it. We keep ours in a spreadsheet, so we'll choose Other software or CSV.\n\nWe've exported three files. Our customers, our upcoming visits, and our past visits. Selestial says what it thinks each one holds, and why. Check all three, and change any it got wrong. The last two matter most. Upcoming bookings go on your schedule. Service history never does.\n\nNow check how your columns were read. Beside each field are the first values from your file. If you see names beside Customer name, it's right. If your file has a customer ID, keep it. It tells apart two rows with the same name, and recognizes them if you import again. Confirm each file. Then say how your dates are written, and confirm your time zone. A visit on the fifth of January shouldn't land on the first of May.\n\nHere's the step that prevents surprises. Six records are ready. Two need you. This dental office is in the file twice, at two addresses. That's one client with two properties, so choose Group them.\n\nAnd here's Priya again, marked as a possible duplicate. Same email, same phone, same address. This is the client we added by hand. So choose Same customer, keep it as is. Nothing is merged until you choose. If two people only share a phone number, keep them separate.\n\nBefore you import, know three words. Past visits come in as history. You can read them, and nothing else happens. Upcoming visits come in on hold. They're on your schedule, but Dispatch doesn't offer them to anyone. And when you release them, Dispatch starts finding cleaners.\n\nContinue to import, and read this part. Nobody is messaged, and nothing is charged, because a record was imported. Now start the import. Seven records created. One matched, and that one is Priya.\n\nFirst, the count. Four customer rows: three created, one matched. Every row in your files is accounted for. Further down is the Activation review. This is where held visits wait. Turn on is what releases them. It tells you what's missing, too. No cleaner is active yet. So we'll leave it off, for now.\n\nNow trace one customer, all the way through. Go back up, and open Priya. One Priya. One address. And one next visit: Tuesday, January fifth, at nine. Under Services, that visit is booked, with no cleaner yet. And below it, the clean from December, from your old system, to read only.\n\nCheck the dental office the same way. One client, and both addresses.\n\nYour turn. Pick one customer you know well. Check they're there once, at the right address, with the right next visit. If one of those is wrong, fix it before you release anything. Next, let's get a cleaner ready for that visit.",
    media: siteMedia("setup-clients", 1, 215.4),
  },
  {
    id: "setup-cleaners",
    platform: "selestial",
    task: "setup_cleaners",
    order: 4,
    title: "Get a cleaner ready for their first assignment",
    short: "get your cleaners ready",
    purpose: "Find what's stopping a cleaner from being offered a visit, and where to fix it.",
    prerequisites: ["Your company is created."],
    role: "The Owner or a Manager. Only the Owner sets pay.",
    plan: null,
    steps: [
      "Open Cleaners and look at Ready for assignments. To add someone who already works for you, choose More, then Add manually. Adding them sends nothing.",
      "Open the person's full profile. Readiness says what is still needed before they can be offered work.",
      "In Onboarding & Documents, under Needed before work, settle each item: Mark as done, Record a signed copy, or Waive with a reason. Accepting says a person checked it.",
      "If they're still in onboarding, choose Make active. Active alone isn't enough: everything needed before work must be done too.",
      "Check their weekly hours in Availability & Jobs, and their ZIP codes under Edit details.",
      "In Revenue, under Team Pay, choose Set pay. Without it, Dispatch leaves them out of offers.",
      "Open a visit that has no cleaner and read Who Dispatch would ask. If someone can't be asked, it says why.",
    ],
    format: "A cleaner who shows as Ready for assignments.",
    limitations: [
      "The company in the video, Juniper Cleaning Co., is fictional, and so is the cleaner.",
      "Waiving the working agreement is the Owner's choice and stays on the record. It is not a signature.",
      "A ready cleaner can still be unavailable for one visit, because of its ZIP code, day or time.",
    ],
    sources: IN_PRODUCT("Cleaners", "/app/cleaners"),
    docsCheckedOn: "2026-12-25",
    interfaceVerifiedOn: "2026-12-25",
    contentVersion: 2,
    defaultState: "published",
    placements: ["cleaners.directory", "home.getting_started", "help"],
    action: { kind: "open", label: "Add your cleaners", href: "/app/cleaners" },
    transcript: "I added a cleaner. So why can't I put them on tomorrow's job? Because being on your team, and being ready for this visit, are two different things. Let's find out what's missing.\n\nOpen Cleaners. Maya Torres is on the team. But look at the top. Ready for assignments: zero. Open Maya. They're active, and still, no work can be offered. The reason is right here. Phone and details.\n\nPeople reach this list in two ways. You add someone who already works for you. Or Recruiter does it for you, when an applicant accepts your offer. An applicant isn't on your team yet. In onboarding, they're working through your checklist. Ready means two things. An Owner or a Manager made them active, and everything needed before work is done.\n\nOpen Onboarding and Documents, and find Needed before work. Most of Maya's list is settled. The working agreement says Waived, with the reason. That isn't a signature. It's a choice only the Owner can make, and it stays on the record. One item isn't started. Verify their number, and confirm their details.\n\nThere's no number on file, so add it first. Choose Edit details, and enter their mobile phone. Then choose Mark as done, and write what you checked. Accepting says a person checked it, so call the number before you do. And that's the change you're looking for. Ready for assignments. Every requirement for work is met.\n\nReady still has limits. Open Availability and Jobs. Maya works Monday, Tuesday and Thursday, eight to five. Dispatch never offers a time outside these hours. And under Overview, the ZIP codes they cover. Only two. Remember that.\n\nNow check a real visit. Open the client, then Open the visit. This is Priya's clean, on Tuesday the fifth of January. Scroll to Who Dispatch would ask. Still nobody. Show who can't be asked, and it tells you why. Maya has no pay set.\n\nPay lives in Revenue, under Team Pay. Only the Owner sets it. From Cleaners, choose Team Pay, then Set pay. We pay Maya a share of each job. Forty-five percent. Then Save pay method.\n\nBack to Priya's visit. Now there's someone to ask. Maya is free then. They work in that ZIP code. And you can see what they'd earn: eighty-seven seventy-five. Nothing has been sent. Maya only hears about it when you choose to offer it.\n\nNow Marcus's clean, on Wednesday. Same cleaner, just as ready. And Dispatch can't ask them. This one is about the address. Maya doesn't work in seven, eight, seven, four, five. Wednesday isn't one of their days, either. If that's out of date, ask Maya, then change it in Edit details. If it's right, this visit needs someone else.\n\nSo when a cleaner can't be assigned, ask three questions. Are they ready? Check their onboarding. Can we work out their pay? Check Team Pay. Do they work there, and then? Check their areas and hours.\n\nYour turn. Open one visit that has no cleaner yet, and read Who Dispatch would ask. Say exactly what's in the way, and where you'd fix it. Next, we'll set up your email and phone.",
    media: siteMedia("setup-cleaners", 1, 195.3),
  },
  {
    id: "setup-communication",
    platform: "selestial",
    task: "setup_communication",
    order: 5,
    title: "Connect your email and phone",
    short: "connect your email and phone",
    purpose: "See whether your company can send messages, and request the business texting number agents use to reach customers and cleaners.",
    prerequisites: ["Your company is created.", "Your business's legal details for texting registration."],
    role: "The Owner.",
    plan: null,
    steps: [
      "Open Settings › Email & texting. \"Can your company send messages?\" says what's missing for texting and email, with a Fix link for each.",
      "In Settings › Connected apps, see Gmail and your texting number.",
      "To connect Gmail, choose what the inbox is for and whether agents may send as it, then continue to Google's own sign-in.",
      "For texting, open Business texting number and work through Your business, What you'll send and Permission to text.",
      "Choose your number, check everything on Review & submit, then submit it for Selestial's review. Carrier registration follows; nothing is filed or bought before then.",
      "Getting you ready shows each milestone and anything you need to do.",
    ],
    format: "A connected inbox, and a business texting request in review.",
    limitations: ["Gmail is the only inbox you can connect today; Outlook and Microsoft 365 are coming.", "Texting starts once Selestial's review and the carriers' registration are complete."],
    sources: IN_PRODUCT("Connected apps", "/app/settings/integrations"),
    docsCheckedOn: "2026-11-24",
    interfaceVerifiedOn: "2026-11-24",
    contentVersion: 1,
    defaultState: "draft",
    placements: ["settings.messaging", "integrations.apps", "texting.setup", "home.getting_started", "help"],
    action: { kind: "open", label: "Open Email & texting", href: "/app/settings/messaging" },
    transcript: "Let's set up how your agents reach customers and cleaners, by email and by text.\n\nIn Settings, Email and texting shows whether your company can send messages right now. Each item says exactly what's missing, and Fix takes you to it.\n\nConnecting Gmail lets agents reply from your own address, in the same thread. Where it shows Setup needed, Selestial switches it on for your account first.\n\nFor texting, choose Connect texting number. Selestial gives your company a local number and handles the carrier registration.\n\nStart with your business, exactly as it appears on your tax records. Carriers check these details, so they need to match.\n\nThen choose what you'll text about. Carriers approve what you register, and your agents only send what's covered. Selestial drafts the consent wording and texting terms for you to check.\n\nNext, choose a new local number in your area code. Choosing a number doesn't hold it or buy it.\n\nFinally, review everything, including what it costs, and submit it for Selestial's review. Nothing is filed with the carriers, and nothing is bought, before that review.\n\nNext, put your agents to work.",
    media: null,
  },
  {
    id: "setup-agents",
    platform: "selestial",
    task: "setup_agents",
    order: 6,
    title: "Put your agents to work",
    short: "put your agents to work",
    purpose: "Choose how much each agent may do on its own, and find their work, its results and the decisions waiting for you.",
    prerequisites: ["Your company is created. Services and cleaners make the first work more useful."],
    role: "The Owner.",
    plan: "Each agent must be part of your plan.",
    steps: [
      "In Settings › Agent permissions, choose for each action: Ask me first, Act and notify me, or Act automatically. Some actions always need your approval.",
      "Your agents start when you choose Build my workspace at the end of setup. Nothing is sent, published or bought by building.",
      "On Home, their first work is grouped by agent. Each task says where it stands and, when it is waiting, what for. Details shows what it read, what it did and what it cost.",
      "Open a result to review the draft the agent prepared.",
      "Decisions wait in Approvals; the bell shows notices about your agents' work.",
    ],
    format: "Your agents' first tasks and their results on Home.",
    limitations: ["A task waiting for a connection or information says what it needs; it isn't done until then."],
    sources: IN_PRODUCT("Agent permissions", "/app/settings/agents"),
    docsCheckedOn: "2026-11-24",
    interfaceVerifiedOn: "2026-11-29",
    contentVersion: 2,
    defaultState: "draft",
    placements: ["agents.controls", "home.getting_started", "help"],
    action: { kind: "open", label: "Open agent activity", href: "/app#agents-working" },
    transcript: "Let's put your agents to work, and see where their results and your decisions show up.\n\nIn Settings, Agent permissions, you decide how much each agent may do on its own. For every action: ask me first, act and notify me, or act automatically. Actions that need something first, like a texting number, say exactly what.\n\nYour agents start when you choose Build my workspace, at the end of setup. They work in the background, within the permissions you set, and their work shows on Home.\n\nEach task shows where it stands, and when it's waiting, exactly what for. Details shows what it read, what it did, and what it cost.\n\nOpen a result to review it. Recruiter drafted a cleaner role and application from your setup answers. It isn't published, and the pay is yours to approve.\n\nWhen an agent needs a decision, it waits in Approvals. The bell keeps you posted on what your agents did.\n\nThat's the essentials. You'll find these guides again under Help and tutorials, in your account menu.",
    media: null,
  },
];
