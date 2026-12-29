/**
 * The calendar's one state, read by every control on the page. The day a customer is looking at is kept apart from the
 * time that is reserved: looking at another day never moves the booking, and never lets it go. Only an answer from the
 * server to the latest press changes what is said to be chosen.
 *
 * Pure, so what each control may do can be checked without a browser (schedule-state.test.ts).
 */
export type Reserved = { date: string; startsAt: number };

export type PickState = {
  /** The day on screen. */
  date: string | null;
  /** The time being asked for, while the server hasn't answered. */
  asking: number | null;
  /** Counts presses, so an answer to an older one is ignored. */
  press: number;
  error: string | null;
};

export type PickEvent =
  | { type: "day"; date: string }
  | { type: "ask"; startsAt: number }
  | { type: "answer"; press: number; ok: boolean; why?: string }
  | { type: "need"; why: string };

export const openOn = (reserved: Reserved | null): PickState => ({ date: reserved?.date ?? null, asking: null, press: 0, error: null });

export function pickReducer(state: PickState, event: PickEvent): PickState {
  switch (event.type) {
    case "day":
      return { ...state, date: event.date, error: null };
    case "ask":
      // One press at a time: a second one while the first is on its way changes nothing.
      return state.asking !== null ? state : { ...state, asking: event.startsAt, press: state.press + 1, error: null };
    case "answer":
      return event.press !== state.press ? state : { ...state, asking: null, error: event.ok ? null : (event.why ?? "That time can't be held. Please choose another.") };
    case "need":
      return { ...state, error: event.why };
  }
}

const dayWords = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/** What is still missing before anything may continue, in words, or null when the day on screen is the day reserved. */
export function stillNeeded(state: PickState, reserved: Reserved | null, expired: boolean): string | null {
  if (state.asking !== null) return "Reserving your time. One moment.";
  if (!state.date) return "Choose a date and an arrival time.";
  if (!reserved || reserved.date !== state.date) return `Choose an arrival time for ${dayWords(state.date)}.`;
  if (expired) return "Your held time ended. Choose an arrival time again.";
  return null;
}
