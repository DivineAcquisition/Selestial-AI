/**
 * Where an address Chat had before it was one place goes now. Pure, so the server can send the person on before anything is
 * drawn: a page that only says "Opening Chat…" is a page that can get stuck.
 */
import { movedPage } from "../moved-pages";
import { chatLink, isRecipient, returnPath, SELESTIAL } from "./links";

type Query = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (typeof value === "string" && value ? value : null);

/** The longest message an address may leave in the box. */
export const MAX_WORDS = 1000;

/** `/app/chats` was "All chats": the list of conversations. */
export function movedHistory(query: Query): string {
  const from = returnPath(one(query.return)), link = chatLink({ kind: "history" });
  return from ? `${link}&from=${encodeURIComponent(from)}` : link;
}

/**
 * `/app/agents/chat` with an agent, a conversation or words left to send. One that can't be opened goes to its own address,
 * which says so, and an agent's shared updates are sent on from there. Words go along for Chat to put in the box and take
 * out of the address (`draft`, hub/screens.tsx).
 */
export function movedChat(query: Query): string {
  const from = returnPath(one(query.return)), thread = one(query.thread), agent = one(query.agent), words = one(query.draft)?.trim().slice(0, MAX_WORDS);
  if (thread) return chatLink({ kind: "agent", id: thread, from });
  const link = chatLink({ kind: "new", to: isRecipient(agent) ? agent : SELESTIAL, from });
  return words ? `${link}${link.includes("?") ? "&" : "?"}draft=${encodeURIComponent(words)}` : link;
}

/**
 * Where a request for one of them, or for a page whose address changed (../moved-pages.ts), is sent. Null for any other address. The proxy asks (src/proxy.ts), because a page's own
 * `redirect()` under a layout that streams is carried out by the browser. The pages keep it for moves made inside the app.
 */
export function movedAddress(pathname: string, search: URLSearchParams): string | null {
  const path = pathname.replace(/\/$/, "");
  const query = Object.fromEntries([...new Set(search.keys())].map((key) => [key, search.getAll(key).length > 1 ? search.getAll(key) : search.get(key)!]));
  return path === "/app/chats" ? movedHistory(query) : path === "/app/agents/chat" ? movedChat(query) : movedPage(path, query);
}
