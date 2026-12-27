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
      "Keep the customer ID column if your file has one. It recognizes the same customer when you import a newer file.",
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
    title: "Set up email and phone for customer conversations",
    short: "set up email and phone",
    purpose: "See which address customers hear from, where their messages show up, and what still stops email or texting.",
    prerequisites: ["Your company is created.", "For texting, your business's legal details."],
    role: "The Owner.",
    plan: null,
    steps: [
      "Open Settings › Email & texting. Business email says whether it's ready. Under Sending identity is the name and address customers see.",
      "To use your own inbox, choose Connect Gmail instead, then Gmail. Say what the inbox is for and whether agents may send as it, then continue to Google's own sign-in. An inbox that disconnects is reconnected in the same place.",
      "Open Inbox, then Email, and choose a conversation. Compare the sender's address with their client record. Sent from is the address your answer uses.",
      "For replies Care wrote, open Care, then Requests. The line under each reply says whether it went.",
      "Back in Email & texting, read Can your company send messages? Each item that's Blocked has a Fix link. For email, fill in Emails are sent from, then choose Save messaging.",
      "For texting, choose Set up business texting and work through the steps. Getting you ready shows where the carriers' approval stands.",
    ],
    format: "Email that says Ready, and a texting request you can follow.",
    limitations: [
      "The company in the video, Juniper Cleaning Co., is fictional, and so are its customers. No message was sent.",
      "Gmail is the only inbox you can connect today; Outlook and Microsoft 365 are coming.",
      "Texting starts once Selestial's review and the carriers' registration are complete.",
    ],
    sources: IN_PRODUCT("Email & texting", "/app/settings/messaging"),
    docsCheckedOn: "2026-12-26",
    interfaceVerifiedOn: "2026-12-26",
    contentVersion: 2,
    defaultState: "published",
    placements: ["settings.messaging", "integrations.apps", "texting.setup", "home.getting_started", "help"],
    action: { kind: "open", label: "Open Email & texting", href: "/app/settings/messaging" },
    transcript: "Where will customer messages show up? And which address, or number, will they come from? One page answers most of that. Let's read it, then find a conversation.\n\nOpen Settings, then Email and Texting. Business email comes first, and here it says Ready. If yours doesn't, the line underneath says why. Under Sending identity is what customers see. Hiring has its own address. Everything else goes out as Juniper Cleaning Co., Team, from this one. It belongs to your company. And a conversation stays on the address it started from.\n\nWant to use the inbox you already have? Choose Connect Gmail instead. That opens Connected Apps, where you pick Gmail, then Connect Gmail. Say what the inbox is for. Then find this box. Let agents send as this address. Leave it off, and Selestial only reads. Turn it on, and agents can reply as you. The next step is Google's own sign-in, so I'll stop here. If an inbox ever disconnects, this is where you reconnect it.\n\nSo keep three things apart. Reading. Selestial can see the message. Sending. It can write back from your address. And asking. Whether an agent checks with you first. You set that for each action, and it's our next lesson.\n\nNow the messages themselves. Open Inbox, then Email. Priya has written in, and it says Needs you. A person answers this one. First, who is it? There's a note to check the sender, because Priya wrote in directly, instead of answering one of our emails. So compare the address with their client record. Same name, same address.\n\nBack in the conversation, look on the right. Sent from is the address your answer will use. And this box is yours. No agent drafted it. You type, and nothing leaves until you choose Send reply. I won't send this one.\n\nWhen Care handles a message, look in Care, under Requests. Marcus asked a question, and Care wrote this reply. But read the red line. Email needs the address messages are sent from. So it never reached Marcus. A written reply isn't a sent one.\n\nEmail and Texting says the same thing, further down. Can your company send messages? Email, blocked. Choose Fix. Under Emails are sent from, enter your business email address. Then Save messaging. And now, Ready for email. Customers still see the address under Sending identity. Marcus still hasn't been sent anything. That's your choice, back in the request.\n\nTexting is separate. Business texting says Not configured. There's no number yet, so no agent can text. Set up business texting takes you through it. Your business, what you'll send, permission to text, your number, then review and submit. Then the phone carriers decide. Until they approve you, texting stays blocked. The last step, Getting you ready, shows where it stands.\n\nThree words tell you where you stand. Ready. You can use it. Not connected, or not configured. Nobody has set it up yet. Blocked. Something's missing, and Fix takes you to it. While you wait on texting, email still works. And you can call a client, then log the call.\n\nYour turn. Open Email and Texting. Say whether each one can send, and which address customers will see. Then open Inbox, and find one customer conversation. Next, you'll decide what your agents can do without asking.",
    media: siteMedia("setup-communication", 1, 210),
  },
  {
    id: "setup-agents",
    platform: "selestial",
    task: "setup_agents",
    order: 6,
    title: "Decide what your AI team can do without asking",
    short: "decide what your agents can do without asking",
    purpose: "Choose which actions wait for you, make a decision, and read what happened afterwards.",
    prerequisites: ["Your company is created. Services and cleaners make the first work more useful."],
    role: "The Owner.",
    plan: "Each agent must be part of your plan.",
    steps: [
      "When something is waiting for you, Home says so. Open Approvals to see it.",
      "Read Approving authorizes: it's everything you'd be agreeing to. The agent's reasoning, and what happens if you wait, are underneath.",
      "Open the record the decision is about, and check that the reasoning is right.",
      "In Settings › Agent permissions, choose Manage beside an agent, then Customize permissions. Each action is Off, Ask me first, Act and notify me, or Act automatically.",
      "To see an action before it happens, set it to Ask me first. That applies right away. Giving an agent more room shows what would change, and asks you to confirm.",
      "In Approvals, press and hold Hold to approve, or choose Skip and say why.",
      "Read the result. If something was missing, it says the action was approved but not carried out, and why.",
      "To stop an agent, choose Pause on its permissions page. Resume brings it back with the same settings.",
    ],
    format: "One action that asks you first, and the place your next decision will show up.",
    limitations: [
      "The company in the video, Juniper Cleaning Co., is fictional, and so is the cleaner. No message was sent.",
      "Approving lets an action go ahead. It doesn't mean a message was delivered.",
      "Some actions always need your approval, and some aren't available yet.",
    ],
    sources: IN_PRODUCT("Agent permissions", "/app/settings/agents"),
    docsCheckedOn: "2026-12-26",
    interfaceVerifiedOn: "2026-12-26",
    contentVersion: 3,
    defaultState: "published",
    placements: ["agents.controls", "home.getting_started", "help"],
    action: { kind: "open", label: "Open Agent permissions", href: "/app/settings/agents" },
    transcript: "Can Selestial help me, without sending something I haven't reviewed? Yes. You decide that, one action at a time. Let's follow a single decision, from start to finish.\n\nWhen something is waiting for you, Home says so. Open Approvals, and there it is. Recruiter wants to remind Maya about onboarding. Read Approving authorizes. That's everything you'd be agreeing to. One text, to one person. Underneath is Recruiter's reasoning. And if you wait, nothing is sent.\n\nIs that right? Open Cleaners, then Maya, then Onboarding and Documents. Supplies, pay and training still say To do. So the reasoning holds up.\n\nSo why did Recruiter ask, instead of just texting? Open Settings, then Agent permissions, and Manage Recruiter. Choose Customize permissions, and you'll see every action it can take. This is ours. Remind new cleaners about unfinished steps. It says Ask me first. Open it, and there are four levels.\n\nOff means the agent never does it. Ask me first. It prepares the work, and you decide. Act and notify me. It goes ahead, and tells you each time. Act automatically. It goes ahead, and you can look it up in Activity.\n\nNot everything starts on Ask me first. Look at Care. Acknowledging a client's request is set to Act automatically. That's why Care wrote to Marcus without asking. Want to see those first? Choose Ask me first. Asking you more often applies right away. Going the other way is slower on purpose. It shows what would change, and you have to confirm.\n\nBack to Maya's reminder. Skip turns it down, and asks you why, so the agent knows what to avoid. I want this one to go. So I press, and hold. That's how you approve. A stray click won't do it.\n\nNow read what happened. Approved, but it was not carried out. Texting isn't set up yet. So Maya hasn't been sent anything. Approved means you allowed it. It doesn't mean it was sent. Maya's record says the same thing. Could not be sent, and why.\n\nAnd if you want an agent to stop altogether, open it in Agent permissions, and choose Pause. Paused, Recruiter starts nothing new. Its settings stay as they are, and Resume brings it back.\n\nSo when you're wondering where some work is, check three places. Waiting for you? It's in Approvals. Missing a connection? Look for Setup required, or not carried out. The reason is right beside it. Already done? It's in Recent activity, on Home.\n\nYour turn. Open Agent permissions, choose one agent, and put one action on Ask me first. Then find your next decision, on Home or in Approvals. Next, we'll test your booking form, the way a customer would.",
    media: siteMedia("setup-agents", 1, 170),
  },
];
