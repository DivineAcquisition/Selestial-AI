/**
 * Every word about the holiday offer on the access host: the campaign page (/ai-team, the access root) and Founding
 * Access (/founding). The terms come from code, never from older copy: the trial and its end from
 * convex/lib/billing/publicCatalog.ts HOLIDAY_OFFER, the price, months and places from EARLY_OFFER, the full price from
 * PUBLIC_MONTHLY_CENTS (this reaches the browser, so never catalog.ts, which holds an internal price). The card check and
 * cancel words are the ones the purchase itself shows (src/components/app/settings/billing.tsx).
 *
 * Whether the offer shows at all is decided on the server (convex/founding.ts `status`, src/lib/founding/view.ts
 * holidayFrom): only while it runs, the trial and the early-user price are both on, and a place is left.
 */
import { EARLY_OFFER, HOLIDAY_OFFER, PUBLIC_MONTHLY_CENTS, type PublicPricedPlan } from "../../../convex/lib/billing/publicCatalog";

const whole = (cents: number) => `$${Math.round(cents / 100)}`;

export const HOLIDAY_PRICE = whole(EARLY_OFFER.monthlyCents);
export const HOLIDAY_FULL_PRICE = whole(PUBLIC_MONTHLY_CENTS[EARLY_OFFER.plan as PublicPricedPlan]);
export const HOLIDAY_MONTHS = EARLY_OFFER.months;
export const HOLIDAY_PLACES = EARLY_OFFER.places;

/** "January 31, 2027": the last day of the offer in Central time (it ends at 11:59 PM Central that day). */
export function holidayLastDay(endsAt: number = HOLIDAY_OFFER.endsAt): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" }).format(new Date(endsAt - 60_000));
}

/**
 * Where "Start your trial" goes: sign-up on the app host, then Plan & Usage with Operate chosen. The same address as
 * the main site's OPERATE_SIGNUP_PATH (src/lib/marketing/content.ts; a test keeps them equal), written out so client
 * components don't load the whole site's copy.
 */
export const TRIAL_SIGNUP_PATH = `/signup?next=${encodeURIComponent("/app/settings/billing?plan=operate")}`;

export const HOLIDAY_ANCHOR = "holiday";

export function holidayCopy(trialDays: number, endsAt: number) {
  const last = holidayLastDay(endsAt);
  return {
    eyebrow: `Holiday offer · ends ${last}`,
    headline: `Try Selestial free for ${trialDays} days. Then keep the early-user price for your first ${HOLIDAY_MONTHS} months.`,
    body: `Until ${last}, a cleaning company new to Selestial can start the Operate plan with a ${trialDays}\u2011day trial. After the trial, Operate is ${HOLIDAY_PRICE}/month for your first ${HOLIDAY_MONTHS} months, then ${HOLIDAY_FULL_PRICE}/month, for the first ${HOLIDAY_PLACES} companies whose first payment goes through. Selestial’s team sets up your company with you.`,
    price: HOLIDAY_PRICE,
    period: "/month",
    duration: `for your first ${HOLIDAY_MONTHS} months, after a ${trialDays}-day free trial`,
    then: `Then ${HOLIDAY_FULL_PRICE}/month, the standard Operate price.`,
    points: [
      `Card required. Nothing is charged today: we place a $1.00 hold to check the card and release it right away.`,
      `${HOLIDAY_PRICE}/month from day ${trialDays + 1}, unless you cancel before then in Plan & Usage.`,
      `Selestial’s team sets up your company with you once the trial starts.`,
    ],
    who: "For companies that haven’t paid for Operate before. One trial per company.",
    placesLeft: (n: number) => (n === 1 ? `1 of ${HOLIDAY_PLACES} early-user places left` : `${n} of ${HOLIDAY_PLACES} early-user places left`),
    ends: `Offer ends ${last} at 11:59 PM Central.`,
    cta: `Start your ${trialDays}-day free trial`,
    /** The quiet link beside the access hero's button. */
    heroLink: `Holiday offer: try it free for ${trialDays} days`,
    talk: "Prefer to talk first? Book a call",
    fine: "You’ll create your account, then see the exact price and the trial’s end date before you confirm.",
    /** The short line for the founding page's hero and sticky bar. */
    priceLine: `${trialDays}-day free trial, then ${HOLIDAY_PRICE}/month for your first ${HOLIDAY_MONTHS} months`,
    priceThen: `then ${HOLIDAY_FULL_PRICE}/month. Card required, nothing charged during the trial. Cancel anytime.`,
    payment: `Start with a ${trialDays}-day free trial. Your card is checked with a $1.00 hold that is released right away, and the first ${HOLIDAY_PRICE} payment is taken when the trial ends, unless you cancel before then in Plan & Usage.`,
    places: `Early-user places are limited to the first ${HOLIDAY_PLACES} companies whose first payment goes through.`,
    faq: {
      q: "How does the holiday trial work?",
      a: `Until ${last}, you can start Operate with a ${trialDays}-day free trial. Your card is checked with a $1.00 hold that is released right away. When the trial ends, Operate is ${HOLIDAY_PRICE}/month for your first ${HOLIDAY_MONTHS} months while early-user places last, then ${HOLIDAY_FULL_PRICE}/month. Cancel before the trial ends in Plan & Usage and you aren’t charged. Selestial’s team sets up your company with you during the trial.`,
    },
    faqEarly: `You start on the early-user price after your free trial, get help setting up, and talk directly with the people building Selestial. Early-user places go to the first ${HOLIDAY_PLACES} companies whose first payment goes through.`,
    final: `Try Selestial free for ${trialDays} days, then ${HOLIDAY_PRICE}/month for your first ${HOLIDAY_MONTHS} months. Offer ends ${last}.`,
  };
}

export type HolidayCopy = ReturnType<typeof holidayCopy>;
