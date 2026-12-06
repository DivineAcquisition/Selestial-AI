/**
 * The documentation's demonstrations: click-through walkthroughs, activity timelines, before-and-after states and
 * troubleshooting guides. Every record is fictional (example.com addresses, 555 numbers, invented names), every one
 * is drawn in the page itself and none of them calls Selestial, sends a message, charges a card or changes a record.
 * They are illustrations of the product's flow, simplified, and say so on screen; they never stand in for doing the
 * setup itself.
 *
 * The words quoted as buttons and labels are the product's own, from the release the pages were checked against.
 */

export type Tone = "neutral" | "brand" | "good" | "waiting";

/** One simplified screen in a walkthrough. */
export type DemoScreen = {
  /** Where in Selestial (or on whose phone) this happens. */
  where: string;
  heading: string;
  rows: { label: string; meta?: string; tag?: string; tone?: Tone; focus?: boolean }[];
  /** A message as the recipient reads it. */
  message?: { from: string; text: string };
  buttons?: { label: string; primary?: boolean; focus?: boolean }[];
};

export type WalkthroughStep = { title: string; caption: string; who: "agent" | "you" | "outside"; screen: DemoScreen };
export type Walkthrough = { id: string; title: string; summary: string; audience: "product"; steps: WalkthroughStep[] };

export const WALKTHROUGHS: Record<string, Walkthrough> = {
  "recruiter-applicant": {
    id: "recruiter-applicant",
    audience: "product",
    title: "One applicant, from application to your decision",
    summary: "Follow a fictional applicant through Recruiter. See what Recruiter does on its own and where it stops for you.",
    steps: [
      {
        title: "An applicant opens your link",
        caption: "You published the application and shared its link. Jamie enters their name and email and starts.",
        who: "outside",
        screen: { where: "Applicant's phone · your application link", heading: "Cleaner · Austin", rows: [{ label: "Name", meta: "Jamie Ortiz" }, { label: "Email", meta: "jamie@example.com" }], buttons: [{ label: "Start my application", primary: true, focus: true }] },
      },
      {
        title: "Recruiter asks for what's missing",
        caption: "Jamie left availability blank. Recruiter acknowledges the application and asks only for that.",
        who: "agent",
        screen: { where: "Jamie's email", heading: "From Recruiter, on your behalf", rows: [], message: { from: "Bright Homes Cleaning (example)", text: "Thanks for applying, Jamie. Which days are you available to work? Reply here or finish your application from the same link." } },
      },
      {
        title: "Jamie books an interview",
        caption: "Interviews are booked from the interview hours you set. Recruiter sends a reminder before it.",
        who: "agent",
        screen: { where: "Recruiter › Interviews", heading: "This week", rows: [{ label: "Jamie Ortiz", meta: "Thu 10:00 · Video", tag: "Booked", tone: "brand", focus: true }, { label: "Sam Lee", meta: "Fri 14:30 · Phone", tag: "Booked", tone: "brand" }] },
      },
      {
        title: "The decision waits for you",
        caption: "After the interview, Recruiter never moves a candidate forward on its own. A person decides.",
        who: "you",
        screen: { where: "Recruiter › Applicants", heading: "Interviewed", rows: [{ label: "Jamie Ortiz", meta: "Interview done · availability: Mon, Wed, Sat", tag: "Your decision", tone: "waiting", focus: true }] },
      },
      {
        title: "You approve the offer",
        caption: "Sending a hiring offer always waits in Approvals, on terms you approved. Nothing goes until you say so.",
        who: "you",
        screen: { where: "Approvals", heading: "Waiting on you", rows: [{ label: "Send a hiring offer to Jamie Ortiz", meta: "Recruiter · Cleaner, $22/hour (example)", tag: "Ask me first", tone: "waiting", focus: true }], buttons: [{ label: "Approve", primary: true, focus: true }, { label: "Decline" }] },
      },
    ],
  },
  "cleaner-job-link": {
    id: "cleaner-job-link",
    audience: "product",
    title: "A cleaner's offer and job link",
    summary: "What a fictional cleaner sees on their phone, from the offer text to completing the job.",
    steps: [
      {
        title: "The offer arrives by text",
        caption: "Dispatch offers the visit. The text names your company, has one purpose and one link.",
        who: "agent",
        screen: { where: "Riley's phone", heading: "Text message", rows: [], message: { from: "Bright Homes Cleaning (example)", text: "New job offer: Standard clean, Sat 9:00–11:00, Austin 78701. Est. pay $60. Answer by Fri 6pm: link" } },
      },
      {
        title: "Riley accepts",
        caption: "The offer page shows scope, area, role, estimated pay and the deadline. Opening it accepts nothing.",
        who: "outside",
        screen: { where: "Offer page", heading: "Standard clean · Sat 9:00–11:00", rows: [{ label: "Area", meta: "Austin 78701" }, { label: "Estimated pay", meta: "$60" }, { label: "Answer by", meta: "Fri 6:00 pm" }], buttons: [{ label: "Accept", primary: true, focus: true }, { label: "Decline" }] },
      },
      {
        title: "The job link opens on the day",
        caption: "Accepting brings a job link with the address, access instructions, scope and crew.",
        who: "outside",
        screen: { where: "Job page", heading: "100 Example St · Sat 9:00", rows: [{ label: "Access", meta: "Side gate (example)" }, { label: "Checklist", meta: "0 of 12 done" }, { label: "Photos", meta: "Before and after" }], buttons: [{ label: "Check in", primary: true, focus: true }] },
      },
      {
        title: "Evidence from the visit",
        caption: "Riley works the checklist, adds before and after photos, and completes the job.",
        who: "outside",
        screen: { where: "Job page", heading: "In progress", rows: [{ label: "Checklist", meta: "12 of 12 done", tag: "Done", tone: "good" }, { label: "Photos", meta: "4 before · 4 after", tag: "Added", tone: "good" }], buttons: [{ label: "Complete", primary: true, focus: true }] },
      },
      {
        title: "You see it in Live Jobs",
        caption: "Check-in, photos and completion show in Dispatch › Live Jobs. A person still closes the visit.",
        who: "you",
        screen: { where: "Dispatch › Live Jobs", heading: "Today", rows: [{ label: "100 Example St", meta: "Riley Example · checked in 8:52", tag: "Completed", tone: "good", focus: true }] },
      },
    ],
  },
};

export type TimelineEvent = { time: string; who: "agent" | "you" | "outside"; actor: string; text: string; level?: string };
export type Timeline = { id: string; title: string; summary: string; events: TimelineEvent[] };

export const TIMELINES: Record<string, Timeline> = {
  "dispatch-offer": {
    id: "dispatch-offer",
    title: "How Dispatch covers one visit",
    summary: "A fictional Saturday visit, from the first offer to check-in.",
    events: [
      { time: "Thu 2:00 pm", who: "agent", actor: "Dispatch", text: "Ranks the cleaners who are ready, free and serve 78701, and offers the visit to Riley.", level: "Act automatically" },
      { time: "Thu 2:45 pm", who: "outside", actor: "Riley", text: "Declines from the offer link." },
      { time: "Thu 2:45 pm", who: "agent", actor: "Dispatch", text: "Offers the visit to the next cleaner, Jordan.", level: "Act automatically" },
      { time: "Thu 3:10 pm", who: "outside", actor: "Jordan", text: "Accepts. Dispatch sends the job link." },
      { time: "Fri 6:00 pm", who: "agent", actor: "Dispatch", text: "Sends Jordan a reminder with the job link.", level: "Act automatically" },
      { time: "Sat 8:52 am", who: "outside", actor: "Jordan", text: "Checks in from the job link." },
      { time: "Sat 11:20 am", who: "you", actor: "You", text: "Close the visit once the evidence is in. Dispatch doesn't close visits on its own." },
    ],
  },
  "care-request": {
    id: "care-request",
    title: "How Care handles one request",
    summary: "A fictional client asks to move a visit.",
    events: [
      { time: "Mon 8:05 am", who: "outside", actor: "Avery (client)", text: "Texts: “Can we move Thursday's clean to Friday?”" },
      { time: "Mon 8:05 am", who: "agent", actor: "Care", text: "Acknowledges the request and reads the visit and plan.", level: "Act automatically" },
      { time: "Mon 8:06 am", who: "agent", actor: "Care", text: "Finds the times Dispatch can cover on Friday and prepares the move.", level: "Ask me first" },
      { time: "Mon 8:30 am", who: "you", actor: "You", text: "Approve the move in Approvals." },
      { time: "Mon 8:30 am", who: "agent", actor: "Care", text: "Moves the visit; the crew is asked again. Avery is told the new time." },
    ],
  },
};

export type BeforeAfter = { id: string; title: string; before: { label: string; heading: string; rows: string[] }; after: { label: string; heading: string; rows: string[] } };

export const BEFORE_AFTER: Record<string, BeforeAfter> = {
  "marketing-launch": {
    id: "marketing-launch",
    title: "What Marketing hands you, and what you do with it",
    before: { label: "Marketing's draft", heading: "Spring deep-clean campaign (example)", rows: ["Audience: homeowners in your service ZIPs", "Offer: a published service at its current price", "Ad copy and images, ready to review", "Launch package: what to paste where", "Status: Draft. Nothing published, nothing spent."] },
    after: { label: "After you", heading: "Launched by you", rows: ["You approved it in Marketing › Campaigns", "You launched it yourself in Meta or Google", "Your budget, set in the ad platform", "Results: bookings from your own records, platform figures kept apart", "Marketing recommends; you decide what changes"] },
  },
};

export type DecisionNode = { id: string; question: string; options: { label: string; next?: string; answer?: { text: string; link?: { label: string; href: string } } }[] };
export type DecisionGuide = { id: string; title: string; start: string; nodes: Record<string, DecisionNode> };

export const DECISIONS: Record<string, DecisionGuide> = {
  "get-help": {
    id: "get-help",
    title: "Where to get help",
    start: "what",
    nodes: {
      what: {
        id: "what",
        question: "What do you need?",
        options: [
          { label: "To learn how to do something", answer: { text: "Search these docs, or open Help & Support › Get answers in your workspace. Both use the same published guides.", link: { label: "Open Get answers", href: "/app/help?tab=answers" } } },
          { label: "Something stopped working", next: "blocking" },
          { label: "A question about my Selestial plan or bill", answer: { text: "Report a problem and choose the area My Selestial plan and credits. Plan & usage in Settings shows your plan.", link: { label: "Report a problem", href: "/app/help?tab=report" } } },
        ],
      },
      blocking: {
        id: "blocking",
        question: "Does it stop your work?",
        options: [
          { label: "Yes", answer: { text: "Report a problem and tick This stops my work. Add what you were looking at; you can remove anything before sending.", link: { label: "Report a problem", href: "/app/help?tab=report" } } },
          { label: "No, but it's wrong", answer: { text: "Owners and Managers can check Account health in Help & Support first: it shows email, texting, connected apps, imports, billing and agents, and when each was last confirmed. Then report it if it still looks wrong.", link: { label: "Open Account health", href: "/app/help?tab=health" } } },
        ],
      },
    },
  },
};

/** Every demonstration, for the Walkthroughs gallery. */
export const DEMO_INDEX = [
  ...Object.values(WALKTHROUGHS).map((demo) => ({ id: demo.id, kind: "walkthrough" as const, title: demo.title, summary: demo.summary })),
  ...Object.values(TIMELINES).map((demo) => ({ id: demo.id, kind: "timeline" as const, title: demo.title, summary: demo.summary })),
  ...Object.values(BEFORE_AFTER).map((demo) => ({ id: demo.id, kind: "before_after" as const, title: demo.title, summary: "" })),
  ...Object.values(DECISIONS).map((demo) => ({ id: demo.id, kind: "decision" as const, title: demo.title, summary: "" })),
];
