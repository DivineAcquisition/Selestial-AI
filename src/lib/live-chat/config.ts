/**
 * Live chat with Selestial's team, carried by Crisp (docs/support/01-live-chat.md). Shared by the workspace and the
 * page Crisp runs in (/chat-frame).
 */
import { internalBuild } from "@/lib/app/internal-build";

export const CHAT_FRAME_PATH = "/chat-frame";
/** Marks messages between the workspace and the chat page, so neither acts on anything else. */
export const CHANNEL = "selestial.live-chat";
/** Whose conversation this browser last held ("<company>:<member>"). Another person's is cleared before Crisp loads. */
export const PERSON_KEY = "selestial.live-chat.person";

const WEBSITE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Crisp's id for Selestial's inbox, or null: then there is no live chat anywhere. Never on the demo or the sandbox. */
export function crispWebsiteId(value: string | undefined = process.env.NEXT_PUBLIC_CRISP_WEBSITE_ID, internal: string | null = internalBuild()): string | null {
  const id = value?.trim() ?? "";
  return internal === null && WEBSITE_ID.test(id) ? id : null;
}

/** What the workspace tells the chat page. */
export type ToFrame = { type: "start"; websiteId: string; key: string; person: string; name: string; email: string; company: string; dark: boolean } | { type: "open" } | { type: "close" };
/** What the chat page tells the workspace. */
export type FromFrame = { type: "ready" } | { type: "loaded" } | { type: "closed" } | { type: "failed" } | { type: "unread"; count: number };

const FROM_FRAME = new Set(["ready", "loaded", "closed", "failed", "unread"]);

/** A message from the chat page, or null for anything else that reaches the window. */
export function fromFrame(data: unknown): FromFrame | null {
  if (typeof data !== "object" || data === null) return null;
  const message = data as { channel?: unknown; type?: unknown; count?: unknown };
  if (message.channel !== CHANNEL || typeof message.type !== "string" || !FROM_FRAME.has(message.type)) return null;
  if (message.type !== "unread") return { type: message.type } as FromFrame;
  const count = Number(message.count);
  return { type: "unread", count: Number.isInteger(count) && count > 0 ? Math.min(count, 99) : 0 };
}

/** Takes the conversation off this browser, at sign-out. Crisp keeps it, and it comes back when they sign in again. */
export function forgetLiveChat(win: Window = window) {
  try {
    const store = win.localStorage;
    for (const name of Object.keys(store)) if (name.startsWith("crisp-client") || name === PERSON_KEY) store.removeItem(name);
  } catch {
    // Storage this browser won't open holds nothing either.
  }
  for (const pair of win.document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (!name.startsWith("crisp-client")) continue;
    const expired = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    win.document.cookie = expired;
    win.document.cookie = `${expired}; domain=${win.location.hostname}`;
  }
}
