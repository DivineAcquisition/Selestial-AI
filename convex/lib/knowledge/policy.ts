/**
 * Settings a document may state that already have a home in a Playbook. Knowledge never changes them: when a
 * document says something different from the Playbook, Needs review gets a proposal that shows both, and the
 * Owner changes the Playbook through its own page if they agree. Nothing here writes a setting.
 *
 * Only Care's change notice and late-change fee are detected, because they are numbers with one meaning. A
 * sentence that is unclear (two different notices, a range) is not proposed: a person reads the draft instead.
 */
import type { CareSettings } from "../clientCare/settings";

export type PolicyFinding = {
  target: "care.changeNoticeHours" | "care.lateChangeFeeCents";
  label: string;
  current: string;
  proposed: string;
  proposedValue: number;
  quote: string;
  affects: string;
};

const CHANGE_WORDS = /\b(cancel\w*|reschedul\w*|skip\w*|chang\w* (?:a |your )?(?:visit|appointment|clean\w*|booking))\b/i;

function sentences(text: string): string[] {
  return text
    .replace(/\n+/g, " \n ")
    .split(/(?<=[.!?])\s+|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10 && s.length < 600);
}

const hoursText = (n: number | null) => (n === null ? "Not set" : `${n} hours`);
const feeText = (cents: number | null) => (cents === null ? "Not set" : cents === 0 ? "No fee" : `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`);

/** Notice in hours from a sentence: "48 hours", "24 hrs", "2 days", "one business day". */
function noticeHours(sentence: string): number[] {
  const out: number[] = [];
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, "twenty-four": 24, "forty-eight": 48, "seventy-two": 72 };
  const re = /\b(\d{1,3}|one|two|three|four|five|seven|twenty-four|forty-eight|seventy-two)[\s-]*(hours?|hrs?|days?|business days?)\b/gi;
  for (let m = re.exec(sentence); m; m = re.exec(sentence)) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : words[m[1].toLowerCase()];
    if (!n) continue;
    out.push(/day/i.test(m[2]) ? n * 24 : n);
  }
  return out;
}

function feesCents(sentence: string): number[] {
  const out: number[] = [];
  const re = /\$\s?(\d{1,4}(?:\.\d{2})?)\b/g;
  for (let m = re.exec(sentence); m; m = re.exec(sentence)) out.push(Math.round(Number(m[1]) * 100));
  return out;
}

/** What the text says that differs from Care's Playbook. One finding per setting, only when it is unambiguous. */
export function policyFindings(text: string, care: CareSettings["policy"]): PolicyFinding[] {
  const notice = new Map<number, string>();
  const fee = new Map<number, string>();
  for (const sentence of sentences(text)) {
    if (!CHANGE_WORDS.test(sentence)) continue;
    if (/\bnotice\b|\bin advance\b|\bbefore\b|\bprior\b/i.test(sentence)) for (const h of noticeHours(sentence)) if (h > 0 && h <= 336 && !notice.has(h)) notice.set(h, sentence);
    if (/\bfee\b|\bcharge\w*\b|\bcost\b/i.test(sentence)) for (const c of feesCents(sentence)) if (c >= 0 && c <= 100_000 && !fee.has(c)) fee.set(c, sentence);
  }
  const out: PolicyFinding[] = [];
  if (notice.size === 1) {
    const [[hours, quote]] = [...notice];
    if (care.changeNoticeHours !== hours) out.push({ target: "care.changeNoticeHours", label: "Change and cancellation notice", current: hoursText(care.changeNoticeHours), proposed: hoursText(hours), proposedValue: hours, quote: quote.slice(0, 400), affects: "What Care tells clients about moving or cancelling a visit." });
  }
  if (fee.size === 1) {
    const [[cents, quote]] = [...fee];
    if (care.lateChangeFeeCents !== cents) out.push({ target: "care.lateChangeFeeCents", label: "Late change fee", current: feeText(care.lateChangeFeeCents), proposed: feeText(cents), proposedValue: cents, quote: quote.slice(0, 400), affects: "The fee Care mentions when a client changes a visit late." });
  }
  return out;
}
