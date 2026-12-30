/**
 * What each client and cleaner should have been sent, worked out on its own (tests/stress/notifications.stress.ts). It is
 * the brief's rules written a second time, from the script of a visit and the way its phone behaves. It imports nothing
 * from the product, so a mistake there can't be repeated here.
 */

/** Small, fast, and the same on every machine: a failing run is repeated from its seed. */
export function dice(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (max: number) => Math.floor(next() * max), pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]! };
}

/** How a client's phone or address behaves at the provider (convex/lib/messaging/provider.ts, by its last digits). */
export const REACH = {
  /** Taken and delivered. */
  good: { tail: null, email: true },
  /** No email on file. */
  textOnly: { tail: null, email: false },
  /** Taken; the delivery report comes late, ten times. */
  slowReport: { tail: "0004", email: true },
  /** The carrier says it can't take texts: definitely not sent. */
  landline: { tail: "0001", email: true },
  /** Taken, then the connection dies before the answer: nobody knows. */
  lostAnswer: { tail: "0006", email: true },
  /** Opted out at the carrier, unknown to Selestial until it tries. */
  carrierStop: { tail: "0007", email: true },
  /** No phone. */
  emailOnly: { tail: "none", email: true },
  /** Neither. */
  nobody: { tail: "none", email: false },
} as const;
export type Reach = keyof typeof REACH;

/** What happens to a visit. */
export const SCRIPTS = ["plain", "late", "lateTwice", "lateThenArrives", "moved", "movedTwiceAtNight", "movedBack", "cancelled", "cancelledAtNight", "stopAtNight", "race"] as const;
export type Script = (typeof SCRIPTS)[number];
export type Level = "off" | "propose" | "execute_and_report" | "execute";

export type Range = [number, number];
export type Told = {
  /** Each message by what it is about, and how many times a provider took it, by channel. A range where a race decides. */
  client: Record<string, { sms?: Range; email?: Range }>;
  /** To-dos a person is left with about telling this client. */
  tasks: Range;
  /** The changes that must end told or on somebody's list, whichever way a race went. */
  must: string[];
};

const once: Range = [1, 1];
const maybe: Range = [0, 1];
const no = {};

/**
 * The expected record for one visit, in the order things happen to it.
 *
 * `night`: whether a change was made when texts wait for morning. An email doesn't wait, so whoever has one hears by email
 * at once; a phone alone hears in the morning.
 */
export function expected(script: Script, reach: Reach, level: Level, facts: { reportBeforeMorning: boolean; /** The backend checks a text whose answer was lost with the provider, by itself, and learns that it went. */ lostAnswersSettled?: boolean }): Told {
  const { tail, email } = REACH[reach];
  // What Selestial knows about texting them. A carrier's opt-out is learned on the first try, which sends nothing and tries
  // no other way; after that they are someone who takes email only.
  let learned = tail !== "0007";
  const takes = tail === null || tail === "0004" || tail === "0006";
  const phone = tail !== "none";
  const sent = (channels: "sms" | "sms,email" | "email", n: Range = once, night = false): { sms?: Range; email?: Range } => {
    if (channels === "email") return email ? { email: n } : no;
    const byEmail = channels === "sms,email" && email;
    if (night && byEmail) return { email: n };
    if (phone && !learned) {
      learned = true;
      return no;
    }
    if (takes) return { sms: n };
    // The carrier's "can't" (0001) and a known opt-out both leave email, where the notice has one and they agreed to it.
    return byEmail ? { email: n } : no;
  };
  const client: Told["client"] = {};
  const told = (rule: string, what: { sms?: Range; email?: Range }) => void (client[rule] = what);
  /** Nobody could be told, or nobody knows whether they were. */
  const unmet = (what: { sms?: Range; email?: Range }) => (!what.sms && !what.email) || (what.sms !== undefined && tail === "0006" && !facts.lostAnswersSettled);

  told("reminder_day_before", script === "race" ? sent("sms,email", maybe) : sent("sms,email"));
  const first = client.reminder_day_before!;
  // Known to have arrived before the morning: an email is delivered at once, a text unless its report is late or its answer was lost.
  const heard = first.email !== undefined || (first.sms !== undefined && (tail === null || (tail === "0004" && facts.reportBeforeMorning) || (tail === "0006" && facts.lostAnswersSettled === true)));

  if (script === "plain" || script === "late" || script === "lateTwice" || script === "lateThenArrives") {
    told("reminder_morning", heard ? no : sent("sms,email"));
    told("reminder_arrival", sent("sms"));
    told("on_the_way", script === "plain" ? sent("sms") : no);
    const acts = level === "execute" || level === "execute_and_report";
    if (script !== "plain") told("running_late", level === "off" || (script === "lateThenArrives" && !acts) ? no : sent("sms,email", script === "lateTwice" && acts ? [2, 2] : once));
    told("arrived", sent("sms"));
    told("visit_summary", sent("email"));
    // Arriving settles whatever was still open about being late.
    return { client, tasks: [0, 0], must: [] };
  }
  if (script === "moved" || script === "movedTwiceAtNight" || script === "movedBack") {
    const night = script === "movedTwiceAtNight";
    const moved = script === "moved" ? sent("sms,email") : night ? sent("sms,email", email ? [2, 2] : once, true) : sent("sms,email", [2, 2]);
    told("visit_moved", moved);
    // A new time was never reminded about, so the morning check speaks for it. Back at the old one, the old reminder stands.
    told("reminder_morning", script === "movedBack" && heard ? no : sent("sms,email"));
    told("reminder_arrival", sent("sms"));
    // Nobody could be told it had moved, and it moved back: they know the right time already, and nobody need ring them.
    if (script === "movedBack" && !moved.sms && !moved.email) return { client, tasks: [0, 0], must: [] };
    return { client, tasks: unmet(moved) ? [1, 1] : [0, 0], must: ["visit_moved"] };
  }
  if (script === "cancelled" || script === "cancelledAtNight") {
    const what = sent("sms,email", once, script === "cancelledAtNight");
    told("visit_cancelled", what);
    return { client, tasks: unmet(what) ? [1, 1] : [0, 0], must: ["visit_cancelled"] };
  }
  if (script === "stopAtNight") {
    // STOP comes while the text waits. It isn't sent, no other way is tried around it, and a person is asked.
    const what = email ? sent("sms,email", once, true) : no;
    told("visit_cancelled", what);
    return { client, tasks: unmet(what) ? [1, 1] : [0, 0], must: ["visit_cancelled"] };
  }
  // Two people, a clock and a STOP at once. Whoever is first, nothing is said twice, nothing untrue is said after the
  // cancellation, and the cancellation is told or on somebody's list.
  told("reminder_day_before", { sms: maybe, email: maybe });
  told("visit_moved", { sms: maybe, email: maybe });
  told("visit_cancelled", { sms: maybe, email: maybe });
  return { client, tasks: [0, 1], must: ["visit_cancelled"] };
}
