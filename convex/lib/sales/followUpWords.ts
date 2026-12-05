/**
 * The words for Sales's follow-up reminders: what each kind is called and what ends it early. Kept free of server
 * imports so the Playbook screen shows exactly the stop conditions the server enforces (`dueProblem` in
 * agentFollowUps.ts) without copying them.
 */
import type { FollowUpPurpose } from "./agentSchema";

export const PURPOSE_WORDS: Record<FollowUpPurpose, string> = {
  missing_info: "Missing details",
  quote: "Quote follow-up",
  requested_date: "Customer asked to be contacted",
  agreement: "Agreement reminder",
  deposit: "Deposit reminder",
  deferred: "Deferred opportunity",
};

/** What ends each kind of reminder early, for the screens. The code that enforces them is `dueProblem`. */
export const STOP_CONDITIONS: Record<FollowUpPurpose, string[]> = {
  missing_info: ["The customer replies", "The customer declines or opts out", "A person takes over", "The details arrive another way"],
  quote: ["The customer replies, accepts or declines", "The quote is revised, withdrawn or expires", "The customer opts out", "A person takes over"],
  requested_date: ["The customer replies first", "The customer opts out", "A person takes over", "The opportunity is closed"],
  agreement: ["The agreement is signed", "The customer replies", "The booking is confirmed or the opportunity closed", "A person takes over"],
  deposit: ["The deposit is paid", "The customer replies", "The booking is confirmed or the opportunity closed", "A person takes over"],
  deferred: ["The customer replies first", "The customer opts out", "A person takes over", "The opportunity is closed"],
};
