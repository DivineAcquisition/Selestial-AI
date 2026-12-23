/**
 * Saving a draft while someone works on it: changes go a moment after they stop, one request at a time, always on the
 * version they were made on. What hasn't been saved is kept in this browser, tried again when the connection is back,
 * and offered to a person when someone else's version came first. No React here, so all of it is tested with a clock.
 */
import type { Edit } from "../../../../convex/lib/workflows/custom/edit";
import { arrived, begin, change, failed, keep, landed, phaseOf, recover, redo, resolve, take, undo, type DraftState, type Kept, type Saved } from "./draft";

export type Arrival = Saved & { via: "person" | "ai"; by: string; mine: boolean };
export type Answer = { ok: true; version: number } | { ok: false; code: "conflict" | "refused"; words: string };
export type Shelf = { read: () => Kept | null; write: (kept: Kept | null) => void };

export const SAVE_AFTER_MS = 700;
const RETRY_MS = [3000, 6000, 12000, 30000];

export class DraftSession {
  state: DraftState;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<void> | null = null;
  private tries = 0;
  /** The server said no to it. It isn't sent again until something changes. */
  private refused = false;
  private latest: Arrival;

  constructor(
    latest: Arrival,
    private readonly send: (version: number, edits: Edit[]) => Promise<Answer>,
    private readonly shelf: Shelf,
    private readonly wordsFor: (error: unknown) => string = String,
    private locked: readonly string[] = [],
  ) {
    this.latest = latest;
    this.state = recover(latest, shelf.read(), locked);
    if (!this.state.pending.length) shelf.write(null);
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    // Something kept from last time goes once the screen is up.
    if (this.state.pending.length && !this.timer && !this.inFlight) this.later(SAVE_AFTER_MS);
    return () => void this.listeners.delete(listener);
  };
  readonly read = () => this.state;

  private put(next: DraftState) {
    if (next === this.state) return;
    this.state = next;
    this.shelf.write(keep(next, Date.now()));
    for (const listener of this.listeners) listener();
  }
  private later(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.go();
    }, ms);
  }
  private touched(next: DraftState) {
    if (next === this.state) return;
    this.refused = false;
    this.tries = 0;
    this.put(next);
    if (next.pending.length) this.later(SAVE_AFTER_MS);
  }

  /** Returns why it can't be done, or null when it was. */
  change(edits: readonly Edit[]): string | null {
    const made = change(this.state, edits, this.locked, Date.now());
    if (!made.ok) return made.problem;
    this.touched(made.state);
    return null;
  }
  undo() {
    this.touched(undo(this.state));
  }
  redo() {
    this.touched(redo(this.state));
  }
  resolve(which: "mine" | "theirs" | "both") {
    this.touched(resolve(this.state, which));
  }
  /** Puts away the note about a change made elsewhere. */
  seen() {
    if (this.state.outside) this.put({ ...this.state, outside: null });
  }

  /** The record as the page has it now: our own save coming back, or someone else's. */
  arrive(latest: Arrival, locked: readonly string[] = []) {
    this.locked = locked;
    if (latest.version >= this.latest.version) this.latest = latest;
    this.put(arrived(this.state, this.latest));
  }

  private go(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    const sent = take(this.state);
    if (!sent) return Promise.resolve();
    this.put(sent.state);
    this.inFlight = (async () => {
      let next: number | null = null;
      try {
        const answer = await this.send(sent.version, sent.edits);
        this.tries = 0;
        if (answer.ok) {
          this.put(landed(this.state, answer.version));
          if (this.state.pending.length) next = SAVE_AFTER_MS;
        } else {
          this.refused = answer.code === "refused";
          this.put(failed(this.state, answer.words));
        }
      } catch (error) {
        this.put(failed(this.state, this.wordsFor(error)));
        next = RETRY_MS[Math.min(this.tries, RETRY_MS.length - 1)];
        this.tries += 1;
      }
      // Whatever came in while this was on its way.
      this.put(arrived(this.state, this.latest));
      this.inFlight = null;
      if (next !== null && this.state.pending.length && !this.state.conflict && !this.timer) this.later(next);
    })();
    return this.inFlight;
  }

  /** Tries now: the connection is back, or someone pressed it. */
  retry() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    return this.go();
  }

  /** Saves everything now. The version that holds it all, or null when it couldn't be saved. */
  async flush(): Promise<number | null> {
    for (let i = 0; i < 6; i += 1) {
      if (this.inFlight) await this.inFlight;
      if (this.state.conflict || (this.refused && this.state.problem)) return null;
      if (!this.state.pending.length) return this.state.saved.version;
      const before = this.state.problem;
      await this.retry();
      if (this.state.problem && (before || this.state.problem)) return null;
    }
    return null;
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
  }
}

export { begin, phaseOf };
