/**
 * What a presenter scenario works with (docs/presenter/00-architecture.md). A scenario moves only through the
 * product's own doors: the presenter's own functions (as the Owner of the demo company), and the doors the
 * outside world uses (an inbound text as the texting provider delivers it, a cleaner's or a customer's link
 * page with the token the simulated message carried). It never writes a status to make a step look done.
 */
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import type { ScenarioId } from "./schema";

export type Kit = {
  /** The presenter's action context. A call to an `api` function runs as the presenter, the demo company's Owner. */
  ctx: ActionCtx;
  companyId: Id<"companies">;
  runId: Id<"presenterRuns">;
  timezone: string;
  /** The start of the company's local "today" when the run was made. */
  anchorDay: number;
  /** The demo company's simulated texting number. Inbound texts are addressed to it. */
  smsNumber: string;
  /** Names for the records the scenario made or uses, kept between steps. Set with `remember`. */
  refs: Record<string, string>;
  remember(name: string, id: string): void;
  /** A line in the scenario's log, shown in the presenter console. */
  note(words: string): void;
  /** A time on the company's clock: `days` after the anchor day, at `minute` after local midnight. */
  at(days: number, minute: number): number;
  customer(name: string): Promise<{ customerId: Id<"customers">; propertyId: Id<"properties"> }>;
  cleaner(name: string): Promise<Id<"cleaners">>;
  /**
   * A text arriving at the company's number from `from`, as the texting provider's webhook delivers it
   * (internal.inbound.telnyx). It is recorded in the demo outbox as an inbound, simulated message.
   */
  text(from: string, body: string, name?: string): Promise<void>;
  /** The newest simulated message the demo sent to this address, optionally the newest whose text matches. */
  lastSent(address: string, match?: RegExp): Promise<{ body: string; at: number } | null>;
  /**
   * The token of the newest link of this kind (the path after the origin, for example "/c/quote/") the demo
   * sent to this address, as the person would tap it. Null when none was sent.
   */
  linkToken(address: string, path: string): Promise<string | null>;
  scenario: ScenarioId;
};

export type StepWho =
  /** Something outside the company happens: Advance makes it happen through its real door. */
  | "external"
  /** An agent works: Advance only checks whether it has finished. */
  | "agent"
  /** The presenter does it in the product, as an Owner would (an approval, a decision). Advance never does it for them. */
  | "presenter";

export type Step = {
  key: string;
  title: string;
  who: StepWho;
  /** What happens, or what the presenter clicks, in a sentence or two. */
  explain: string;
  /** Where in the app to look or act. May use the scenario's refs. */
  open?: (refs: Record<string, string>) => string | null;
  /** External steps: makes the event happen. Returns what happened, for the log. */
  run?: (kit: Kit) => Promise<string>;
  /** Agent and presenter steps: whether it has happened, read from the records. */
  done?: (kit: Kit) => Promise<boolean>;
};

export type Scenario = {
  id: ScenarioId;
  title: string;
  /** One line: what the scenario shows. */
  summary: string;
  /** Which agents it shows, in the order they appear. */
  agents: readonly string[];
  /** Background records this scenario's department needs in every run (applicants, reviews, campaigns). */
  seed?: (kit: Kit) => Promise<Record<string, number>>;
  /**
   * Background that needs the agents running: called once the run is ready and its agents are unpaused (for example
   * clients' texts that Care answers as it would any other). Returns what it started, for the reset counts.
   */
  afterReady?: (kit: Kit) => Promise<Record<string, number>>;
  /** Makes the scenario's starting records, fresh. Returns what it made, for the log. */
  setup: (kit: Kit) => Promise<string>;
  steps: readonly Step[];
};

/** What a scenario's step looks like to the console: everything except the functions. */
export function describeStep(step: Step, refs: Record<string, string>) {
  return { key: step.key, title: step.title, who: step.who, explain: step.explain, open: step.open?.(refs) ?? null };
}
