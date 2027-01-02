/**
 * Following up a quote: when, and with what words. The three reminders are on the same days the product starts with
 * (convex/lib/sales/settings.ts quoteHours: waits of 1, 3 and 6 days), and a test keeps them together. The blanks and the date stay
 * in the visitor's browser.
 */
export const QUOTE_BLANKS = {
  customer: { label: "Customer", example: "Alex", placeholder: "customer’s name" },
  company: { label: "Your company", example: "Bright Oak Cleaning", placeholder: "your company" },
  service: { label: "What you quoted", example: "every-other-week clean", placeholder: "the clean" },
  price: { label: "Your price", example: "$205", placeholder: "price" },
} as const;
export type QuoteBlank = keyof typeof QUOTE_BLANKS;
export const QUOTE_BLANK_IDS = Object.keys(QUOTE_BLANKS) as QuoteBlank[];
export type QuoteBlanks = Record<QuoteBlank, string>;
export const NO_QUOTE_BLANKS: QuoteBlanks = { customer: "", company: "", service: "", price: "" };

export type FollowUp = { id: string; day: number; title: string; why: string; text: string };

export const FOLLOW_UPS: FollowUp[] = [
  { id: "send", day: 0, title: "Send it with one easy question", why: "A question is easier to answer than “let me know”.", text: "Hi {customer}, it’s {company}. Your {service} is {price}. That includes everything we talked about. Would mornings or afternoons suit you better?" },
  { id: "check", day: 1, title: "Check it arrived", why: "Silence is often just a busy week.", text: "Hi {customer}, it’s {company}. Did the quote for your {service} come through OK? Happy to change what’s in it if something isn’t right." },
  { id: "offer", day: 4, title: "Offer two real times", why: "Picking a day is easier than deciding to buy.", text: "Hi {customer}, I have [day] at [time] or [day] at [time] free for your {service}. Do you want one of those?" },
  { id: "close", day: 10, title: "Close it kindly", why: "It gives them an easy no, and sometimes a late yes.", text: "Hi {customer}, I haven’t heard back, so I’ll close your quote for now. If you’d still like your {service}, just reply and I’ll pick it up. Thanks for asking us. {company}" },
];

export const REPLIES: { id: string; says: string; do: string; text: string }[] = [
  { id: "price", says: "“That’s more than I expected.”", do: "Change the work before you change the price.", text: "Thanks for telling me, {customer}. I can bring it down by leaving something out, like [room or task]. That would make it [new price]. Would that work?" },
  { id: "think", says: "“I need to think about it.”", do: "Agree a day, then leave them alone until it.", text: "Of course, {customer}. Shall I check back on [day]? If you’d rather I didn’t, that’s fine too." },
  { id: "other", says: "“We went with someone else.”", do: "Thank them, and leave the door open.", text: "Thanks for letting me know, {customer}. I hope it goes well. If you ever need a hand, we’re here. {company}" },
  { id: "stop", says: "“Stop texting me.”", do: "Stop. Take them off every list the same day.", text: "Understood, {customer}. You won’t get any more messages from us." },
];

export function quoteFilled(text: string, blanks: QuoteBlanks): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => blanks[key as QuoteBlank]?.trim() || `[${QUOTE_BLANKS[key as QuoteBlank].placeholder}]`);
}

/** The day a follow-up lands on, counted on the calendar from the day the quote was sent. Null when no real day was picked. */
export function dayAfter(sent: string, days: number): { weekday: string; date: string; dayOfMonth: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sent);
  if (!match) return null;
  // Noon UTC, so no time zone or clock change moves it to another day.
  const base = new Date(`${sent}T12:00:00Z`);
  if (Number.isNaN(base.getTime()) || base.toISOString().slice(0, 10) !== sent) return null;
  const at = new Date(base.getTime() + days * 86_400_000);
  const words = (options: Intl.DateTimeFormatOptions) => at.toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
  return { weekday: words({ weekday: "long" }), date: words({ month: "long", day: "numeric" }), dayOfMonth: at.getUTCDate() };
}

export function followUpText(blanks: QuoteBlanks, sent: string): string {
  return ["Following up a quote", "", ...FOLLOW_UPS.flatMap((step) => {
    const on = dayAfter(sent, step.day);
    return [`Day ${step.day}${on ? ` (${on.weekday}, ${on.date})` : ""}: ${step.title}`, `“${quoteFilled(step.text, blanks)}”`, ""];
  }), "Stop as soon as they answer."].join("\n").trim();
}
