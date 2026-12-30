/** Contractor pay over Stripe Connect, in words: every reason it can't run or stopped, and the next safe thing to do. */
import type { Words } from "./achWords";
import type { PlatformProblem } from "./stripeConnectPay";

export const PLATFORM_WORDS: Record<PlatformProblem, Words> = {
  not_open: { words: "Bank transfers aren't open for your company yet.", next: "Pay your team the way you do now and record it here." },
  not_configured: { words: "Bank transfers aren't available yet.", next: "Pay your team the way you do now and record it here." },
  bad_key: { words: "Bank transfers aren't set up correctly on Selestial's side.", next: "Selestial has to fix this. Pay your team the way you do now meanwhile." },
  shared_key: { words: "Bank transfers aren't set up correctly on Selestial's side.", next: "Selestial has to fix this. Pay your team the way you do now meanwhile." },
  wrong_deployment: { words: "Bank transfers aren't set up correctly on Selestial's side.", next: "Selestial has to fix this. Pay your team the way you do now meanwhile." },
  sending_off: { words: "Bank transfers are turned off right now.", next: "Nothing can be charged or sent. Pay your team the way you do now and record it here." },
};

/** A company's own Stripe account, that its contractors are paid from. */
export const OWN_WORDS: Record<string, Words> = {
  own_none: { words: "Your company's Stripe account isn't connected.", next: "Connect it in Bank transfers." },
  own_checking: { words: "Stripe is being asked about your account.", next: "This takes a few seconds." },
  own_mode: { words: "Your Stripe account was connected in test mode.", next: "Connect it again with your live key." },
  key_refused: { words: "Stripe doesn't accept your key any more.", next: "Make a new restricted key in Stripe and paste it in Bank transfers." },
  key_permissions: { words: "Your key can't do everything this needs.", next: "In Stripe, edit the key: Accounts, Account Links and Transfers set to Write, and Balance set to Read. Then check again." },
  connect_off: { words: "Connect isn't turned on in your Stripe account.", next: "In Stripe, open Connect and finish Get started. Stripe can take up to 2 days. Then check again." },
  connect_profile: { words: "Stripe wants you to finish your Connect setup.", next: "In Stripe, open Settings, Connect, Platform profile and accept the responsibilities shown. Then check again." },
  own_unreachable: { words: "Stripe couldn't be reached.", next: "Check again in a few minutes. Nothing was sent." },
};
export const BANK_WORDS: Record<string, Words> = {
  bank_none: { words: "No company bank is connected.", next: "Connect the bank your team is paid from." },
  bank_not_finished: { words: "Connecting your bank wasn't finished.", next: "Connect it again when you're ready." },
  bank_personal: { words: "That is a personal bank account.", next: "Connect a business account in your company's name." },
  bank_mode: { words: "Your bank was connected in test mode.", next: "Connect it again for real pay." },
  unreachable: { words: "Stripe couldn't be reached.", next: "Try again in a few minutes. Nothing was charged." },
  bank_problem: { words: "Your bank can't be charged.", next: "Connect it again, or use a different business account." },
  bank_owed: { words: "Your bank took back the money for an earlier pay run after your contractors were paid.", next: "Contact Selestial Support to settle it. Your contractors keep their pay, and no new run can start until it's settled." },
};
export const bankWords = (code: string | null | undefined): Words => (code ? BANK_WORDS[code] : undefined) ?? BANK_WORDS.bank_problem;

export const PAYEE_WORDS: Record<string, Words> = {
  not_contractor: { words: "Not an independent contractor.", next: "Employees are paid through payroll. Supplier workers are paid through their company." },
  payee_none: { words: "Hasn't set up their payout account.", next: "They do it from Pay on their own Selestial link." },
  payee_unfinished: { words: "Started setting up their payout account.", next: "They finish it from Pay on their own Selestial link." },
  payee_restricted: { words: "Stripe needs something else from them first.", next: "They open Pay on their own Selestial link and finish what Stripe asks for." },
  payee_rejected: { words: "Stripe can't pay this person.", next: "Pay them another way." },
  payee_mismatch: { words: "Their payout account doesn't match them.", next: "Contact Selestial Support. Nothing is sent to it." },
  payee_mode: { words: "Their payout account was set up in test mode.", next: "They set it up again for real pay." },
  payee_moved: { words: "Their payout account belongs to a Stripe account you no longer use.", next: "They set it up again from Pay on their own Selestial link." },
  payee_changed: { words: "Their payout account changed after you approved.", next: "Review the run again." },
};
/** Whether the contractor can put it right themselves on Stripe's page. Someone Stripe refused can't, so they're never sent the link again. */
export const payeeCanFinish = (code: string | undefined) => code !== "payee_rejected" && code !== "payee_mismatch";
export const payeeWords = (code: string): Words => PAYEE_WORDS[code] ?? { words: "Stripe can't confirm their payout account.", next: "Check again in a few minutes." };

/** Why a company's bank didn't pay a run, from Stripe's code. Never Stripe's own text. */
const BOUNCE_WORDS: Record<string, string> = {
  insufficient_funds: "There wasn't enough money in the account",
  account_closed: "The account is closed",
  no_account: "The bank couldn't find the account",
  bank_account_restricted: "The bank restricted the account",
  debit_not_authorized: "The bank says the charge wasn't authorized",
  disputed: "Your bank took the money back",
};
export const bounceWords = (reason: string): string => BOUNCE_WORDS[reason] ?? "Your bank refused the charge";
/** After these the same bank won't work again, so it has to be connected again. Too little money is only for that day. */
export const bankIsStopped = (reason: string): boolean => reason !== "insufficient_funds";
