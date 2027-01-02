/**
 * Whether a company's HighLevel is really ready for its agents. Three separate questions, each answered from what was
 * recorded and never from the sign-in alone: may Selestial still read it, has it read what the Owner asked for, and can
 * the agents rely on it. The setup screen, Integrations and the agents themselves (`historyGap`) all read this.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { CAPABILITY_STATES } from "./schema";

type Connection = Pick<Doc<"highlevelConnections">, "status" | "problem" | "setup" | "history" | "capabilities" | "readFrom" | "connectedAt" | "lastSuccessAt" | "failures" | "syncPartial" | "recordsRun">;

export const READINESS = ["connected", "reading_history", "matching_records", "ready", "partial_access", "needs_review", "interrupted"] as const;
export type Readiness = (typeof READINESS)[number];

export const READINESS_LABELS: Record<Readiness, string> = {
  connected: "Connected",
  reading_history: "Reading history",
  matching_records: "Matching records",
  ready: "Ready for agents",
  partial_access: "Partial access",
  needs_review: "Needs review",
  interrupted: "Sync interrupted",
};

const MINUTE = 60_000;
/** The sync runs every ten minutes. Nothing read for this long means what agents know has fallen behind. */
export const BEHIND_MS = 60 * MINUTE;

const CAPABILITY_WORDS = { messages: "messages", calls: "calls", transcripts: "call transcriptions", contacts: "contacts", opportunities: "opportunities", appointments: "appointments" } as const;

export type ReadinessView = {
  status: Readiness;
  label: string;
  /** One sentence for the Owner. */
  words: string;
  authorization: { state: "ok" | "limited" | "ended" | "checking"; words: string };
  synchronization: { state: "off" | "reading" | "matching" | "behind" | "interrupted" | "current"; words: string; read: number; from: number | null };
  agents: { state: "off" | "waiting" | "partly" | "ready"; words: string };
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const list = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** What the Owner chose that HighLevel won't give. "Unknown" isn't refused: HighLevel hasn't been asked yet. */
export function refusedAccess(connection: Pick<Connection, "capabilities" | "recordsRun" | "setup">): string[] {
  const state: Record<string, (typeof CAPABILITY_STATES)[number]> = connection.capabilities;
  return (Object.keys(CAPABILITY_WORDS) as (keyof typeof CAPABILITY_WORDS)[]).filter((key) => state[key] === "unavailable").map((key) => CAPABILITY_WORDS[key]);
}

/** `waiting`: matched clients whose notes and the rest haven't been read once. `review`: contacts a person has to match. */
export function readinessOf(connection: Connection, counts: { review: number; waiting: number }, now: number): ReadinessView {
  const on = connection.setup.activatedAt !== undefined;
  const ended = connection.status === "disconnected" || connection.status === "reconnect_required";
  const refused = refusedAccess(connection);
  const read = connection.history?.read ?? 0;
  const from = on ? connection.readFrom : null;

  const authorization: ReadinessView["authorization"] = ended
    ? { state: "ended", words: connection.problem ?? "HighLevel no longer lets Selestial in. Reconnect it." }
    : connection.status === "checking"
      ? { state: "checking", words: "Selestial is checking what HighLevel allows." }
      : refused.length
        ? { state: "limited", words: `HighLevel allows Selestial in, but not its ${list(refused)}.` }
        : { state: "ok", words: "HighLevel allows Selestial to read what you chose." };

  const history = connection.history;
  const last = connection.lastSuccessAt ?? connection.setup.activatedAt ?? connection.connectedAt;
  const behind = on && connection.status !== "checking" && now - last > BEHIND_MS;
  const broken = ended || connection.status === "needs_attention" || history?.state === "failed" || behind;
  const synchronization: ReadinessView["synchronization"] = !on
    ? { state: "off", words: "Nothing is read until you turn HighLevel on.", read, from }
    : broken
      ? { state: "interrupted", words: ended ? "Reading stopped when HighLevel ended Selestial's access." : history?.state === "failed" ? "Reading the history stopped part way. Selestial tries again by itself, and carries on from where it was." : "HighLevel hasn't answered for a while. Selestial keeps trying, and reads what it missed.", read, from }
      : history?.state === "running"
        ? { state: "reading", words: `Reading earlier conversations: ${plural(read, "message")} so far.`, read, from }
        : counts.waiting > 0
          ? { state: "matching", words: `Reading the HighLevel notes and records of ${plural(counts.waiting, "client")}.`, read, from }
          : connection.status === "checking"
            ? { state: "behind", words: "Reading waits while Selestial checks what HighLevel allows.", read, from }
          : connection.syncPartial
            ? { state: "behind", words: "Catching up on a burst of messages.", read, from }
            : { state: "current", words: read ? `Up to date, with ${plural(read, "earlier message")} read.` : "Up to date.", read, from };

  const agents: ReadinessView["agents"] = !on
    ? { state: "off", words: "Agents don't use HighLevel yet." }
    : synchronization.state === "interrupted"
      ? { state: "waiting", words: "Agents are told that recent HighLevel messages may be missing. They ask, or bring you in, before relying on them." }
      : connection.status === "checking"
        ? { state: "partly", words: "Agents use what was read before. Newer messages come once the check is done." }
      : synchronization.state === "reading" || synchronization.state === "matching"
        ? { state: "partly", words: "Agents answer new messages, and are told earlier ones are still being read. They don't guess at what was said before." }
        : refused.length || counts.review
          ? { state: "partly", words: counts.review ? `Ready, except for ${plural(counts.review, "contact")} nobody has matched to a client yet.` : `Ready, without HighLevel's ${list(refused)}.` }
          : { state: "ready", words: "Agents have everything you chose to share." };

  const checking = connection.status === "checking";
  const status: Readiness = (!on && !ended) || (checking && synchronization.state !== "interrupted")
    ? "connected"
    : synchronization.state === "interrupted"
      ? "interrupted"
      : synchronization.state === "reading"
        ? "reading_history"
        : synchronization.state === "matching"
          ? "matching_records"
          : refused.length
            ? "partial_access"
            : counts.review
              ? "needs_review"
              : "ready";
  return { status, label: READINESS_LABELS[status], words: status === "connected" && checking ? authorization.words : status === "connected" ? "HighLevel is connected, but not turned on. Review your choices below and turn it on." : status === "interrupted" && ended ? authorization.words : agents.words, authorization, synchronization, agents };
}

const day = (at: number, timezone: string) => new Date(at).toLocaleDateString("en-US", { timeZone: timezone, month: "long", day: "numeric", year: "numeric" });

/**
 * What an agent has to know before it relies on a client's HighLevel conversation, or null when nothing is missing that
 * the Owner asked for. `unfinished` is the case where a message that leans on earlier words can't be read safely yet.
 */
export function historyGap(connection: Connection, timezone: string, now: number): { unfinished: boolean; words: string } | null {
  if (connection.setup.activatedAt === undefined) return connection.status === "disconnected" ? null : { unfinished: false, words: "The company's HighLevel is connected but not turned on, so nothing said there is included." };
  if (connection.status === "disconnected" || connection.status === "reconnect_required") return { unfinished: true, words: "HighLevel's access ended, so what was said there lately isn't included." };
  const last = connection.lastSuccessAt ?? connection.setup.activatedAt;
  if (connection.history?.state === "failed") return { unfinished: true, words: "Reading HighLevel's earlier conversations stopped part way, so some of what was said before isn't included." };
  if (connection.history?.state === "running") return { unfinished: true, words: "HighLevel's earlier conversations are still being read, so some of what was said before isn't included yet." };
  if (now - last > BEHIND_MS) return { unfinished: true, words: "HighLevel hasn't answered for a while, so its latest messages may be missing." };
  const from = connection.readFrom;
  return { unfinished: false, words: `What was said in HighLevel before ${day(from, timezone)} isn't included: that is as far back as the Owner chose to read.` };
}

/** The most matched clients counted as still to be read. Past it, the number only says "at least". */
const WAITING = 500;

/** How ready this connection really is, counted from what has been read. Also shown on Integrations. */
export async function readinessFor(ctx: QueryCtx | MutationCtx, connection: Doc<"highlevelConnections">, review?: number) {
  const now = Date.now();
  const inReview = review ?? (await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", connection.companyId).eq("state", "review")).take(100)).length;
  const due = connection.setup.records && connection.setup.activatedAt !== undefined ? await ctx.db.query("highlevelContacts").withIndex("by_connection_records_due", (q) => q.eq("connectionId", connection._id).gt("recordsDueAt", 0).lte("recordsDueAt", now)).take(WAITING) : [];
  return readinessOf(connection, { review: inReview, waiting: due.filter((row) => row.recordsReadAt === undefined).length }, now);
}
