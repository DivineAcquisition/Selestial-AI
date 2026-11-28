/**
 * Setup guides 3 to 6: short narrated walkthroughs of Selestial's own screens for a new owner, each beside the
 * task it teaches and in the getting-started collections (Home and Help & tutorials). Guides 1 and 2, Set up
 * your company and Build your services and pricing, are in catalog.ts with their own media. All six share the
 * catalog's types, publication state, player and analytics with the migration tutorials.
 *
 * Each guide is recorded from the real application in the local demo environment, with the fictional company
 * Juniper Cleaning Co. (tutorials/SETUP-SERIES.md). `interfaceVerifiedOn` is the day its steps were followed and
 * recorded; `transcript` is the reviewed narration; `media` is filled once the files are uploaded and reviewed.
 * A guide is offered only once staff publish it, and watching one never completes the task it teaches: the
 * getting-started lists read that from the company's records (convex/tutorials.ts, setupStatus).
 *
 * Only `import type` from catalog.ts here: catalog.ts imports this file.
 */
import type { Tutorial } from "./catalog";

/** In Selestial itself: no outside help article, so the in-product screen is the source. */
const IN_PRODUCT = (title: string, url: string) => [{ title: `Selestial: ${title}`, url }];

export const SETUP_TUTORIALS: Tutorial[] = [
  {
    id: "setup-clients",
    platform: "selestial",
    task: "setup_clients",
    order: 3,
    title: "Bring in your clients and upcoming work",
    short: "bring in your clients",
    purpose: "Your clients, properties and upcoming visits in Selestial, imported and reviewed, or added by hand.",
    prerequisites: ["A published service, so imported visits can be matched to it.", "A CSV export from your current system or spreadsheet, if you're importing."],
    role: "The Owner or a Manager.",
    plan: null,
    steps: [
      "Open Bring your business to Selestial and choose where your records are today.",
      "Add your CSV files. Excel files must be saved as CSV first.",
      "In Organize your information, check each suggested column match, then Confirm columns and confirm your time zone.",
      "Match the services in your file to your published services.",
      "In Review & fix, work through what needs attention: possible duplicates, missing details and rows that can't be read.",
      "Start the import. Rows still flagged are left out, not imported wrongly. Importing contacts no one.",
      "Not importing? In Clients & Properties, choose Add client, enter their details and first property, then Book a visit.",
    ],
    format: "Clients, properties and visits in Clients & Properties and on the schedule.",
    limitations: ["Column recognition for Jobber, Housecall Pro and BookingKoala exports has not yet been tested with real exports.", "Workflows such as reminders stay off until you review them and turn them on."],
    sources: IN_PRODUCT("Bring your business to Selestial", "/app/migration"),
    docsCheckedOn: "2026-11-24",
    interfaceVerifiedOn: "2026-11-24",
    contentVersion: 1,
    defaultState: "draft",
    placements: ["clients.directory", "migration.start", "home.getting_started", "help"],
    action: { kind: "open", label: "Review your import", href: "/app/migration" },
    transcript: "Let's bring in your clients and the work you already have booked.\n\nIf your records live in Jobber, Housecall Pro, BookingKoala or a spreadsheet, start in Bring your business to Selestial, and choose where they are today.\n\nAdd your exported CSV files. Selestial works out what each one holds. Check it, and change it if it guessed wrong.\n\nNext, check each suggested column against the sample values beside it, and confirm. Say how your dates are written and confirm your time zone, so visits land on the right day and hour.\n\nThen match the services in your file to the ones you've published. This office visit has no matching service yet, so we'll leave it unmatched.\n\nReview and fix shows what will happen to every record before anything goes live. Fix what's flagged, or leave it out. Flagged records aren't imported until you decide.\n\nThen start the import. Importing contacts no one. Visits stay on hold until you review what each workflow will do, and turn it on.\n\nNot importing? In Clients and Properties, choose Add client. Enter their details and first property.\n\nThen book a visit. Choose the service and answer what its price needs, then the day, the time and how many cleaners. Dispatch takes it from there, within the permissions you set.\n\nNext, get your cleaners ready to receive that work.",
    media: null,
  },
  {
    id: "setup-cleaners",
    platform: "selestial",
    task: "setup_cleaners",
    order: 4,
    title: "Get your cleaners ready",
    short: "get your cleaners ready",
    purpose: "A cleaner added, their checklist, hours and pay in place, and ready to be offered work.",
    prerequisites: ["Your company is created."],
    role: "The Owner or a Manager. Only the Owner sets pay.",
    plan: null,
    steps: [
      "In Cleaners, choose Add cleaner. Enter their name, how they work with you, contact details, the ZIP codes they cover, confirmed skills and weekly hours. Adding someone sends them nothing.",
      "Open their profile. The readiness card lists what's still needed before Dispatch can offer them work.",
      "In Onboarding & Documents, mark each requirement done, record a signed copy, or waive it.",
      "In Availability & Jobs, check their weekly hours and record any time away.",
      "In Finance › Team pay, set their pay. Without it, Dispatch leaves them out of offers.",
      "When everything needed before work is done, choose Make active.",
    ],
    format: "A cleaner who shows as Ready for assignments.",
    limitations: ["Invite to portal sends the cleaner a text or email; this guide doesn't send one.", "Agreements are recorded as signed copies; e-signing is not built yet."],
    sources: IN_PRODUCT("Cleaners", "/app/cleaners"),
    docsCheckedOn: "2026-11-24",
    interfaceVerifiedOn: "2026-11-24",
    contentVersion: 1,
    defaultState: "draft",
    placements: ["cleaners.directory", "home.getting_started", "help"],
    action: { kind: "open", label: "Add your cleaners", href: "/app/cleaners" },
    transcript: "Let's get your cleaners ready to receive work.\n\nIn Cleaners, choose Add cleaner. Enter their name, how they work with you, how to reach them, the ZIP codes they cover, and the days they can work. Adding someone doesn't message them.\n\nThey start in onboarding. Their profile lists exactly what's still needed before Dispatch can offer them work.\n\nCleaners complete most of these in their own portal, once you invite them. You can also mark an item done, record a signed copy, or waive it.\n\nAvailability shows the weekly hours Dispatch works within, and any time away.\n\nPay is set in Finance, under Team pay. Until a cleaner has a pay arrangement, Dispatch leaves them out of offers.\n\nWhen you're ready, choose Make active. They're offered work once every requirement for work is met.\n\nNext, connect your email and phone, so your agents can reach customers and cleaners.",
    media: null,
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
    purpose: "Choose how much each agent may do on its own, start their first work, and find the results and the decisions waiting for you.",
    prerequisites: ["Your company is created. Services and cleaners make the first work more useful."],
    role: "The Owner.",
    plan: "Each agent must be part of your plan.",
    steps: [
      "In Settings › Agent permissions, choose for each action: Ask me first, Act and notify me, or Act automatically. Some actions always need your approval.",
      "On Home, choose Start my first agent tasks, then Review and start.",
      "Pick what to focus on, review what each agent will do, and choose Start my agents. Nothing is sent, published or bought by starting.",
      "Watch the tasks on Home move from Queued to Working to Ready for review.",
      "Open a result to review the draft the agent prepared.",
      "Decisions wait in Approvals; the bell shows notices about your agents' work.",
    ],
    format: "Your agents' first tasks and their results on Home.",
    limitations: ["A task waiting for a connection or information says what it needs; it isn't done until then."],
    sources: IN_PRODUCT("Agent permissions", "/app/settings/agents"),
    docsCheckedOn: "2026-11-24",
    interfaceVerifiedOn: "2026-11-24",
    contentVersion: 1,
    defaultState: "draft",
    placements: ["agents.controls", "home.getting_started", "help"],
    action: { kind: "open", label: "Open agent activity", href: "/app#agents-working" },
    transcript: "Let's put your agents to work, and see where their results and your decisions show up.\n\nIn Settings, Agent permissions, you decide how much each agent may do on its own. For every action: ask me first, act and notify me, or act automatically. Actions that need something first, like a texting number, say exactly what.\n\nOn Home, choose Review and start, and pick what to focus on first. Here, hiring. Each task says what you'll get, what it's allowed to do, and what it reads.\n\nChoose Start my agents. They work in the background, within the permissions you set. Each task shows where it is, and when it's waiting, exactly what for.\n\nOpen a result to review it. Recruiter drafted a cleaner role and application from your setup answers. It isn't published, and the pay is yours to approve.\n\nWhen an agent needs a decision, it waits in Approvals. The bell keeps you posted on what your agents did.\n\nThat's the essentials. You'll find these guides again under Help and tutorials, in your account menu.",
    media: null,
  },
];
