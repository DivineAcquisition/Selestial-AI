const NUMBER = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k\b)?`;
const RANGE = new RegExp(`${NUMBER}\\s*(?:-|\\u2013|\\u2014|\\bto\\b)\\s*${NUMBER}`, "i");
const ONE = new RegExp(NUMBER, "i");
const valueOf = (digits: string, k: string | undefined) => Number(digits.replace(/,/g, "")) * (k ? 1000 : 1);

/**
 * The size a list means: "51-200" is about 126, never 51200; "1,200" is 1200, "10+" is 10, "2k" is 2000. Null when the
 * text has no number.
 */
export function aboutNumber(text: string | undefined): number | null {
  if (!text) return null;
  const range = RANGE.exec(text);
  const from = range ? valueOf(range[1], range[2] ?? range[4]) : NaN;
  const to = range ? valueOf(range[3], range[4]) : NaN;
  if (range && to >= from) return Math.round((from + to) / 2);
  const one = ONE.exec(text);
  return one ? Math.round(valueOf(one[1], one[2])) : null;
}
