/**
 * Words for Sales follow-ups, kept apart from the code that plans and sends them so the Playbook screen
 * can show the same stop conditions the backend enforces (`dueProblem` in agentFollowUps.ts) without
 * loading server code. Change a condition here only together with `dueProblem`.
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
