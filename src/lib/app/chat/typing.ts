/**
 * How a reply is shown while it is being written. The server saves the words a few times a second, so they arrive in
 * clumps; the page lets each clump out letter by letter, faster the further behind it is, so the reply reads as one
 * steady line of writing. Nothing here changes the words: once the reply is whole it is drawn exactly as saved.
 */

/** Milliseconds in which most of what is waiting is let out: about the time between two saves, or less once it is all here. */
const CATCH_UP = { writing: 260, finished: 90 } as const;
/** Never slower than this, in letters per millisecond, so the last few letters don't crawl. */
const SLOWEST = 0.09;

/** How many letters to show after `ms` more milliseconds, with `shown` of `target` already on the page. */
export function nextLength(target: string, shown: number, ms: number, writing: boolean): number {
  const waiting = target.length - shown;
  if (waiting <= 0) return target.length;
  const pace = Math.max(waiting / (writing ? CATCH_UP.writing : CATCH_UP.finished), SLOWEST);
  const next = Math.min(target.length, shown + Math.max(1, Math.round(pace * ms)));
  // Never half of a character that takes two places, such as an emoji.
  const last = target.charCodeAt(next - 1);
  return last >= 0xd800 && last <= 0xdbff ? Math.min(target.length, next + 1) : next;
}

/**
 * Half-written Markdown, ready to draw. Bold that has started is bold already, a link shows its words before its address
 * has arrived, and a table comes a row at a time, so nobody sees the marks that make them. Only the last line can be
 * half-written, so only it is touched.
 */
export function mendMarkdown(source: string): string {
  const cut = source.lastIndexOf("\n") + 1;
  const before = source.slice(0, cut);
  const line = source.slice(cut);
  // Inside code everything is shown as it is, except the marks about to close it.
  if ((before.match(/^\s*(```|~~~)/gm)?.length ?? 0) % 2 === 1) return /^\s*[`~]+$/.test(line) ? before : source;
  if (!line || /^\s*\|/.test(line)) return withoutLoneHeading(before);
  // So far only the mark of what the line will be: a bullet, a number, a heading, code.
  if (/^\s*(([-*+#>_=`~]+|\d{1,9}[.)]?)\s*$|```|~~~)/.test(line)) return before;
  const words = line.replace(/\[\[[^\]\n]*\]?$/, "").replace(/\[([^\]\n]*)(\](\([^)\n]*)?)?$/, "$1");
  if (!unclosed(words).length) return before + words;
  const bare = words.replace(/[*`]+$/, "").trimEnd();
  return before + bare + unclosed(bare).reverse().join("");
}

/** A table's heading row is not a table until the line under it has come. */
function withoutLoneHeading(text: string): string {
  const lines = text.split("\n");
  const row = /^\s*\|/;
  return row.test(lines.at(-2) ?? "") && !row.test(lines.at(-3) ?? "") ? lines.slice(0, -2).join("\n") : text;
}

/** The marks for bold, italics and code that a line has opened and not closed, in order. */
function unclosed(line: string): string[] {
  const open: string[] = [];
  for (let at = 0; at < line.length; at += 1) {
    if (line[at] === "`") {
      if (open.at(-1) === "`") open.pop();
      else open.push("`");
    } else if (line[at] === "*" && open.at(-1) !== "`") {
      const mark = line[at + 1] === "*" ? "**" : "*";
      if (open.at(-1) === mark) open.pop();
      // A star between numbers or spaces is a star.
      else if (!/\s/.test(line[at + mark.length] ?? "") && (mark === "**" || !/\w/.test(line[at - 1] ?? ""))) open.push(mark);
      at += mark.length - 1;
    }
  }
  return open;
}
