/**
 * Every address in Chat, in one place, for the server (links in tool results) and the app (src/lib/app/chat/links.ts).
 * Pure: no database and no React.
 *
 *   /app/chat                       a new conversation; `to` names the recipient, Selestial AI when it is absent
 *   /app/chat/<id>                  one conversation with Selestial AI (these addresses predate the rest and never change)
 *   /app/chat/agent/<id>            one private conversation with an agent
 *   /app/chat/updates/<agent>       what an agent posted on its own, shared with the people who may use it
 *
 * An address never carries words a person typed. It may carry which records a new message is about and the page to go
 * back to; both are checked again when they are read, and opening any of these addresses sends nothing.
 */
import { AGENTS, type Agent } from "../statuses";

export const CHAT_ROOT = "/app/chat";
export const SELESTIAL = "selestial";
/** Who a conversation is with: Selestial AI, or one agent. */
export type Recipient = typeof SELESTIAL | Agent;

export const isAgent = (value: unknown): value is Agent => typeof value === "string" && (AGENTS as readonly string[]).includes(value);
export const isRecipient = (value: unknown): value is Recipient => value === SELESTIAL || isAgent(value);

export const ABOUT_TABLES = ["customers", "properties", "cleaners", "jobs", "tasks", "applications", "hiringNeeds", "chatArtifacts", "invoices", "salesOpportunities"] as const;
export type AboutTable = (typeof ABOUT_TABLES)[number];
/** A record a message is about. Only its table and id: the name comes from the record, for someone who may read it. */
export type AboutRef = { table: AboutTable; id: string };
export const MAX_ABOUT = 5;

const RECORD_ID = /^[a-z0-9]{8,64}$/i;

export type ChatTarget =
  | { kind: "new"; to?: Recipient; about?: readonly AboutRef[]; from?: string | null }
  | { kind: "general"; id: string; from?: string | null }
  | { kind: "agent"; id: string; from?: string | null }
  | { kind: "updates"; agent: Agent; from?: string | null }
  /** The list of conversations, narrowed to one recipient when asked. */
  | { kind: "history"; to?: Recipient };

/** A page inside the app to go back to, or null for anything that is not one. */
export function returnPath(value: string | null | undefined): string | null {
  if (!value || value.length > 300 || /[\\\s\u0000-\u001f]/.test(value) || value.includes("/..")) return null;
  return value === "/app" || value.startsWith("/app/") || value.startsWith("/app?") ? value : null;
}

export function parseAbout(values: readonly string[]): AboutRef[] {
  const out: AboutRef[] = [];
  for (const value of values) {
    const [table, id, extra] = value.split(":");
    if (extra !== undefined || !id || !RECORD_ID.test(id) || !(ABOUT_TABLES as readonly string[]).includes(table)) continue;
    if (out.some((ref) => ref.table === table && ref.id === id)) continue;
    out.push({ table: table as AboutTable, id });
    if (out.length === MAX_ABOUT) break;
  }
  return out;
}

export function chatLink(target: ChatTarget): string {
  const query = new URLSearchParams();
  const from = "from" in target ? returnPath(target.from) : null;
  let path = CHAT_ROOT;
  if (target.kind === "new") {
    if (target.to && target.to !== SELESTIAL) query.set("to", target.to);
    for (const ref of (target.about ?? []).slice(0, MAX_ABOUT)) query.append("about", `${ref.table}:${ref.id}`);
  } else if (target.kind === "history") {
    query.set("view", "history");
    if (target.to) query.set("with", target.to);
  } else if (target.kind === "general") path = `${CHAT_ROOT}/${encodeURIComponent(target.id)}`;
  else if (target.kind === "agent") path = `${CHAT_ROOT}/agent/${encodeURIComponent(target.id)}`;
  else path = `${CHAT_ROOT}/updates/${target.agent}`;
  if (from) query.set("from", from);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

/** Any page of Chat, including the addresses it had before. */
export function isChatPath(pathname: string): boolean {
  return pathname === CHAT_ROOT || pathname.startsWith(`${CHAT_ROOT}/`) || pathname === "/app/chats" || pathname === "/app/agents/chat";
}
