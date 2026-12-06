/**
 * The demonstration's state, as a pure reducer so its controls can be tested without a browser.
 *
 * `cursor` counts finished steps: 0 means nothing has happened yet, `total` means the scenario is complete.
 * The step at `cursor` is the one in progress. The page is first drawn complete (cursor = total), so the
 * whole example reads without animation or JavaScript; playing starts it from the beginning.
 */
import type { ScenarioStep, StepKind } from "./scenarios";

export type DemoState = { scenario: number; cursor: number; playing: boolean };

export type DemoAction =
  | { type: "select"; scenario: number; autoplay: boolean }
  | { type: "play" }
  | { type: "pause" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "replay"; autoplay: boolean }
  /** The timer's step forward. Ignored unless playing; stops at the end. */
  | { type: "tick" };

export function initialDemoState(totals: readonly number[], scenario = 0): DemoState {
  return { scenario, cursor: totals[scenario] ?? 0, playing: false };
}

export function demoReducer(totals: readonly number[]) {
  return (state: DemoState, action: DemoAction): DemoState => {
    const total = totals[state.scenario] ?? 0;
    switch (action.type) {
      case "select": {
        if (action.scenario < 0 || action.scenario >= totals.length) return state;
        return action.autoplay ? { scenario: action.scenario, cursor: 0, playing: true } : { scenario: action.scenario, cursor: totals[action.scenario], playing: false };
      }
      case "play":
        return { ...state, cursor: state.cursor >= total ? 0 : state.cursor, playing: true };
      case "pause":
        return state.playing ? { ...state, playing: false } : state;
      case "next":
        return { ...state, cursor: Math.min(total, state.cursor + 1), playing: false };
      case "previous":
        return { ...state, cursor: Math.max(0, state.cursor - 1), playing: false };
      case "replay":
        return { ...state, cursor: action.autoplay ? 0 : total, playing: action.autoplay };
      case "tick": {
        if (!state.playing) return state;
        const cursor = Math.min(total, state.cursor + 1);
        return { ...state, cursor, playing: cursor < total };
      }
    }
  };
}

export type StepStatus = "done" | "working" | "waiting" | "owner" | "pending";

/** What a step shows, from where the cursor is. */
export function stepStatus(index: number, cursor: number, kind: StepKind = "action"): StepStatus {
  if (index < cursor) return "done";
  if (index > cursor) return "pending";
  if (kind === "owner") return "owner";
  if (kind === "wait") return "waiting";
  return "working";
}

/** How long the timer waits on a step before moving on. People need longer to read a decision. */
export function stepDelay(step: ScenarioStep | undefined): number {
  if (!step) return 1600;
  if (step.kind === "owner") return 3000;
  if (step.kind === "wait") return 2200;
  return 1700;
}
