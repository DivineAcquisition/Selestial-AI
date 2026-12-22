/**
 * The draft as one screen holds it: what the server has, what was changed here since, and undo. Every change is the
 * same small operation AI and the server use (convex/lib/workflows/custom/edit.ts), applied here at once and sent a
 * moment later, naming the version it was made on. The server refuses a change made on an older version, so nobody's
 * work is written over without being asked. Pure: the hook (components/app/workflows/studio/use-draft.ts) does the
 * timing, the sending and the storing.
 */
import { applyEdits, type Draft, type Edit } from "../../../../convex/lib/workflows/custom/edit";
import { definitionKey } from "../../../../convex/lib/workflows/custom/types";

export type Saved = { version: number; draft: Draft };
export type Outside = { before: Draft; after: Draft; via: "person" | "ai"; by: string; mine: boolean };
export type DraftState = {
  saved: Saved;
  /** Made here and not yet on the server, oldest first. The first `sending` of them are on their way. */
  pending: Edit[];
  sending: number;
  /** What the screen shows: the saved draft with every pending change on it. */
  now: Draft;
  past: Draft[];
  future: Draft[];
  /** Typing in one field is one step of undo. */
  typing: { key: string; at: number } | null;
  /** Someone else's newer version, met while something here wasn't saved. */
  conflict: (Saved & { via: "person" | "ai"; by: string }) | null;
  /** Why the last save didn't go, in words. It is tried again. */
  problem: string | null;
  /** The last change made elsewhere (AI in the chat, a teammate, another tab), to show and to undo. */
  outside: Outside | null;
};

const HISTORY = 60;
/** The most operations the server takes at once (workflowStudio.edit). */
export const BATCH = 60;
const TYPING_MS = 1200;

export const sameDraft = (a: Draft, b: Draft) => a.name === b.name && definitionKey(a.definition) === definitionKey(b.definition);

export const begin = (saved: Saved): DraftState => ({ saved, pending: [], sending: 0, now: saved.draft, past: [], future: [], typing: null, conflict: null, problem: null, outside: null });

export type Phase = "saved" | "unsaved" | "saving" | "conflict" | "error";
export const phaseOf = (state: DraftState): Phase => (state.conflict ? "conflict" : state.problem ? "error" : state.sending ? "saving" : state.pending.length ? "unsaved" : "saved");

/** What a change is a continuation of, so a word typed letter by letter is one change and one undo. */
function typingKey(edits: readonly Edit[]): string | null {
  if (edits.length !== 1) return null;
  const [edit] = edits;
  if (edit.op === "rename") return "rename";
  if (edit.op === "edit_step") return `${edit.stepId}:${Object.keys(edit).filter((key) => key !== "op" && key !== "stepId").sort().join()}`;
  if (edit.op === "settings") return `settings:${Object.keys(edit).filter((key) => key !== "op").sort().join()}`;
  return edit.op === "set_trigger" ? `trigger:${edit.key}` : null;
}

export type Changed = { ok: true; state: DraftState } | { ok: false; problem: string };

/** Makes a change here. One the draft can't take is refused with why, and nothing changes. */
export function change(state: DraftState, edits: readonly Edit[], locked: readonly string[], at: number): Changed {
  if (state.conflict) return { ok: false, problem: "Choose which version to keep first." };
  const made = applyEdits(state.now, edits, locked);
  if (!made.ok) return { ok: false, problem: made.problem };
  if (sameDraft(state.now, made.draft)) return { ok: true, state };
  const key = typingKey(edits);
  const goesOn = key !== null && state.typing?.key === key && at - state.typing.at < TYPING_MS;
  // The latest value of the field replaces the one before it, unless that one has already gone.
  const replaces = goesOn && state.pending.length > state.sending && typingKey([state.pending[state.pending.length - 1]]) === key;
  return {
    ok: true,
    state: {
      ...state,
      now: made.draft,
      pending: [...(replaces ? state.pending.slice(0, -1) : state.pending), ...edits],
      past: goesOn ? state.past : [...state.past, state.now].slice(-HISTORY),
      future: [],
      typing: key ? { key, at } : null,
      outside: null,
    },
  };
}

const toBecome = (from: Draft, to: Draft): Edit[] => [
  ...(from.name === to.name ? [] : [{ op: "rename", name: to.name } as Edit]),
  ...(definitionKey(from.definition) === definitionKey(to.definition) ? [] : [{ op: "replace", definition: to.definition } as Edit]),
];

export function undo(state: DraftState): DraftState {
  const back = state.past[state.past.length - 1];
  if (!back || state.conflict) return state;
  return { ...state, now: back, pending: [...state.pending, ...toBecome(state.now, back)], past: state.past.slice(0, -1), future: [state.now, ...state.future].slice(0, HISTORY), typing: null, outside: null };
}

export function redo(state: DraftState): DraftState {
  const [next, ...rest] = state.future;
  if (!next || state.conflict) return state;
  return { ...state, now: next, pending: [...state.pending, ...toBecome(state.now, next)], past: [...state.past, state.now].slice(-HISTORY), future: rest, typing: null, outside: null };
}

/** What to send now, or null when there is nothing, something is already on its way, or a person has to choose first. */
export function take(state: DraftState): { state: DraftState; version: number; edits: Edit[] } | null {
  if (state.conflict || state.sending || !state.pending.length) return null;
  // A long list becomes the draft it ends in. The server checks it the same way.
  const edits = state.pending.length > BATCH ? toBecome(state.saved.draft, state.now) : state.pending;
  if (!edits.length) return null;
  return { state: { ...state, pending: edits, sending: edits.length, problem: null, typing: null }, version: state.saved.version, edits };
}

/** It is saved, as `version`. Changes made while it was on its way are still to go. */
export function landed(state: DraftState, version: number): DraftState {
  const made = applyEdits(state.saved.draft, state.pending.slice(0, state.sending));
  return { ...state, saved: { version, draft: made.ok ? made.draft : state.now }, pending: state.pending.slice(state.sending), sending: 0, problem: null };
}

/** It didn't go. Everything here is kept, to try again. */
export const failed = (state: DraftState, problem: string): DraftState => ({ ...state, sending: 0, problem });

type Arrival = Saved & { via: "person" | "ai"; by: string; mine: boolean };

/** The server has a version this screen hasn't seen. With nothing unsaved here it is shown; otherwise a person chooses. */
export function arrived(state: DraftState, latest: Arrival): DraftState {
  if (state.sending || latest.version <= state.saved.version) return state;
  if (sameDraft(latest.draft, state.now)) return { ...state, saved: latest, pending: [], conflict: null, problem: null };
  if (state.pending.length || state.conflict) return { ...state, conflict: latest };
  return {
    ...state,
    saved: latest,
    now: latest.draft,
    past: [...state.past, state.now].slice(-HISTORY),
    future: [],
    typing: null,
    problem: null,
    outside: { before: state.now, after: latest.draft, via: latest.via, by: latest.by, mine: latest.mine },
  };
}

/** Both, when what was changed here still fits on top of theirs. Null when it doesn't. */
export function bothOf(state: DraftState): Draft | null {
  if (!state.conflict) return null;
  const made = applyEdits(state.conflict.draft, state.pending);
  return made.ok ? made.draft : null;
}

export function resolve(state: DraftState, keep: "mine" | "theirs" | "both"): DraftState {
  const theirs = state.conflict;
  if (!theirs) return state;
  const saved: Saved = { version: theirs.version, draft: theirs.draft };
  const now = keep === "theirs" ? theirs.draft : keep === "mine" ? state.now : bothOf(state);
  if (!now) return state;
  return { ...state, saved, now, pending: toBecome(theirs.draft, now), sending: 0, past: [...state.past, state.now].slice(-HISTORY), future: [], typing: null, conflict: null, problem: null };
}

/** What this browser keeps until it is saved, so a closed tab or a lost connection loses nothing. */
export type Kept = { version: number; edits: Edit[]; at: number };
export const keep = (state: DraftState, at: number): Kept | null => (state.pending.length ? { version: state.saved.version, edits: state.pending, at } : null);

/** Puts unsaved changes back. On a newer version than they were made on, a person chooses, as in any other conflict. */
export function recover(latest: Arrival, kept: Kept | null, locked: readonly string[] = []): DraftState {
  const fresh = begin(latest);
  if (!kept?.edits.length) return fresh;
  const made = applyEdits(latest.draft, kept.edits, locked);
  if (!made.ok || sameDraft(made.draft, latest.draft)) return fresh;
  const state: DraftState = { ...fresh, now: made.draft, pending: kept.edits, past: [latest.draft] };
  return kept.version === latest.version ? state : { ...state, conflict: latest };
}
