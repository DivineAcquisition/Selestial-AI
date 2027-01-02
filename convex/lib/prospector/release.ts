/**
 * Prospector's switches (docs/prospector/08-five-views.md). Each part of the five-view Prospector opens on its own, and each is
 * off until its setting names a company. Read on the server by every function that depends on one: a hidden button is never
 * the control.
 *
 *   PROSPECTOR_VIEWS       the five views (Discover, Opportunities, Accounts, Campaigns, Replies) in place of the shared Home
 *   PROSPECTOR_DIRECTORY   businesses from the shared directory (Overture Maps) in Discover
 *   PROSPECTOR_BIDS        public cleaning contracts from SAM.gov in Opportunities
 *   PROSPECTOR_WALLET      the proposed separate Prospector credits. Never on a backend with live billing
 *
 * A value is `on` for every company, or company ids separated by commas. Anything else is off.
 *
 *   PROSPECTOR_STOP        the emergency stop: `all`, or any of `directory, bids, searches, lookups, watches, outreach`. For one company, its id
 *                          after a colon: `outreach:<id>`, `all:<id>`. It only ever stops. Replies, opt-outs, receipts and reconciling go on
 *                          whatever it says.
 */
import type { Id } from "../../_generated/dataModel";
import { billingState } from "../billing/access";

type Env = Record<string, string | undefined>;

export const SWITCHES = { views: "PROSPECTOR_VIEWS", directory: "PROSPECTOR_DIRECTORY", bids: "PROSPECTOR_BIDS", wallet: "PROSPECTOR_WALLET" } as const;
export type Switch = keyof typeof SWITCHES;

export const STOPS = ["directory", "bids", "searches", "lookups", "watches", "outreach"] as const;
export type Stop = (typeof STOPS)[number];

const words = (value: string | undefined) => (value ?? "").split(",").map((part) => part.trim()).filter(Boolean);

/** Whether a switch is on for anyone at all: what a shared job (the bid feed) asks before it does anything. */
export function onForSomeone(which: Switch, env: Env = process.env): boolean {
  return words(env[SWITCHES[which]]).length > 0 && words(env[SWITCHES[which]])[0]!.toLowerCase() !== "off";
}

export function isOn(which: Switch, companyId: Id<"companies">, env: Env = process.env): boolean {
  const named = words(env[SWITCHES[which]]);
  if (!named.some((value) => value.toLowerCase() === "on" || value === companyId)) return false;
  // The proposed credits have no approved price, so a backend that takes real money can't open them whatever is set.
  if (which !== "wallet") return true;
  const billing = billingState();
  return billing.connected && billing.env !== "production";
}

/** Whether a part is stopped, for everyone or for this company. Null asks about everyone alone: what a shared job does. */
export function isStopped(what: Stop, companyId: Id<"companies"> | null, env: Env = process.env): boolean {
  return words(env.PROSPECTOR_STOP).some((value) => {
    const [part, only] = value.split(":").map((word) => word.trim());
    return (part!.toLowerCase() === "all" || part!.toLowerCase() === what) && (only === undefined || only === companyId);
  });
}

export const STOP_WORDS: Record<Stop, string> = {
  directory: "Selestial has stopped the business directory for now. Your own businesses are still here.",
  bids: "Selestial has stopped the public bid feed for now. What was already found is still here.",
  searches: "Selestial has stopped new searches for now. Nothing was charged.",
  lookups: "Selestial has stopped contact lookups for now. Nothing was charged.",
  watches: "Selestial has stopped watches for now. Nothing was charged.",
  outreach: "Selestial has stopped Prospector's outreach for now. Replies and opt-outs still work.",
};
