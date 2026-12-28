/**
 * What a person has written and not sent, by conversation. It lives in memory for as long as they are signed in to one
 * company (chat-context.tsx makes one store per person and company), so it is still there after going to another page or
 * another agent, never follows them to another company, and is never put in an address or kept in the browser's storage.
 *
 * An upload or a send that is still going when the person moves on finishes into the store, not into a screen that is gone.
 */
import type { AboutRef, Recipient } from "./links";
import { newClientKey } from "./session";

export type Upload = { id: string; name: string; /** A local preview of a picture. */ preview: string | null; storageId: string | null; error: string | null };
export type Picked = AboutRef & { label: string };
export type Draft = {
  text: string;
  uploads: Upload[];
  /** Records the person added themselves. Records a page offered are in the address. */
  picked: Picked[];
  /** Tell the recipient which page the person came from. */
  includePage: boolean;
  deep: boolean;
  /** The model for a new conversation with Selestial AI; an existing one keeps its own. */
  model: string | null;
  sending: boolean;
  error: string | null;
  /** The key of the message being sent. The same message tried again keeps it, so it is only ever carried out once. */
  attempt: { seed: string; key: string } | null;
};

const EMPTY: Draft = { text: "", uploads: [], picked: [], includePage: true, deep: false, model: null, sending: false, error: null, attempt: null };

/** A new conversation has one place per recipient, so changing who it is for never mixes two people's files. */
export const newSlot = (to: Recipient) => `new:${to}`;
export const threadSlot = (kind: "general" | "agent", id: string) => `${kind}:${id}`;

export class DraftStore {
  private drafts = new Map<string, Draft>();
  private listeners = new Set<() => void>();
  /** Where each conversation was scrolled to: pixels from the top, or the end. */
  readonly scroll = new Map<string, number | "end">();
  /** What a page called itself when the person left it for Chat ("Calendar, week of Dec 8"), by its path. */
  readonly pages = new Map<string, string>();

  get = (slot: string): Draft => this.drafts.get(slot) ?? EMPTY;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  update(slot: string, change: Partial<Draft> | ((draft: Draft) => Partial<Draft>)) {
    const before = this.get(slot);
    this.drafts.set(slot, { ...before, ...(typeof change === "function" ? change(before) : change) });
    this.tell();
  }
  /** Puts words in the box without losing what is already there. */
  suggest(slot: string, text: string) {
    this.update(slot, (draft) => ({ text: draft.text.trim() && draft.text.trim() !== text.trim() ? `${draft.text.trimEnd()}\n\n${text}` : text, error: null }));
  }
  /**
   * Chosen a different recipient for a message not sent yet: the words go with them, unless the new recipient already has
   * words of their own. Files stay where they were uploaded, since each kind of conversation checks and keeps its own.
   */
  readdress(from: string, to: string) {
    const words = this.get(from).text;
    if (from === to || !words.trim() || this.get(to).text.trim() || this.get(from).sending) return;
    this.update(from, { text: "", attempt: null });
    this.update(to, { text: words });
  }
  /** The key for sending exactly this. Anything changed is a new message with a new key. */
  keyFor(slot: string, seed: string): string {
    const kept = this.get(slot).attempt;
    if (kept?.seed === seed) return kept.key;
    const key = newClientKey();
    this.update(slot, { attempt: { seed, key } });
    return key;
  }
  sent(slot: string) {
    for (const upload of this.get(slot).uploads) if (upload.preview) URL.revokeObjectURL(upload.preview);
    this.drafts.delete(slot);
    this.tell();
  }
  /** Words or files waiting to be sent. */
  waiting(slot: string): boolean {
    const draft = this.get(slot);
    return Boolean(draft.text.trim() || draft.uploads.length);
  }
  private tell() {
    for (const listener of this.listeners) listener();
  }
}
