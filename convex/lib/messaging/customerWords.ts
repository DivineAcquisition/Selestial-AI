/**
 * Ways customers write that mislead a reader of single words, shared by Sales' and Care's rules. Learned from the
 * owner's review set of customer conversations (docs/agents/message-voice.md). Pure: safe to load anywhere.
 */

const straight = (text: string) => text.replace(/[\u2018\u2019\u02bc]/g, "'");

const OTHER_COMPANY = /\b(?:(?:last|previous|prior|old|former|other|another|current|different) (?:cleaning )?(?:company|companies|vendor|contractor)|(?:previous|prior|old|former) (?:cleaners?|housekeepers?|cleaning (?:lady|service|crew)|maids?|maid service))\b/i;

/**
 * The message without the sentences about someone else's work: "last company broke a lamp" is not a claim against this
 * one. "The last cleaner broke my lamp" stays, because that may well be ours.
 */
export function aboutUs(text: string): string {
  return text
    .split(/(?<=[.!?\n])\s+/)
    .filter((sentence) => !OTHER_COMPANY.test(sentence))
    .join(" ");
}

/** "I completely forgot", "sorry missed your text", "missed the calls": their own slip, not a complaint about the work. */
const OWN_SLIP = new RegExp(
  [
    String.raw`(?<!\b(?:spots?|areas?|things?|places?|parts?|rooms?|what|stuff) )\b(?:i|we)(?:'ve|'d| have| had)?(?: (?:just|totally|completely|almost|also|even|so))* (?:missed|forgot(?:ten)?)\b`,
    String.raw`^(?:(?:oh|omg|ugh|ah|gosh|sorry|so|no|yes|my bad)[\s,!.]*)*(?:(?:totally|completely) forgot|missed)\b`,
    String.raw`\bmissed (?:the|your|a|my|that) (?:calls?|texts?|messages?|emails?|reminders?|voicemails?)\b`,
    String.raw`\bif you'?d forgotten\b`,
  ].join("|"),
  "gi",
);
export const withoutOwnSlips = (text: string): string => straight(text).replace(OWN_SLIP, " ");

/** Asks to stop contact in words other than STOP, beyond the usual "stop texting me". */
export const REMOVE_ME = /\b(?:(?:remove|delete|erase) my (?:cell |phone |mobile )?(?:number|info(?:rmation)?|contact(?: info(?:rmation)?)?)|take my (?:cell |phone )?number off|lose (?:my|this) number)\b(?! (?:from|on|at|with) (?:(?:the|my|your|our) )?(?:gate|door|building|buzzer|call ?box|intercom|alarm|visitor|front desk|account|invoice))/i;

// ── A quote that costs more than they hoped ──────────────────────────────────────────────────────

const PRICEY = /\b(?:too (?:expensive|pricey|high|steep)|(?:more|higher) than (?:i|we)(?:'d| had)? (?:expected|wanted|planned|thought|hoped|budgeted)|(?:over|out of|above|not in|outside) (?:my|our|the) budget|(?:bit|little|kind of|pretty|quite) (?:pricey|expensive|steep|high)|(?:higher|more) than (?:my|our|the) (?:current|other|last)\b|(?:got|have) (?:one|a quote|another quote) for (?:\$?\d+|less)|(?:seems|sounds) like a lot|(?:cheaper|lower) (?:quote|price|elsewhere))\b/i;
/** They mean to go ahead anyway: "a little expensive, but ok, let's do it". */
const GOING_AHEAD = /\blet'?s\b|\bgo ahead\b|\b(?:but|though)\b.*\b(?:ok(?:ay)?|fine|yes|book|worth it)\b/i;
const FIRM_NO = /\b(?:no,? thanks?|no thank you|not interested|found (?:someone|somebody|another)|went with|going with|never ?mind|cancel|pass)\b/i;

/** The price is the trouble, and they haven't said no: worth one question before anyone gives up on it. */
export function pricePushback(text: string): boolean {
  const words = straight(text);
  return PRICEY.test(words) && !FIRM_NO.test(words) && !GOING_AHEAD.test(words) && !/\b(?:not|isn't|wasn't|aren't) (?:too|that|more|higher)\b/i.test(words);
}

/** They have the quote and are still making up their mind, with nothing asked. */
export function stillDeciding(text: string): boolean {
  const words = straight(text);
  return /\b(?:still (?:deciding|thinking|considering|comparing|undecided|waiting (?:on|for) (?:my|our|the)\b)|haven't decided|(?:need|have|want|got) to (?:talk|check|speak)(?: it over)? (?:to|with) my\b|give me (?:till|until|a (?:few|couple)|a (?:day|week)|some time)|let me (?:talk|check|speak) (?:to|with) my\b)/i.test(words) && !FIRM_NO.test(words) && !GOING_AHEAD.test(words);
}
