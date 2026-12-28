/** What every piece of a launch is given, and what it answers with. */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import type { MemberAccess } from "../../builders";
import type { ItemState } from "../checklist";
import type { LaunchFacts } from "../facts";
import type { Decisions, ItemLink, Undo } from "../schema";

export type Access = MutationCtx & MemberAccess;
export type Item = Doc<"launchItems">;
export type Env = {
  /** Writes in the name of the Owner who approved, checked again just before this step. */
  ctx: Access;
  company: Doc<"companies">;
  launch: Doc<"launches">;
  item: Item;
  /** Exactly what was approved, never the screen's newer unsaved choices. */
  d: Decisions;
  f: LaunchFacts;
  seen: Record<string, string>;
  now: number;
  /** The Owner pressed "try again" on this one. Only then is something that failed sent or drawn once more. */
  retrying: boolean;
  other: (key: string) => Promise<Item | null>;
};
export type Outcome = {
  state: ItemState;
  words: string;
  how?: "created" | "reused" | "changed";
  ref?: { table: string; id: string };
  links?: ItemLink[];
  facts?: { label: string; value: string }[];
  live?: Item["live"];
  blocker?: Item["blocker"];
  undo?: Undo[];
  watch?: Item["watch"];
  /** Look again after this long. */
  againMs?: number;
  /** What the owner's log says happened. Left out when nothing did. */
  log?: { what: Doc<"launchLog">["what"]; words: string };
};

export const REVIEW = "/app/setup/launch?edit=1";
export const needsYou = (words: string, label = "Open the review", href = REVIEW, extra: Partial<Outcome> = {}): Outcome => ({ state: "needs_you", words, blocker: { words, who: "owner", action: { label, href } }, ...extra });
export const waitingOn = (who: "selestial" | "provider", words: string, extra: Partial<Outcome> = {}): Outcome => ({ state: "waiting", words, blocker: { words, who }, ...extra });
export const notOnPlan = (words: string): Outcome => ({ state: "not_on_plan", words, blocker: { words, who: "owner", action: { label: "See plans", href: "/app/settings/billing" } } });
export const keptPrivate = (words: string): Outcome => ({ state: "private", words });
