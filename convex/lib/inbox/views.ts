/**
 * Which of the Inbox's views a conversation belongs in, for one person, from facts already on the record. Pure: the
 * same facts always give the same views, so the counts on the rail and the list under them never disagree.
 */

export const VIEWS = ["needs_you", "mine", "agents", "review", "external", "snoozed", "done", "opted_out", "all"] as const;
export type View = (typeof VIEWS)[number];

export const VIEW_WORDS: Record<View, string> = {
  needs_you: "Needs you",
  mine: "Mine",
  agents: "Agents handling",
  review: "Needs review",
  external: "Answered outside Selestial",
  snoozed: "Snoozed",
  done: "Done",
  opted_out: "Opted out",
  all: "All open",
};

export type Facts = {
  owner: "agents" | "member" | "external" | "review";
  ownerIsMe: boolean;
  agentsPaused: boolean;
  lastInboundAt: number | null;
  lastOutboundAt: number | null;
  snoozedAt: number | null;
  snoozedUntil: number | null;
  doneAt: number | null;
  optedOut: boolean;
  /** Agent drafts waiting for a person's OK in this conversation. */
  drafts: number;
  /** A teammate named this person in a note they haven't read yet. */
  mentionsMe: boolean;
};

export type State = {
  done: boolean;
  snoozed: boolean;
  /** The person wrote last and nobody has answered: since when. */
  waitingSince: number | null;
};

export function stateOf(f: Facts, now: number): State {
  const inbound = f.lastInboundAt ?? 0;
  // A new text from the person reopens a conversation marked done, and wakes one that was snoozed.
  const done = f.doneAt !== null && inbound <= f.doneAt;
  const snoozed = !done && f.snoozedUntil !== null && f.snoozedUntil > now && inbound <= (f.snoozedAt ?? 0);
  const waiting = f.lastInboundAt !== null && (f.lastOutboundAt === null || f.lastInboundAt > f.lastOutboundAt);
  return { done, snoozed, waitingSince: waiting ? f.lastInboundAt : null };
}

/** Every view the conversation is in. "Needs you" is what a person has to act on now. */
export function viewsOf(f: Facts, now: number): Set<View> {
  const s = stateOf(f, now);
  const out = new Set<View>();
  if (f.optedOut) out.add("opted_out");
  if (s.done) {
    out.add("done");
    return out;
  }
  out.add("all");
  if (s.snoozed) {
    out.add("snoozed");
    return out;
  }
  if (f.ownerIsMe) out.add("mine");
  if (f.owner === "agents" && !f.agentsPaused) out.add("agents");
  if (f.owner === "review") out.add("review");
  if (f.owner === "external") out.add("external");
  const waiting = s.waitingSince !== null && !f.optedOut;
  // Agents answer their own conversations; a person is needed when nobody else will.
  const nobodyAnswers = f.owner === "review" || (f.owner === "agents" && f.agentsPaused) || f.ownerIsMe;
  if (f.drafts > 0 || f.mentionsMe || (waiting && nobodyAnswers)) out.add("needs_you");
  return out;
}

/** Counts per view, for the rail. */
export function countViews(all: Facts[], now: number): Record<View, number> {
  const counts = Object.fromEntries(VIEWS.map((v) => [v, 0])) as Record<View, number>;
  for (const f of all) for (const v of viewsOf(f, now)) counts[v] += 1;
  return counts;
}

/** "{first}" and "{company}" in a saved reply, filled in. Unknown names are left for the person to fill. */
export function fillReply(body: string, values: { first: string | null; company: string }): string {
  return body.replace(/\{(first|company)\}/gi, (whole, key: string) => {
    const value = key.toLowerCase() === "first" ? values.first : values.company;
    return value ?? whole;
  });
}

/** The people named with @ in a note, from the team's names. Longest names first, so "@Ana Souza" beats "@Ana". */
export function mentionsIn(body: string, members: { id: string; name: string }[]): string[] {
  const found = new Set<string>();
  // Words a full name has claimed are blanked, so "@Ana Souza" doesn't also tell another Ana by her first name.
  let lower = body.toLowerCase();
  const byLength = [...members].filter((m) => m.name.trim()).sort((a, b) => b.name.length - a.name.length);
  const claim = (tag: string, id: string, blank: boolean) => {
    let at = lower.indexOf(tag);
    while (at !== -1) {
      const next = lower[at + tag.length];
      if (next === undefined || !/[a-z0-9]/.test(next)) {
        found.add(id);
        if (!blank) return;
        lower = lower.slice(0, at) + " ".repeat(tag.length) + lower.slice(at + tag.length);
      }
      at = lower.indexOf(tag, at + 1);
    }
  };
  for (const member of byLength) claim(`@${member.name.trim().toLowerCase()}`, member.id, true);
  for (const member of byLength) claim(`@${member.name.trim().split(/\s+/)[0].toLowerCase()}`, member.id, false);
  return [...found];
}
