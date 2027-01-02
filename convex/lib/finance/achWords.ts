/** Company-funded ACH, in words: every code the setup, a run or a transfer can stop on, and the next safe thing to do. */
import { BANK_WORDS, bankIsStopped, bounceWords, OWN_WORDS, PAYEE_WORDS } from "./connectWords";
import type { ConfigProblem } from "./stripeAch";

export type Words = { words: string; next: string };

export const SETUP_WORDS: Record<ConfigProblem, Words> = {
  not_configured: { words: "Your company's payout account isn't connected yet.", next: "Open your own Stripe account with Global Payouts, then ask Selestial Support to connect it. Never send an API key or bank number in a message." },
  unreadable: { words: "The payout account setup can't be read.", next: "Ask Selestial Support to correct it." },
  wrong_company: { words: "The payout account setup is for a different company.", next: "Ask Selestial Support to correct it. Nothing can be sent." },
  wrong_deployment: { words: "The payout account setup is for a different Selestial environment.", next: "Ask Selestial Support to correct it. Nothing can be sent." },
  bad_mode: { words: "The payout account setup doesn't say whether it is a sandbox or a real account.", next: "Ask Selestial Support to correct it." },
  bad_account: { words: "The payout account setup doesn't name a Stripe financial account.", next: "Ask Selestial Support to correct it." },
  bad_limits: { words: "The fee buffer or run limit isn't set.", next: "Ask Selestial Support to set both." },
  bad_destinations: { words: "The contractor bank list has a mistake, so none of it is used.", next: "Ask Selestial Support to correct it." },
  no_credential: { words: "The restricted Stripe key for your account is missing or is the wrong kind.", next: "Ask Selestial Support to store a restricted key made for your own Stripe account." },
};

/** Problems with the company's own Stripe account, from a balance check. */
export const ACCOUNT_WORDS: Record<string, Words> = {
  account_mismatch: { words: "Stripe answered about a different account.", next: "Ask Selestial Support to check the account ID." },
  account_not_linked: { words: "The Stripe account isn't marked as this company's.", next: "Ask Selestial Support to finish linking it." },
  account_mode: { words: "The Stripe account is a sandbox where a real one is expected, or the other way round.", next: "Ask Selestial Support to correct it." },
  account_country: { words: "Only a US Stripe account can fund these transfers.", next: "Ask Stripe about a US financial account." },
  account_not_open: { words: "Stripe hasn't opened this account for use.", next: "Finish what Stripe asks for in your Stripe Dashboard." },
  no_usd_balance: { words: "Stripe didn't report a US dollar balance.", next: "Check the account holds US dollars in your Stripe Dashboard." },
  no_credential: SETUP_WORDS.no_credential,
};
const ACCOUNT_OTHER: Words = { words: "Stripe couldn't be reached or didn't confirm the balance.", next: "Check again in a few minutes. Nothing is sent until the balance is confirmed." };
export const accountWords = (code: string | null | undefined): Words => (code ? ACCOUNT_WORDS[code] : undefined) ?? ACCOUNT_OTHER;

/** Why a contractor can't be paid by ACH. `own` codes are Selestial's facts; the rest are Stripe's answer. */
export const CONTRACTOR_WORDS: Record<string, Words> = {
  not_contractor: { words: "Not an independent contractor.", next: "Employees are paid through payroll. Supplier workers are paid through their company." },
  no_method: { words: "Hasn't chosen direct deposit.", next: "They choose it in their onboarding link." },
  method_unconfirmed: { words: "Direct deposit isn't confirmed.", next: "Confirm it on their profile, under Onboarding." },
  method_other: { words: "Chose another way to be paid.", next: "They can change it to direct deposit in their onboarding link." },
  not_enrolled: { words: "Not enrolled with Stripe yet.", next: "Add them as a recipient in your Stripe Dashboard, then ask Selestial Support to link them." },
  method_changed: { words: "Their pay details changed after they were enrolled.", next: "Confirm the change with them, update them in Stripe, then ask Selestial Support to link the new details." },
  not_checked: { words: "Stripe hasn't confirmed their bank yet.", next: "Choose Check with Stripe." },
  stale: { words: "Stripe last confirmed their bank more than a day ago.", next: "Choose Check with Stripe." },
  unavailable: { words: "Stripe couldn't be asked about their bank.", next: "Check again in a few minutes." },
  recipient_mismatch: { words: "Stripe has no matching recipient.", next: "Ask Selestial Support to check their recipient ID." },
  recipient_closed: { words: "Their Stripe recipient is closed.", next: "Add them again in your Stripe Dashboard." },
  recipient_not_linked: { words: "The Stripe recipient isn't marked as this contractor.", next: "Ask Selestial Support to finish linking them." },
  ach_not_requested: { words: "ACH isn't turned on for them in Stripe.", next: "Turn on ACH bank payouts for them in your Stripe Dashboard." },
  ach_pending: { words: "Stripe is still reviewing them for ACH.", next: "Wait for Stripe, then check again." },
  ach_restricted: { words: "Stripe needs more information before paying them.", next: "Open them in your Stripe Dashboard and finish what it asks for." },
  ach_rejected: { words: "Stripe declined them for ACH.", next: "Contact Stripe, or pay them another way." },
  ach_unsupported: { words: "Stripe can't pay them by ACH.", next: "Pay them another way." },
  bank_mismatch: { words: "Stripe has no matching bank account.", next: "Ask Selestial Support to check their bank method." },
  bank_unusable: { words: "Stripe won't send to this bank account.", next: "Ask them for a different account and enroll it in Stripe." },
  bank_not_us: { words: "It isn't a US dollar bank account.", next: "Ask them for a US account and enroll it in Stripe." },
  bank_requires_action: { words: "Stripe needs their bank account confirmed.", next: "Finish it in your Stripe Dashboard." },
};
export const contractorWords = (code: string): Words => CONTRACTOR_WORDS[code] ?? { words: "Stripe can't confirm them for ACH.", next: "Open them in your Stripe Dashboard." };

/** Why a run, or one transfer in it, was not requested. Nothing with one of these codes was ever sent to Stripe. */
export const STOP_WORDS: Record<string, Words> = {
  insufficient_funds: { words: "Your Stripe balance didn't cover the whole run and its fee buffer.", next: "Add cleared funds to your Stripe account, then review the run again." },
  balance_unavailable: { words: "Your Stripe balance couldn't be confirmed.", next: "Check your setup, then review the run again." },
  payouts_automatic: { words: "Selestial stopped it because its payment account needs a fix first. Your bank wasn't charged.", next: "Selestial has been told. Review the run again later, or pay your team the way you do now." },
  sending_off: { words: "ACH sending was turned off.", next: "Review the run again once sending is back on, or record an outside payment." },
  setup_changed: { words: "Your payout account setup changed after you approved.", next: "Review the run again with the current setup." },
  missed_window: { words: "It couldn't start within an hour of its time.", next: "Review the run again." },
  owner_access: { words: "The person who approved it can no longer approve payments.", next: "An Owner reviews and approves it again." },
  company_locked: { words: "The company's account was locked, suspended or closing.", next: "Resolve that first, then review the run again." },
  over_limit: { words: "It was over your run limit.", next: "Review a smaller run." },
  held: { words: "Their pay was paused after you approved.", next: "Resume it, then review the run again." },
  tax: { words: "Their tax form is no longer complete.", next: "Check it on their profile." },
  autopay_off: { words: "Recurring autopay is turned off here.", next: "Review and send this one yourself from Pay run." },
  autopay_stopped: { words: "Autopay was paused, canceled or changed before this was sent.", next: "Review and send it yourself from Pay run if it should go." },
  authorization_changed: { words: "The paying account, fee buffer or time zone changed since you authorized autopay.", next: "Review autopay and authorize it again." },
  over_run_limit: { words: "It was over the limit you set for one autopay run.", next: "Review and send it yourself, or authorize a higher limit." },
  over_contractor_limit: { words: "Someone was owed more than the limit you set for them.", next: "Review and send it yourself, or authorize a higher limit." },
  too_many: { words: "There were too many approved jobs or contractors for one run.", next: "Review and send some of it yourself from Pay run." },
  amounts_changed: { words: "What they are owed changed after you approved.", next: "Review the run again." },
  bank_changed: { words: "Your company bank changed after you approved.", next: "Review the run again with the bank you have now." },
  charge_refused: { words: "Stripe didn't accept the charge to your bank.", next: "Check your bank under Set up bank transfers, then review the run again." },
  never_charged: { words: "Stripe has no record of the charge to your bank.", next: "Review the run again." },
  payout_refused: { words: "Stripe didn't accept paying them.", next: "They check their payout account, then you review their pay again." },
  own_short: { words: "Your Stripe balance didn't cover the whole run, so nobody was paid.", next: "Add money in Stripe, then review the run again." },
  own_ran_out: { words: "Your Stripe balance ran out before them.", next: "Add money in Stripe, then review their pay again." },
  ...OWN_WORDS,
  ...BANK_WORDS,
  ...PAYEE_WORDS,
  ...Object.fromEntries(Object.entries(CONTRACTOR_WORDS)),
};
const bounced = (reason: string): Words => ({ words: `${bounceWords(reason)}, so your bank didn't pay for this run.`, next: bankIsStopped(reason) ? "Connect your bank again, then review the run again." : "Make sure the money is there, then review the run again." });
export const stopWords = (code: string): Words => (code.startsWith("bounced:") ? bounced(code.slice(8)) : undefined) ?? STOP_WORDS[code] ?? { words: "Something changed after you approved.", next: "Review the run again." };

/** Why an authorized contractor was owed something a payday didn't pay. */
const LEFT_WORDS: Record<string, string> = {
  late_tip: "A tip that came after their pay started. Pay it yourself from Pay run.",
  not_completed: "Pay for a visit that wasn't completed. Pay it yourself from Pay run.",
  over_contractor_limit: "More than the limit you set for them.",
  approved_late: "Approved after the payday's cutoff. The next payday covers it.",
};
export const leftWords = (code: string): string => LEFT_WORDS[code] ?? stopWords(code).words;

/** Why Stripe stopped a payout after it was requested. Any other reason reads as the general one. */
const STRIPE_REASONS: Record<string, string> = {
  insufficient_funds: "the balance ran out",
  needs_confirmation: "Stripe is waiting for a confirmation",
  payout_method_closed: "the bank account is closed",
  payout_method_does_not_exist: "the bank account doesn't exist",
  payout_method_declined: "the bank declined it",
  payout_method_invalid_account_number: "the account number isn't valid",
  payout_method_restricted: "the bank account is restricted",
  payout_method_holder_name_incorrect: "the name on the account doesn't match",
  payout_method_canceled_by_customer: "the contractor's bank canceled it",
  review_rejected: "Stripe's review declined it",
  recalled: "it was recalled",
};
export const stripeReason = (code: string | null | undefined): string => (code && STRIPE_REASONS[code]) || "the transfer failed or came back";

export const LINKS = {
  dashboard: "https://dashboard.stripe.com/",
  funds: "https://docs.stripe.com/treasury/add-funds",
  payouts: "https://docs.stripe.com/global-payouts",
  recipients: "https://docs.stripe.com/global-payouts/recipient-creation",
} as const;
