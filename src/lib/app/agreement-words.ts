/**
 * What an agreement says about itself, in the few plain words the Agreements pages lead with: whose turn it is, the price, how
 * often, who it is with. The facts are the server's (convex/lib/agreements/standing.ts). Nothing here says "signed", "opened"
 * or "arrived" unless the record does.
 */
import type { Standing } from "../../../convex/lib/agreements/standing";

const day = (value: string, options: Intl.DateTimeFormatOptions) => {
  const [y, m, d] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(Date.UTC(y, m - 1, d)));
};
const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** "Dec 16", with the year only when it isn't this one. */
export const shortDay = (value: string, today: string) => day(value, { month: "short", day: "numeric", ...(value.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
/** The same day with its weekday, for a date someone has to act by. */
export const weekDay = (value: string) => day(value, { weekday: "short", month: "short", day: "numeric" });

/** A day to act by: "today", "tomorrow", "Wednesday" this week, then the date. */
export function actBy(value: string, today: string): string {
  const away = daysFrom(today, value);
  return away === 0 ? "today" : away === 1 ? "tomorrow" : away > 1 && away < 7 ? day(value, { weekday: "long" }) : shortDay(value, today);
}

/** When something happened, on the company's clock: "today", "yesterday", then the date. */
export function happened(at: number, today: string, timezone: string): string {
  const on = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  const ago = daysFrom(on, today);
  return ago === 0 ? "today" : ago === 1 ? "yesterday" : shortDay(on, today);
}

export const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", cents % 100 ? { minimumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;

export type Money = { visitCents: number | null; monthCents: number | null; fixedFee: string | null; frequency: string | null };

/** What an agreement costs, as one figure and what it is for. Null when nobody has said yet. */
export function priceOf(money: Money): { figure: string; unit: string } | null {
  const fee = money.fixedFee ? /\$[\d,]+(?:\.\d{2})?/.exec(money.fixedFee)?.[0] : null;
  if (fee) return { figure: fee.replace(/\.00$/, ""), unit: "a month" };
  if (money.visitCents !== null) return { figure: usd(money.visitCents), unit: money.frequency === "one time" ? "once" : "a visit" };
  return money.monthCents !== null ? { figure: usd(money.monthCents), unit: "a month" } : null;
}

const OFTEN: Record<string, string> = {
  "one time": "One visit",
  "five days a week": "5 days a week",
  "three times a week": "3 times a week",
  "twice a week": "Twice a week",
  weekly: "Every week",
  "every two weeks": "Every 2 weeks",
  "every four weeks": "Every 4 weeks",
  monthly: "Every month",
  "as needed": "As needed",
};
export const howOften = (frequency: string | null | undefined): string | null => (frequency ? (OFTEN[frequency] ?? frequency) : null);

const TITLE = /^(dr|mr|mrs|ms|mx|prof)\.?\s+/i;
/** The name to call someone by in a sentence. A title isn't a name. */
export function callName(name: string): string {
  const first = name.trim().replace(TITLE, "").split(/\s+/)[0] ?? "";
  return first.length > 1 ? first : name.trim();
}
export const initialsOf = (name: string): string =>
  (name.replace(TITLE, "").match(/(?<![\p{L}\p{N}])[\p{L}\p{N}]/gu) ?? ["?"]).slice(0, 2).join("").toUpperCase();

/** Who it is with. The agreement's own title when nobody else is named. */
export const withWhom = (row: { title: string; parties: readonly { role: string; name: string }[] }): string => row.parties.find((party) => party.role !== "company" && party.name.trim())?.name ?? row.title;

export type Said = { say: string; sub: string; act: string; /** Late, refused or failed: the only things said in red. */ bad?: boolean };

const answersToGo = (count: number, sub: string): Said => ({ say: `${count} answer${count === 1 ? "" : "s"} to go`, sub, act: "Finish it" });

/** Where an agreement stands: what is so, what to know about it, and the one thing to press. */
export function sayStanding(standing: Standing, today: string, timezone: string): Said {
  const who = standing.who ? callName(standing.who) : null;
  switch (standing.kind) {
    case "draft":
      return standing.answers ? answersToGo(standing.answers, "still being written") : { say: "Ready to read", sub: "every answer is in", act: "Read it" };
    case "review":
      return standing.answers ? answersToGo(standing.answers, "in review") : { say: "Ready to read", sub: "waiting for a yes", act: "Read it" };
    case "approved":
      return { say: "Ready to send", sub: "approved, not sent yet", act: "Send it" };
    case "not_arrived":
      return { say: "Never arrived", sub: who ? `${who} didn't get it` : "it couldn't be sent", act: "Fix it", bad: true };
    case "declined":
      return { say: "Declined", sub: who ? `${who} said no` : "a signer said no", act: "See it", bad: true };
    case "signing_expired":
      return { say: "Ran out of time", sub: "not everyone signed", act: "Send again", bad: true };
    case "taken_back":
      return { say: "Taken back", sub: "nobody can sign it now", act: "Open it" };
    case "your_signature":
      return { say: "Your side signs next", sub: standing.who ? `${standing.who} hasn't signed` : "one signature to go", act: "See it" };
    case "with_signer":
      return { say: who ? `With ${who}` : "Out to sign", sub: standing.opened ? `opened ${happened(standing.opened, today, timezone)}` : standing.reached ? "arrived, not opened yet" : "sent, not opened yet", act: "See it" };
    case "renewal": {
      const end = standing.renewal!;
      if (!end.renewsItself) return { say: `Ends ${shortDay(end.on, today)}`, sub: "decide what's next", act: "Decide" };
      if (end.on < today) return { say: "Its term is up", sub: `it renews itself, since ${shortDay(end.on, today)}`, act: "Decide" };
      return { say: "Renews itself", sub: end.sayNoBy && end.sayNoBy >= today ? `say no by ${actBy(end.sayNoBy, today)}` : `on ${shortDay(end.on, today)}`, act: "Decide" };
    }
    case "starts_later":
      return { say: "Signed", sub: "starts later", act: "See it" };
    case "in_force":
      return { say: "In force", sub: standing.renewal ? `until ${shortDay(standing.renewal.on, today)}` : "signed", act: "See it" };
    case "ended":
      return { say: "Ended", sub: "no longer in force", act: "See it" };
    case "put_away":
      return { say: "Put away", sub: "kept, not deleted", act: "See it" };
  }
}
