/**
 * The acquisition landing page (/call): the sales video and the calendar on one page. Every word is here.
 *
 * Positioning: the call is a chance to see how Selestial could work inside the visitor's cleaning business. Not a
 * generic software demo, not an operational assessment, not free consulting. Capability statements match the
 * product as built (the four agents are live per AGENT_STATUS in src/lib/marketing/content.ts); nothing here
 * promises fully autonomous work, results, savings or revenue.
 */
import type { VideoSource } from "@/lib/demo/video";

export const CALL_PATH = "/call";
export const CALL_BOOK_ID = "book";
export const CALL_WATCH_ID = "watch";

/**
 * The landing page's sales video. Not supplied yet: the pre-call video (liyugmddy3) is for after booking and is not
 * used here. Set { kind: "wistia", mediaId, title } once the sales video's Wistia media id is provided; until then
 * the page shows a written overview, never a fake player.
 */
export const SALES_VSL: VideoSource = { kind: "none" };

export const CALL_PAGE = {
  title: "See how Selestial could work in your cleaning business",
  description: "Selestial’s AI agents for sales, recruiting, dispatch and retention, working from your business information and within your standards. Book a call to see how they could work in your company.",
  eyebrow: "For cleaning company owners",
  headline: "Stop being the person every task waits on.",
  lead: "Selestial gives your cleaning business an AI team—Sales, Recruiter, Dispatch and Retention—working from the same business information and within the standards you set. On a short call, we’ll show you how it could work in your company.",
  primaryCta: "Choose a call time",
  secondaryCta: "Watch the overview",
  ctaNote: "A short video call. Pick any open time below.",
  video: {
    eyebrow: "The overview",
    headline: "How Selestial works alongside you",
    fallbackTitle: "The short version",
    fallback: [
      "Sales gives every inquiry a next step: it collects cleaning details, prepares quotes within your pricing rules and follows up.",
      "Recruiter keeps applicants moving: it collects their details, checks your requirements, coordinates interviews and tracks onboarding.",
      "Dispatch connects booked work with available cleaners, asks them to accept, and surfaces coverage problems before the day of service.",
      "Retention follows up after the clean, flags concerns and reconnects with customers who have gone quiet.",
      "They share one record of your business, so the work moves forward without you relaying it—and you decide what they may do on their own and what needs your approval.",
    ],
  },
  constraints: {
    eyebrow: "Sound familiar?",
    headline: "The work that waits on you",
    items: [
      { agent: "sales", title: "Inquiries and quotes waiting for follow-up", body: "A new request comes in while you’re on a job. By the time you reply, they’ve booked someone else." },
      { agent: "recruiter", title: "Applicants who disappear before finishing", body: "People apply, then go quiet before they finish the application or the interview is set." },
      { agent: "dispatch", title: "Tomorrow’s appointment still needs coverage", body: "A cleaner calls out and you spend the evening texting to fill the gap." },
      { agent: "retention", title: "Past customers who stopped booking", body: "Regulars drift away and nobody notices until the calendar is thin." },
      { agent: "owner", title: "Evenings spent coordinating", body: "You’re relaying messages and chasing confirmations instead of growing the company." },
    ],
  },
  call: {
    eyebrow: "What the call is",
    headline: "See it applied to your business",
    points: [
      { title: "Your situation, not a script", body: "We start from how your company runs today—your team size, your tools and what takes the most time—and look at how Selestial’s agents would handle that work." },
      { title: "The real product", body: "You’ll see the agents as they work today, including what they do on their own, what they bring to you for approval, and what still needs a person." },
      { title: "A clear picture of getting started", body: "What setup would involve for your company, including bringing over information from the tools you use now." },
    ],
    note: "The questions in the calendar help us prepare. Every answer can book a call.",
  },
  book: {
    eyebrow: "Book your call",
    headline: "Choose a time that works for you",
    lead: "Answer three quick questions and pick a time. You’ll get a confirmation with everything you need.",
    loading: "Loading available times…",
    failed: "The calendar didn’t load. Check your connection or ad blocker, then try again.",
    retry: "Try again",
    openDirect: "Open the calendar in a new tab",
  },
} as const;
