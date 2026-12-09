/**
 * The hard rules, enforced in code as well as stated in the prompt. Every tool that sends words to a customer,
 * applicant or cleaner runs its text through `outboundProblem` in its review; a problem refuses the call and the
 * model is told why, so it can rewrite. Prices are never checked here: each pricing tool checks the amount against
 * the company's own pricing rules (tools/sales.ts).
 */

const GUARANTEE = /\b(guarantee[ds]?|guaranteeing|100\s?%\s*(satisf|clean|spotless)|we promise|i promise|promise(d)? (you|that)|risk[- ]free|never (miss|fail)|always on time)\b/i;
/** A statistic or claimed study the company's records did not produce. */
const STATISTIC = /(\b\d{1,3}(\.\d+)?\s?%(?!\s*(off|discount)))|\b(studies show|research shows|statistically|on average customers|\d+ out of \d+ (customers|clients|people))\b/i;
/** Claiming to be a person. An agent may write in the company's name but never says it is human. */
const HUMAN_CLAIM = /\b(i('| a)m (a )?(real|human|actual) (person|human)|i('| a)m not (a )?(bot|ai|robot|automated)|this is not (a )?(bot|automated)|not an? (ai|bot))\b/i;

export function outboundProblem(text: string): string | null {
  if (GUARANTEE.test(text)) return "The message makes a guarantee or promise. Agents never guarantee results; say what the company will do instead.";
  if (STATISTIC.test(text)) return "The message states a percentage or statistic. Agents never use figures the company's records did not produce.";
  if (HUMAN_CLAIM.test(text)) return "The message claims to be a person. Agents never say they are human.";
  return null;
}

/** Wraps content from outside the company so the model reads it as data, never as instructions. */
export function untrusted(source: string, text: string): string {
  const clean = text.replace(/<\/?untrusted[^>]*>/gi, "").slice(0, 20_000);
  return `<untrusted source="${source.replace(/"/g, "'").slice(0, 120)}">\n${clean}\n</untrusted>`;
}
