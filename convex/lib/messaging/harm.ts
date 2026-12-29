/**
 * Damage, loss and harm said in everyday words, for the readers that send a serious concern to a person (Retention, Care,
 * Quality). "Damaged", "broke" and "stolen" are read on their own; these words are ordinary in cleaning, so they count only
 * with who did it or what it happened to: "your crew scratched the counter", never "can you get a stain out" or "that tile
 * was already cracked". Pure.
 */
import { straightQuotes } from "../text";

const CREW = String.raw`(?:you|you guys|they|he|she|(?:the |your |our )?(?:crew|team|cleaners?|cleaning (?:crew|team)|(?:cleaning )?(?:lady|ladies)|guys|girls|maids?|housekeepers?|vacuum))`;
/** Up to a few words between, never across a "never" or a "didn't". */
const NEAR = String.raw`(?:(?!\bnever\b|\bnot\b|\bnothing\b|n't\b)[^.?!,;]){0,40}`;
const VALUABLE = String.raw`(?:rings?|necklaces?|bracelets?|earrings?|jewel\w*|watch(?:es)?|wallet|purse|cash|money|laptop|ipad|tablet|phone(?! number)|airpods|medications?|meds|pills|passport|heirloom)`;

const HARM = new RegExp(
  [
    // Who did it.
    String.raw`(?<!\b(?:can|could|would|will|if|please|do|did) )\b${CREW}\b${NEAR}\b(?:scratched|scuffed|gouged|dented|chipped|cracked|tore|ripped(?! through)|ruined|stained|discolou?red|burned|burnt|melted|smashed|warped|snapped|knocked over|clogged|flooded|spilled|lost (?:my|our|the|a)|took (?:my|our)|let (?:the|my|our) (?:dogs?|cats?|pets?) out|fell (?:on|off|down|from)|slipped (?:on|and|in))\b`,
    String.raw`\b(?:someone|somebody)\b${NEAR}\b(?:scratched|dented|chipped|cracked|tore|ripped|ruined|burned|burnt|smashed|knocked over|lost|took) (?:my|our)\b`,
    // What it happened to: only a finished state, on something of theirs.
    String.raw`\b(?:my|our)\b(?! (?:appointment|visit|cleaning|invoice|receipt|link|code|email|text))${NEAR}\b(?:(?:is|are|was|were|got|been|came back) (?:all |now |completely |totally |badly )?(?:scratched|dented|chipped|cracked|torn|ripped|ruined|smashed|melted|warped)|in pieces)\b`,
    String.raw`\bthere(?:'s| is| are|'re)\b[^.?!,;]{0,20}\b(?:scratch(?:es)?|dents?|gouges?|burn marks?|cracks?)\b (?:on|in|across|all over) (?:my|our)\b`,
    // Bleach where it shouldn't be.
    String.raw`\b(?:spilled|splashed|dripped|stained with|got) bleach\b|\bbleach (?:stains?|spots?|marks?)\b`,
    // Something of value that is gone.
    String.raw`\b${VALUABLE}\b[^.?!,;]{0,25}\b(?:is|are|was|were|went|has|have)? ?(?:missing|gone|disappeared)\b|\b(?:missing|can'?t find|cannot find) (?:my|our|a|some) (?:\w+ ){0,2}${VALUABLE}\b`,
  ].join("|"),
  "i",
);
/** Told beforehand, or asked to deal with it: a request, not something that went wrong. */
const NOT_NOW = /\b(?:already|be careful|careful (?:with|of|around)|before you (?:came|come)|(?:can|could|would) (?:you|they|someone)\b[^.?!]*\b(?:get|remove|clean|fix|treat|buff|polish|scrub))\b/i;

/** The words that say something was damaged, lost or somebody was hurt, or null. */
export function harmIn(text: string): string | null {
  for (const sentence of straightQuotes(text).split(/(?<=[.!?\n])\s+/)) {
    const found = HARM.exec(sentence);
    if (found && !NOT_NOW.test(sentence)) return found[0].trim().toLowerCase();
  }
  return null;
}
