/**
 * The help library (docs/support/00-architecture.md, Phase 2): thirteen written guides to Selestial's own
 * screens, answering the questions owners and their teams bring to Help & Support. Each has an audience, the
 * Help & Support area it answers, related links and the day its steps were last reviewed.
 *
 * Written from this release's screens: every button and label quoted here is the text the screen renders. No
 * guide has a video or screenshot, and none is invented: a guide gains media only when a real recording exists
 * (the setup guides in setup.ts show how). `interfaceVerifiedOn` stays null because nobody has followed these
 * steps in a live account for this release; `library.reviewedOn` is the day the steps were checked against the
 * screens' own words.
 *
 * Staff change a guide's words in the staff console without a release (tutorialContent, convex/tutorials.ts);
 * the words here are the release's. Bump `contentVersion` when the steps change, so a release's rewrite takes
 * over from older staff edits instead of mixing with them.
 *
 * Only `import type` from catalog.ts here: catalog.ts imports this file.
 */
import { agentsOn, plansWith, PLAN_PRICES } from "../docs/plans";
import type { Tutorial } from "./catalog";

const REVIEWED = "2026-12-03";
/** The developer access guides were checked against their screens on this day. */
const REVIEWED_DEVELOPERS = "2026-12-06";

/** In Selestial itself: no outside help article, so the in-product screen is the source. */
const IN_PRODUCT = (title: string, url: string) => [{ title: `Selestial: ${title}`, url }];

/** What every library guide shares: Selestial's own screens, written only, offered in Help & Support. */
const GUIDE = {
  platform: "selestial",
  task: "help_guide",
  docsCheckedOn: REVIEWED,
  interfaceVerifiedOn: null,
  contentVersion: 1,
  defaultState: "published",
  placements: ["help"],
  transcript: null,
  media: null,
} as const satisfies Partial<Tutorial>;

export const LIBRARY_GUIDES: Tutorial[] = [
  {
    ...GUIDE,
    id: "help-activate-first-agent",
    title: "Activate your first agent",
    purpose: "Your agents working on one goal you chose, with what they'll do, read and cost shown before anything starts.",
    prerequisites: [`An active plan. Which agents you have depends on it: Launch includes ${agentsOn("essentials")}; Operate includes ${agentsOn("operate")}.`],
    role: "The Owner.",
    plan: "Agents that aren't on your plan show “Not on your current plan.” with a link to choose one.",
    steps: [
      "On Home, find the card Start my first agent tasks and choose Review and start.",
      "Pick one focus: Get more bookings, Hire cleaners, Stop chasing cleaners or Keep more customers.",
      "Read the review. It lists what starts now and what is prepared but waiting on something, and for each task what you'll get, the permission it uses, what it reads and what it costs. What this may use and What stays yours are at the bottom.",
      "Choose Start my agents, or Not now to leave everything as it is.",
      "While they work, the card says Your agents are working. Use Open approvals to answer anything waiting on you, Pause or change to adjust permissions, or Stop remaining work to end the round.",
      "If a task is waiting on something, use the link on it: Add inquiries, Connect your hiring inbox, Add a visit or Import customers. Then start another round from the same card.",
    ],
    format: "Agent work running in the background, with approvals waiting where your permissions ask for them.",
    limitations: [
      "A paused agent does nothing until you resume it: the task says so and offers Resume.",
      "Work never goes past the credits you approved for it. If it would, it stops and says nothing more was spent.",
      "A task that fails three times stops and offers Try again.",
    ],
    sources: IN_PRODUCT("Home", "/app"),
    action: { kind: "open", label: "Go to Home", href: "/app" },
    errors: [
      { problem: "“There's nothing for your agents to start with this focus yet.”", fix: "Use the link on the waiting task to add what it needs, such as inquiries, a hiring inbox, a visit or customers." },
      { problem: "“This would go over what you approved for this work.”", fix: "Choose Review credits, then start again. Nothing more was spent." },
    ],
    library: {
      area: "other",
      audience: ["owner"],
      related: [
        { label: "Understand agent controls", href: "tutorial:help-agent-controls" },
        { label: "Agent permissions", href: "/app/settings/agents" },
        { label: "Approvals", href: "/app/approvals" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-share-application-link",
    title: "Share your recruiting application link",
    purpose: "A published application with a link you can post wherever you hire, on your careers page or as a button on your website.",
    prerequisites: ["A public page address, chosen in Booking rules.", `A plan that includes Recruiter: ${plansWith("recruiter")}.`],
    role: "The Owner publishes. Anyone on the team can copy a link once it's live.",
    plan: `The Recruiter agent is on ${plansWith("recruiter")}. Without it, the page says “Recruiter isn't part of your plan”.`,
    steps: [
      "Set your public page address first: in Sales, open Booking forms, then Booking rules, and fill in Booking address. Use 3 to 40 lower-case letters, numbers and single dashes, like bright-homes.",
      "Open Recruiter, then Set up with Recruiter. Work through Hiring role, Application, Messages and Recruiter controls.",
      "On Setup brief, choose Publish application, then Publish now. The page confirms the version is published and the role is open.",
      "Choose Copy link to copy the application link, or Preview to see it as applicants will.",
      "For more ways to share, open Application forms. Under Roles and how applicants reach them, copy your Careers page link, or a role's own link.",
      "Inside a form, Button for your website and Embedded card give you code to paste into your own site.",
    ],
    format: "A link to your application. Applicants enter their name and email, then Start my application.",
    limitations: [
      "The link works only once the application is published.",
      "On the Recruiter plan, Booking rules can't be saved, so choose your address with our team's help if it isn't set: report a problem under Recruiter.",
    ],
    sources: IN_PRODUCT("Set up with Recruiter", "/app/agents/recruiter/setup"),
    action: { kind: "open", label: "Open Set up with Recruiter", href: "/app/agents/recruiter/setup" },
    errors: [
      { problem: "“Your public page address isn't set yet.” or “No public address yet”", fix: "Choose a Booking address in Booking rules, then come back and copy the link." },
      { problem: "“Another company already uses that booking address.”", fix: "Choose a different address." },
      { problem: "Applicants see “Applications for this role are closed”.", fix: "In Application forms, check the role's switch: Anyone can apply, When the role opens or Emailed link only." },
    ],
    library: {
      area: "recruiter",
      audience: ["owner"],
      related: [
        { label: "Set hiring requirements", href: "tutorial:help-hiring-requirements" },
        { label: "Application forms", href: "/app/agents/recruiter/forms" },
        { label: "Booking rules", href: "/app/agents/sales/booking-forms?panel=rules" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-hiring-requirements",
    title: "Set hiring requirements",
    purpose: "Roles that say what the work needs, which answers end an application, and what a new hire completes before their first job.",
    prerequisites: [`A plan that includes Recruiter: ${plansWith("recruiter")}.`],
    role: "The Owner.",
    plan: `The Recruiter agent is on ${plansWith("recruiter")}.`,
    steps: [
      "Open Recruiter, then Playbook. Under Open roles, choose New role.",
      "Fill in Role title, Where, What the work is, Availability needed, Worker type (Contractor or Employee) and Openings, then Create role.",
      "Approve pay for the role with an hourly rate or a share of each job. No offer can be made for a role until its pay is approved.",
      "In Set up with Recruiter, on Hiring role, add or edit Requirements: years of cleaning experience and the days you need. These are preferences Recruiter weighs, not rules that turn people away.",
      "To make an answer a firm rule, open the application form, select the question and turn on An answer that ends the application. Choose when it applies, what happens (Tell the applicant now, or Say nothing; flag it in screening) and what the applicant is told.",
      "For what new hires complete before their first job, such as a signed contractor agreement, use New-hire requirements in Recruiter's Playbook, then Save recruiting rules.",
    ],
    format: "Open roles with requirements, screening rules on the application, and a new-hire checklist.",
    limitations: [
      "No requirement may concern a protected characteristic.",
      "Years of experience must be between 0 and 50.",
    ],
    sources: IN_PRODUCT("Recruiter's Playbook", "/app/agents/recruiter/hiring-setup"),
    action: { kind: "open", label: "Open Recruiter's Playbook", href: "/app/agents/recruiter/hiring-setup" },
    errors: [
      { problem: "“No pay approved yet.”", fix: "Approve pay for the role. Until then no offer can be made." },
      { problem: "“This changed while you were editing.”", fix: "Choose Keep mine to save your version, or Use the current one to start from what's saved." },
    ],
    library: {
      area: "recruiter",
      audience: ["owner"],
      related: [
        { label: "Share your recruiting application link", href: "tutorial:help-share-application-link" },
        { label: "Recruiter's Playbook", href: "/app/agents/recruiter/hiring-setup" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-connect-email",
    title: "Connect email",
    purpose: "A Gmail inbox connected for the work you choose, so agents can read it and, if you allow, send from it.",
    prerequisites: ["A Gmail or Google Workspace inbox you can sign in to."],
    role: "The Owner.",
    plan: null,
    steps: [
      "Open Settings, then Connected apps. On the Gmail card, choose Connect Gmail.",
      "Choose Connect a Gmail inbox (or Connect another inbox).",
      "Under What is this inbox for?, tick each use: Sales, Hiring, Care & Retention, Operations.",
      "Optionally, read only one Gmail label. The label must already exist in Gmail.",
      "Choose how far back the first read goes: from now on, or the last 7, 30 or 90 days.",
      "Tick Let agents send as this address only if agents should send from it. Read the permission note, then choose Continue to Google.",
      "At Google, sign in and allow what's asked. Back in Selestial, check the address and choose Connect, or Don't connect.",
    ],
    format: "A connected inbox, shown as Connected in Connected apps and in Account health.",
    limitations: [
      "Microsoft Outlook and 365 are coming soon; they can't be connected yet.",
      "For a hiring inbox, you can also use a Gmail label, or have Recruiter find hiring emails in your business inbox, from Recruiter's Playbook.",
    ],
    sources: IN_PRODUCT("Connected apps", "/app/settings/integrations"),
    action: { kind: "open", label: "Open Connected apps", href: "/app/settings/integrations?tool=gmail" },
    errors: [
      { problem: "“The inbox wasn't connected. Google didn't finish, or the permission to read mail wasn't given.”", fix: "Start again and allow reading mail when Google asks. Nothing was stored." },
      { problem: "“That took too long, so nothing was connected.”", fix: "Start again." },
    ],
    library: {
      area: "email_connection",
      audience: ["owner"],
      related: [
        { label: "Resolve common connection problems", href: "tutorial:help-connection-problems" },
        { label: "Connected apps", href: "/app/settings/integrations" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-agent-controls",
    title: "Understand agent controls",
    purpose: "Know what each agent may do on its own, what waits for your approval, the money limits, and how to pause everything at once.",
    prerequisites: [],
    role: "The Owner changes controls. Managers and Office can view them; whoever the Owner chooses answers approvals.",
    plan: "Agents outside your plan show “Not on your plan”.",
    steps: [
      "Open Settings, then Agent permissions. Each action has one of four levels: Off, Ask me first, Act and notify me, or Act automatically.",
      "Under Right now, Pause all agents stops every agent at once. Resume all agents starts them again.",
      "Under Agents, actions and boundaries, each agent has Configure and Pause. Starting point offers Review first or Routine work delegated: Preview it, then apply it.",
      "Raising a level asks you to confirm it. Money limits are the most for one action and the most in one day, in dollars; review the change before it's saved.",
      "Under Who decides, reports and history, choose who answers approvals (any Owner or Manager, or Owners only), an optional backup, and use Test these rules to see what would happen.",
      "Answer what's waiting in Approvals: Hold to approve, Skip, or see alternatives. Review all lets you go through several at once.",
    ],
    format: "Your rules for each agent, and the approvals they create.",
    limitations: [
      "Some actions have a ceiling: Selestial says which level is the most they can have.",
      "An approval nobody answers expires at its deadline. It is never treated as approved.",
    ],
    sources: IN_PRODUCT("Agent permissions", "/app/settings/agents"),
    action: { kind: "open", label: "Open Agent permissions", href: "/app/settings/agents" },
    errors: [
      { problem: "“Not allowed for this action.”", fix: "Choose the level shown as the most that action can have." },
      { problem: "“The daily limit can't be less than the limit for one action.”", fix: "Raise the daily limit or lower the one-action limit. Enter both as dollar amounts, like 50 or 50.00." },
    ],
    library: {
      area: "other",
      audience: ["owner", "manager"],
      related: [
        { label: "Activate your first agent", href: "tutorial:help-activate-first-agent" },
        { label: "Approvals", href: "/app/approvals" },
        { label: "Agent permissions", href: "/app/settings/agents" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-import-records",
    title: "Import records",
    purpose: "Your clients, properties and visits from another system or spreadsheet in Selestial, checked before anything is created.",
    prerequisites: ["Excel or CSV files exported from your current system or spreadsheet.", "Published services, so imported visits can be matched to them."],
    role: "The Owner or a Manager imports. Only the Owner turns workflows on or undoes an import.",
    plan: "Operate. On the Recruiter plan, records can be viewed and exported but not imported.",
    steps: [
      "Open Settings › Import & Migration. Under Where is your data now?, choose the software you use, or Other software or a spreadsheet.",
      "Drop your Excel or CSV files on the page, or download a template to fill in.",
      "In Organize your information, check each Selestial field against the column in your file and its first values. Choose Not in my file where it isn't. Say how your files write dates, confirm your time zone and match your services.",
      "In Review & fix, certain duplicates are already matched for you. Work through the ones that still ask, records that need your review and records that need correction. You can keep a duplicate as is, create it as a separate record, import anyway, skip, or undo your choice.",
      "Choose Start the import. Rows still flagged are left out, not imported wrongly. Importing contacts no one.",
      "In Activation review, read what each workflow would do, tick the confirmation and turn them on. Undo imported records is here too.",
    ],
    format: "Clients, properties and visits in Clients & Properties and on the schedule.",
    limitations: [
      "Up to 12 files and 5,000 rows in one round. A list of more than 2,000 rows is split into several files for you; its columns are confirmed once.",
      "Workflows such as reminders stay off until the Owner reviews them and turns them on.",
    ],
    sources: IN_PRODUCT("Move to Selestial", "/app/migration"),
    action: { kind: "open", label: "Open your import", href: "/app/migration" },
    errors: [
      { problem: "“That kind of spreadsheet can't be read.”", fix: "Older Excel (.xls) and Numbers files aren't read. Save it as Excel (.xlsx) or CSV, then add it." },
      { problem: "You have more than 5,000 rows.", fix: "Import your clients first. When that round is in, choose Start another round on the Verify step and add the rest." },
      { problem: "“You have no live services yet.”", fix: "Publish your services in Services & Pricing, then match them." },
    ],
    library: {
      area: "imports",
      audience: ["owner", "manager"],
      related: [
        { label: "Configure services and pricing", href: "tutorial:help-services-pricing" },
        { label: "Bring in clients and upcoming cleans (video)", href: "tutorial:setup-clients" },
        { label: "Your import", href: "/app/migration" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-services-pricing",
    title: "Configure services and pricing",
    purpose: "Services clients can book, with their scope, price, adjustments and how often they recur, published when the Owner approves.",
    prerequisites: [],
    role: "Managers draft and submit changes. Only the Owner publishes.",
    plan: "Operate. On the Recruiter plan, services can be viewed but not changed.",
    steps: [
      "Open Services and choose Add a service. The first time, choose Write them for me, Bring in my prices or Work them out from my costs.",
      "Say what you want to sell in your own words, or choose Bring in my prices, Start from a ready one or Start empty.",
      "A new one opens on what it still needs. After that, open its pages: Price, Included, Extras, Team and Booking. A live one asks you to press Change it first.",
      "On the Price page, open When the price changes to switch on what applies: regular visits, a first clean, how dirty it is, far away, short notice, after hours, busy days, sales, the least you'd take and rounding.",
      "Under Regular visits, switch on how often they can come back: every 7, 14 or 28 days, twice a month or once a month.",
      "Choose Check it. The Owner says why, picks a start date if there is one, and holds Hold to publish. A Manager sends it to the Owner instead.",
    ],
    format: "A published service with its price, ready for booking forms, quotes and imports.",
    limitations: ["Changes that aren't live can be thrown away from the menu with three dots. Every live version stays in History, and you can go back to any of them."],
    sources: IN_PRODUCT("Services & Pricing", "/app/services"),
    action: { kind: "open", label: "Open Services & Pricing", href: "/app/services" },
    errors: [
      { problem: "“Only the Owner can publish it.”", fix: "Send it to the Owner. They see exactly what you sent, and can publish it or send it back." },
    ],
    library: {
      area: "services_pricing",
      audience: ["owner", "manager"],
      related: [
        { label: "Build your services (video)", href: "tutorial:setup-services" },
        { label: "Services & Pricing", href: "/app/services" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-phone-messaging",
    title: "Set up phone messaging",
    purpose: "A registered business number your agents can text clients and cleaners from, after the carriers approve it.",
    prerequisites: ["Your legal business name and EIN exactly as on your IRS letter (CP 575 or 147C), or your own details if you're a sole proprietor without an EIN."],
    role: "The Owner.",
    plan: null,
    steps: [
      "Open Set up business texting. In Your business, enter the name customers know you by, your legal business name and EIN. A sole proprietor without an EIN chooses Sole proprietor, no EIN.",
      "In What you'll send, describe the messages you'll send.",
      "In Permission to text, choose Publish them for me, then Publish my pages, so carriers can see how people agree to texts.",
      "In Your number, choose Get a new local number, Bring a number you already have, or Use a toll-free number. For a new one, enter an area code and Search. US local numbers only.",
      "In Review & submit, read What it costs, tick the confirmation and choose Submit for Selestial review.",
      "Getting you ready shows each stage: submitted to Selestial, business verification, messaging review, number purchase, number connection, ready to text.",
    ],
    format: "A business number that can text, shown as ready in Account health.",
    limitations: [
      "Approval isn't guaranteed, and carriers don't give firm timelines. It usually takes a few business days, sometimes longer.",
      "Costs: registration setup $19.00 (not refunded if rejected), each corrected registration $15.00, registration upkeep $10.00 a month and the number $3.00 a month.",
      "Selestial checks with the carriers on its own while a registration is in review; Check again in Account health can't speed that up.",
    ],
    sources: IN_PRODUCT("Set up business texting", "/app/texting"),
    action: { kind: "open", label: "Open business texting", href: "/app/texting" },
    errors: [
      { problem: "A correction is needed", fix: "Choose Make the change, correct what's asked and send it again." },
      { problem: "Your chosen number was taken", fix: "Choose a number again." },
    ],
    library: {
      area: "phone_texting",
      audience: ["owner"],
      related: [
        { label: "Resolve common connection problems", href: "tutorial:help-connection-problems" },
        { label: "Understand credits and communication charges", href: "tutorial:help-credits-charges" },
        { label: "Set up business texting", href: "/app/texting" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-credits-charges",
    title: "Understand credits and communication charges",
    purpose: "Know what uses AI credits, what texts and emails cost, and how to set limits so nothing is spent unexpectedly.",
    prerequisites: ["An active plan."],
    role: "The Owner.",
    plan: "Each plan includes AI credits that reset every month and don't roll over.",
    steps: [
      "Open Plan & usage. AI credits pay for AI work: writing, reading and creating. Sending a message that's already written never uses credits.",
      "In AI credits, see credits this cycle, used, reserved and when they reset. What costs credits? lists the price of each kind of work, and what never costs credits.",
      "Under Spending controls, set a maximum per piece of work, an approval threshold, a monthly budget for automatic work, a low-balance alert, usage alerts and, optionally, a monthly budget per agent. Alerts only tell the Owner; hard limits pause new AI work.",
      "Texts and business email are paid from the messaging balance, never with AI credits. Rates are shown in Messaging.",
      "In Messaging, choose Add funds ($25, $50, $100, or another amount from $10 to $1,000) and review before paying. Automatic top-up keeps the balance from running out.",
    ],
    format: "Your credit and messaging balances, rates and limits, in Plan & usage.",
    limitations: [
      "Messaging rates: a text sent costs $0.025 per segment and a text received $0.015; a picture message sent $0.05 and received $0.04; email $0.002 per recipient; a number $3 a month.",
      "Voice calls aren't available yet.",
      "Buying extra AI credits may not be on sale yet; the AI credits tab says so when it isn't.",
    ],
    sources: IN_PRODUCT("Plan & usage", "/app/settings/billing?tab=usage"),
    action: { kind: "open", label: "Open AI credits", href: "/app/settings/billing?tab=usage" },
    errors: [
      { problem: "“Your messaging balance is empty.”", fix: "Add funds. Texts wait, with their words kept, until you do." },
      { problem: "“Adding messaging funds needs an active plan.”", fix: "Choose a plan first." },
    ],
    library: {
      area: "billing_plan",
      audience: ["owner"],
      related: [
        { label: "Manage your subscription", href: "tutorial:help-manage-subscription" },
        { label: "Messaging balance", href: "/app/settings/billing?tab=messaging" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-manage-subscription",
    title: "Manage your subscription",
    purpose: "Choose, change, pay for or cancel your Selestial plan, and find your invoices.",
    prerequisites: [],
    role: "The Owner.",
    plan: null,
    steps: [
      "Open Plan & usage. The top shows your status: No active plan yet, Active plan, Payment overdue or Ending.",
      "To choose or upgrade, choose Choose or Upgrade to on the plan you want, then Confirm and pay. On Recruiter, you can upgrade to Operate now or move to Operate at renewal.",
      "In the Billing tab, Open billing portal and Update payment method manage how you pay. Invoices lists each one with View.",
      "To cancel, choose Cancel subscription and follow the screens to Confirm cancellation. Your plan keeps working until the end of the period you paid for.",
      "Changed your mind? Reactivate subscription undoes a cancellation before it ends.",
    ],
    format: "Your plan, payment method and invoices.",
    limitations: [
      `${PLAN_PRICES} Expand isn't open to new companies.`,
      "If your account is locked or cancelled, you can still reach Help & Support for billing questions.",
    ],
    sources: IN_PRODUCT("Plan & usage", "/app/settings/billing?tab=plan"),
    action: { kind: "open", label: "Open Plan & usage", href: "/app/settings/billing?tab=plan" },
    errors: [
      { problem: "Payment overdue", fix: "Update payment method. If the status still looks out of date, choose Refresh billing details." },
      { problem: "“Billing isn't available for your account yet”", fix: "Report a problem under My Selestial plan and credits." },
      { problem: "“AI work is paused while billing is being set up.”", fix: "Finish choosing a plan; AI work resumes once billing is in place." },
    ],
    library: {
      area: "billing_plan",
      audience: ["owner"],
      related: [
        { label: "Understand credits and communication charges", href: "tutorial:help-credits-charges" },
        { label: "Billing and invoices", href: "/app/settings/billing?tab=billing" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-connection-problems",
    title: "Resolve common connection problems",
    purpose: "Get a disconnected inbox, calendar or texting registration working again, and know what happens in the meantime.",
    prerequisites: [],
    role: "The Owner reconnects. Managers can see what needs reconnecting in Account health.",
    plan: null,
    steps: [
      "Start in Help & Support, Account health. It shows what Selestial last recorded for each connection and when, and what to do next.",
      "Gmail shows Reconnect needed: Google's permission ended or was removed. Choose Reconnect (or Reconnect Gmail in the email we send) and allow everything Google asks. Nothing is sent from another address in the meantime.",
      "Gmail shows Not answering: Google didn't respond three times in a row. Selestial keeps trying. Use Check again in Account health; if it stays, reconnect.",
      "A calendar or other Google tool shows Needs attention: choose Reconnect. If you signed in with the wrong Google account, choose Use a different Google account.",
      "Back from Google with only part of the access granted, the tool stays off. Reconnect and allow everything Google asks for.",
      "A texting registration needs a correction: open Set up business texting and choose Make the change. Check your legal name, EIN or personal details match your records exactly.",
    ],
    format: "Connections working again, confirmed in Account health.",
    limitations: [
      "Each corrected texting registration costs $15.00.",
      "If the carriers pause a registration, texts from your number wait until it's resolved.",
      "Outlook can't be connected yet.",
    ],
    sources: IN_PRODUCT("Connected apps", "/app/settings/integrations"),
    action: { kind: "open", label: "Open Connected apps", href: "/app/settings/integrations" },
    errors: [
      { problem: "“You declined at Google. Nothing was connected.”", fix: "Start again and allow access." },
      { problem: "“You signed in with a different Google account than the one this tool uses.”", fix: "Sign in with the account the tool uses, or choose Use a different Google account." },
      { problem: "“The carriers couldn't match your business to IRS records.”", fix: "Check that your legal name and EIN match your IRS letter exactly, then Make the change." },
    ],
    library: {
      area: "email_connection",
      audience: ["owner", "manager"],
      related: [
        { label: "Connect email", href: "tutorial:help-connect-email" },
        { label: "Set up phone messaging", href: "tutorial:help-phone-messaging" },
        { label: "Account health", href: "/app/help?tab=health" },
      ],
      reviewedOn: REVIEWED,
    },
  },
  {
    ...GUIDE,
    id: "help-connect-integration",
    title: "Connect your website or a partner through the API",
    purpose: "Let your website's quote form, your careers page or an integration partner send inquiries and applications to your AI team, with only the access you choose.",
    prerequisites: ["A paid Selestial plan.", "Developer access, which is by invitation: you ask for it in the first step."],
    role: "The Owner.",
    plan: "The API is included in paid plans. It never adds an agent your plan doesn't have: inquiries need Sales, applications need Recruiter.",
    steps: [
      "Open Settings, then Developer access. If access isn't on yet, describe under What would you like to connect? what should send to Selestial, choose who will build it, and choose Request developer access. Selestial replies in Help & Support.",
      "Once access is on, choose Add a connection for something your own team builds, like your website. Give it a Name, tick only what it needs under What this connection can access, and choose Add connection.",
      "For an integration partner, choose Connect a partner instead and enter the Partner code they gave you. Check the partner's name, tick what it may do for your company, and choose Connect with the partner's name on it.",
      "Open API keys and choose Create a key. Pick the Connection, give it a Label, choose Test under Kind of key to try things first, keep the Permissions it needs, and choose Create key.",
      "Copy the whole key with Copy API key and give it to your developer or partner securely. It's shown only once. Then choose I've stored it.",
      "To hear about changes, open Webhooks and choose Add an endpoint. Enter the Endpoint address your developer gives you, tick the Events to send, choose Add endpoint, and pass on the signing secret shown once. Use Send test event to check it.",
      "When the test works, create a Live key the same way. Usage & logs shows every request and why any was refused.",
    ],
    format: "A working connection on the Overview, with Last used showing when it last sent something.",
    limitations: [
      "A key belongs on a server. It must never go in website code, a link or an email.",
      "The API only sends new inquiries and applications and reads their status. It can't book, charge, hire or tell an agent what to do.",
      "Test keys aren't a separate sandbox: they use your real account but only make labelled test records. Nobody is contacted.",
      "The starting limits are proposals and may change during the pilot.",
    ],
    sources: IN_PRODUCT("Developer access", "/app/settings/developers"),
    action: { kind: "open", label: "Open Developer access", href: "/app/settings/developers" },
    errors: [
      { problem: "“Developer access isn't active for this company. Request access first.”", fix: "Ask for access on the Overview, or wait for Selestial's reply in Help & Support." },
      { problem: "“The API is included in paid plans. Choose a plan in Plan & Usage first.”", fix: "Choose a paid plan in Plan & usage, then try again." },
      { problem: "“No Selestial partner has that code. Check it with the partner.”", fix: "Ask the partner for their code again. It looks like P- followed by six letters or numbers." },
      { problem: "“Webhook signing isn't set up on Selestial's side yet, so endpoints can't be added. Selestial has been told.”", fix: "Nothing to do on your side. Keys work meanwhile; add the endpoint later." },
    ],
    library: {
      area: "developer_access",
      audience: ["owner"],
      related: [
        { label: "Revoke an integration's access", href: "tutorial:help-revoke-integration" },
        { label: "API keys", href: "/app/settings/developers/keys" },
        { label: "Webhooks", href: "/app/settings/developers/webhooks" },
      ],
      reviewedOn: REVIEWED_DEVELOPERS,
    },
  },
  {
    ...GUIDE,
    id: "help-revoke-integration",
    title: "Revoke an integration's access",
    purpose: "Stop a website, developer or partner from sending anything to your company, at once, or replace a key that may have leaked.",
    prerequisites: [],
    role: "The Owner. This works even while your plan is unpaid.",
    plan: null,
    steps: [
      "Open Settings, then Developer access. Each connection shows What this connection can access and when it was Last used.",
      "To stop a connection completely, choose Revoke access on its card, then Revoke access again to confirm. Its keys stop working at once, its webhooks are turned off and waiting deliveries are cancelled.",
      "To take away only part of its access, choose Change permissions, untick what it should no longer do, and choose Save permissions. Every key of that connection loses it at once.",
      "If a key may have leaked, open API keys and choose Revoke on that key, then Revoke key. Make a new key with Create a key and give it to your developer.",
      "To replace a key without a gap, choose Rotate, then Make the new key. The old key keeps working for 24 hours, then stops.",
      "To stop webhooks without revoking anything, open Webhooks and choose Turn off on the endpoint, or Remove to delete it.",
      "Check Usage & logs: requests after revoking show as refused.",
    ],
    format: "The connection listed under Revoked connections, and refused requests in Usage & logs.",
    limitations: [
      "Revoking can't be undone. To connect the same website or partner again, make a new connection and key.",
      "Records it already sent stay in Selestial and keep going through your normal process.",
      "Revoking a partner for your company doesn't affect other companies it works with.",
    ],
    sources: IN_PRODUCT("Developer access", "/app/settings/developers"),
    action: { kind: "open", label: "Open Developer access", href: "/app/settings/developers" },
    errors: [
      { problem: "“This connection was revoked. Make a new one instead.”", fix: "Revoked connections can't be changed. Choose Add a connection or Connect a partner." },
      { problem: "“Only an active key can be rotated. Make a new key instead.”", fix: "Choose Create a key in API keys." },
    ],
    library: {
      area: "developer_access",
      audience: ["owner"],
      related: [
        { label: "Connect your website or a partner", href: "tutorial:help-connect-integration" },
        { label: "Usage & logs", href: "/app/settings/developers/usage" },
        { label: "Activity history", href: "/app/settings/activity" },
      ],
      reviewedOn: REVIEWED_DEVELOPERS,
    },
  },
];
