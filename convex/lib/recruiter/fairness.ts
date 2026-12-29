/**
 * A guard on what an application may ask and what screening may test. It refuses wording about
 * characteristics that must not decide who is hired, and common stand-ins for them. It is a list of
 * words, not legal advice: it will miss things, and passing it does not make a question lawful.
 *
 * LEGAL REVIEW: minimum-age and work-authorization questions are refused here too, although some forms
 * of them are lawful, because how and when they may be asked differs by state. They belong in
 * onboarding until counsel has approved wording (docs/recruiter/05-assumptions.md).
 */
import { userError } from "../errors";
import { straightQuotes } from "../text";

// A word is written in each form people use, or as a stem ending in \w*: "pregnan" alone is never a whole word, so "pregnant"
// would pass. "Disable" (an alarm) is ordinary work and isn't listed.
const PROTECTED: { pattern: RegExp; about: string }[] = [
  { pattern: /\b(age|how old|years old|date of birth|birth ?date|birthday|born in|graduat(ed|ion) year|18 or older|over 18|young|youthful|mature|elderly|senior citizen|recent graduate|digital native)\b/i, about: "age" },
  { pattern: /\b(race|racial|ethnic|ethnicity|skin colou?r|national origin|nationality|ancestry|country (of origin|were you born)|native (language|speaker|tongue)|accent|mother tongue)\b/i, about: "race, ethnicity or national origin" },
  { pattern: /\b(citizens?|citizenship|immigra\w*|visas?|green card|work (permit|authorization)|authorized to work|legal status|social security)\b/i, about: "citizenship or immigration status" },
  { pattern: /\b(religio\w*|church(es)?|mosque|temple|synagogue|faith|sabbath|worship)\b/i, about: "religion" },
  { pattern: /\b(genders?|sex|sexual|orientation|transgender|pronouns?|male|female|wom[ae]n|m[ae]n|ladies|lady|girls?|boys?|guys?)\b/i, about: "sex, gender or orientation" },
  { pattern: /\b(pregnan\w*|maternity|paternity|marital|marriage|married|divorced?|single|spouse|husband|wife|children|kids|child ?care|family (status|plans)|dependents?)\b/i, about: "pregnancy, marital or family status" },
  { pattern: /\b(disabilit\w*|disabled|handicap\w*|medical|health (condition|problem|issue)s?|illness(es)?|medications?|diagnos\w*|genetics?|workers'? comp|sick days)\b/i, about: "disability or health" },
  { pattern: /\b(veterans?|military (status|discharge)|arrest\w*|convict\w*|criminal|felon(y|ies|s)?|misdemeanou?rs?|record check|credit (score|history|check)|bankrupt\w*|union|political|photo(graph)? of (you|yourself)|height|weight)\b/i, about: "a characteristic that needs legal review before it can be asked" },
];

// What gets cleaned, not who cleans it: "medical offices", "men's and women's restrooms", "a single-family home", "clean
// churches". These names are read as places before the rest is judged, so "Do you go to church?" is still refused.
const WHOSE = "(?:men|women|ladies|girls|boys|male|female|gender)(?:'s|s'|')?";
const PLACES = [
  new RegExp(`\\b${WHOSE}(?:(?:,? (?:and|or|&) |, ?| ?/ ?)${WHOSE}){0,2}(?:[ -]neutral)?(?: public| staff)? (?:rest|bath|locker|wash|changing|shower)[ -]?rooms?\\b`, "gi"),
  /\b(?:medical|child ?care|church|temple|mosque|synagogue)(?:,? (?:and|or|&) [a-z]{1,20}|, ?[a-z]{1,20}| ?\/ ?[a-z]{1,20})? (?:offices?|clinics?|cent(?:er|re)s?|facilit(?:y|ies)|buildings?|suites?|sites?|spaces?|halls?|waste|trash|cleaning|accounts?)\b/gi,
  /\bsingle[ -](?:family|stor(?:y|ey)|use)\b/gi,
  /\b(?:clean(?:s|ed|ing)?|vacuum(?:s|ed|ing)?|mop(?:s|ped|ping)?) (?:(?:a|an|the|our|local|small|large) ){0,2}(?:(?:offices|schools|homes|banks|gyms|clinics)(?:,? (?:and|or) |, ?)){0,3}(?:church(?:es)?|mosques?|temples?|synagogues?|places of worship)\b/gi,
];

/** Why this wording may not be used in a question or a requirement, or null. */
export function protectedWording(text: string): string | null {
  const said = PLACES.reduce((rest, place) => rest.replace(place, " a place "), straightQuotes(text).replace(/\s+/g, " "));
  const hit = PROTECTED.find((entry) => entry.pattern.test(said));
  return hit ? hit.about : null;
}

export function assertJobRelated(text: string, what: string): void {
  const about = protectedWording(text);
  if (about) throw userError(`${what} appears to be about ${about}. Recruiter does not ask about or screen on that. If you believe this is a lawful, job-related requirement, have it reviewed by counsel first.`);
}
