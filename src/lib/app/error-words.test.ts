/**
 * Screens show a failure through messageOf (src/lib/app/request-error.ts). It shows words a screen wrote itself only
 * when they are thrown as InputNotice, and words from the server only when they came from userError. Anything else
 * becomes the general "couldn't confirm" line, so a raw exception, a provider's error string or a stack never
 * reaches a person.
 *
 * Two mistakes undo that, and neither fails a build or a unit test, so this reads every file under src:
 *  1. Throwing a plain Error with words meant for a person ("Choose a day and times."). messageOf can't tell it from
 *     an exception, so the person sees the general line instead of what to fix. Throw InputNotice.
 *  2. Showing a caught error's own text (`caught.message`, `error.data.message`). It can carry internals.
 *     Pass the caught value to messageOf.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
const lineOf = (source: string, index: number) => source.slice(0, index).split("\n").length;

/** Files that read an error's text without showing it, each with why. */
const READS_WITHOUT_SHOWING: Record<string, string> = {
  "src/lib/app/ask-again.ts": "tells a busy backend from a refusal; nothing of it is shown",
  "src/lib/app/request-error.ts": "the shared reader itself",
  "src/lib/auth/errors.ts": "classifies sign-in failures into fixed words",
  "src/lib/app/maps.ts": "matches its own fixed codes (no_key, auth_failed)",
  "src/lib/app/chat/session.ts": "matches Convex's 'function not deployed' text to choose fixed words",
  "src/lib/docs/load.ts": "server-side; the reason is logged, not rendered",
  "src/app/api/address/route.ts": "server log line",
  "src/components/app/help/boundary.tsx": "matches 'not found' to choose fixed words",
  "src/components/app/recovery.tsx": "matches an argument-validation failure to choose fixed words",
  "src/components/app/unhandled-failures.tsx": "matches browser noise to decide whether to report; renders nothing and sends no words",
  "src/components/staff/support-desk.tsx": "matches 'not found' to choose fixed words",
  "src/components/app/setup/autosave.ts": "detects a revision conflict by its code before formatting",
  "src/app/b/actions.ts": "server action; data.message is userError copy, already checked by publicMessage",
  "src/app/apply/actions.ts": "server action; data.message is userError copy, already checked by publicMessage",
};

/** Plain Errors with sentence-like text that are build mistakes, never shown on a screen. */
const INVARIANTS: Record<string, string> = {
  "src/lib/trust/documents/index.ts": "a legal document version listed without its text: a build mistake",
  "src/lib/turnstile/config.ts": "broken Turnstile settings stop the build (next.config.ts): words for the operator, never a screen",
};

/** Files that call the clipboard directly and catch a refusal themselves. */
const CLIPBOARD_HANDLED: Record<string, string> = {
  "src/lib/app/clipboard.ts": "the shared copy helper",
  "src/components/app/recruiter-setup/shared.tsx": "its own copyText with the same fallback",
  "src/components/app/referrals/refer-earn.tsx": "try/catch shows a failed state",
  "src/components/app/settings/developers/shared.tsx": "try/catch shows a failed state",
  "src/components/app/marketing/shared.tsx": "try/catch shows a failed state",
  "src/components/app/screens/recruiter/applicant-actions.tsx": "try/catch shows the link to copy by hand",
};

/** Files that open a tab straight from the click, with no request in between. */
const OPENS_TAB_DIRECTLY: Record<string, string> = {
  "src/lib/app/new-tab.ts": "the shared helper",
  "src/components/applicant/public-apply.tsx": "embedded Apply button, address known at click",
  "src/components/booking/embed.tsx": "embedded booking form, address known at click",
};

describe("words on a screen come from InputNotice, userError or messageOf", () => {
  const sources = files(path.join(root, "src")).map((file) => ({ file: relative(file), source: readFileSync(file, "utf8") }));

  it("throws InputNotice, not a plain Error, for words meant for a person", () => {
    const thrown = /(?:throw|reject\()\s*new Error\(\s*(["'`])((?:(?!\1)[\s\S])*)\1/g;
    const problems: string[] = [];
    for (const { file, source } of sources) {
      if (INVARIANTS[file]) continue;
      for (const match of source.matchAll(thrown)) {
        const words = match[2].trim();
        // A sentence for a person: has spaces and ends like one. "X needs a Provider" style invariants don't.
        if (words.includes(" ") && /[.?!]$/.test(words)) problems.push(`${file}:${lineOf(source, match.index)}  new Error("${words.slice(0, 80)}")`);
      }
    }
    expect(problems, `Throw InputNotice (src/lib/app/request-error.ts) so messageOf shows these words:\n${problems.join("\n")}`).toEqual([]);
  });

  it("never builds a plain Error from words held in a variable", () => {
    // `new Error(result.message)` or `new Error(ok ? "…" : "…")` carries words for a person too, and messageOf hides
    // them behind the general line just the same.
    const built = /(?:throw|reject\()\s*new Error\(\s*(?!["'`)])([^)\n]{0,80})/g;
    const problems: string[] = [];
    for (const { file, source } of sources) {
      if (INVARIANTS[file]) continue;
      for (const match of source.matchAll(built)) problems.push(`${file}:${lineOf(source, match.index)}  new Error(${match[1]}`);
    }
    expect(problems, `Throw InputNotice (src/lib/app/request-error.ts) so messageOf shows these words:\n${problems.join("\n")}`).toEqual([]);
  });

  it("never shows a caught error's own text", () => {
    const shown = [
      /\b(?:caught|error|err|e|failure|reason)\s+instanceof\s+Error\s*(?:\?|&&)[^;\n]*\.message\b/g,
      /\.catch\(\s*\(\s*(\w+)(?:\s*:\s*\w+)?\s*\)\s*=>\s*set\w*\(\s*\1\.message/g,
      /\bset\w*\(\s*\(?\s*(?:caught|error|err|e)(?:\s+as\s+[\w<>{}?:;\s]+)?\)?\??\.message\b/g,
      /\b(?:caught|error|err|e)\s+as\s+\{\s*data\?/g,
      /\b(?:caught|error|err|e)\??\.data\??\.message\b/g,
    ];
    const problems: string[] = [];
    for (const { file, source } of sources) {
      if (READS_WITHOUT_SHOWING[file]) continue;
      for (const pattern of shown) {
        for (const match of source.matchAll(pattern)) problems.push(`${file}:${lineOf(source, match.index)}  ${match[0].slice(0, 90)}`);
      }
    }
    expect(problems, `Pass the caught value to messageOf (src/lib/app/request-error.ts) instead:\n${problems.join("\n")}`).toEqual([]);
  });

  it("never lets a button's request fail without a word", () => {
    // onClick={() => void cancel({ companyId, … })}: if the request is refused, nothing on the screen changes and the
    // person thinks it worked. Send it through useRun's run(), or catch it and show messageOf.
    const silent = /\bon(?:Click|Change|Select|CheckedChange|ValueChange)=\{\(?[^)]*\)?\s*=>\s*void\s+(?!run\b|ask\b)([a-z]\w*)\(\{\s*companyId[^\n]*/g;
    const problems: string[] = [];
    for (const { file, source } of sources) {
      for (const match of source.matchAll(silent)) {
        // The handler may chain .then/.catch on the next lines.
        if (/\.(?:catch|then)\(/.test(source.slice(match.index, match.index + match[0].length + 200))) continue;
        problems.push(`${file}:${lineOf(source, match.index)}  ${match[0].slice(0, 90)}`);
      }
    }
    expect(problems, `These requests can fail silently. Use run() from useRun, or .catch and show messageOf:\n${problems.join("\n")}`).toEqual([]);
  });

  it("never says Copied when nothing was copied", () => {
    // navigator.clipboard is refused outside a secure page, in some embedded browsers and when the tab isn't
    // focused. copyText / useCopy (src/lib/app/clipboard.ts) report that; a bare writeText shows "Copied" anyway, or
    // throws into run() as "couldn't confirm". The files listed catch the refusal and say so themselves.
    const problems: string[] = [];
    for (const { file, source } of sources) {
      if (CLIPBOARD_HANDLED[file]) continue;
      for (const match of source.matchAll(/navigator\.clipboard\b/g)) problems.push(`${file}:${lineOf(source, match.index)}`);
    }
    expect(problems, `Use copyText or useCopy from src/lib/app/clipboard.ts:\n${problems.join("\n")}`).toEqual([]);
  });

  it("opens a tab during the click, never after a request", () => {
    // window.open after an await is blocked by Safari and others, and with "noopener" it returns null, so the button
    // silently does nothing. openInNewTab / blankTab (src/lib/app/new-tab.ts) open the tab first.
    const problems: string[] = [];
    for (const { file, source } of sources) {
      if (OPENS_TAB_DIRECTLY[file]) continue;
      for (const match of source.matchAll(/window\.open\(/g)) problems.push(`${file}:${lineOf(source, match.index)}`);
    }
    expect(problems, `Use openInNewTab or blankTab from src/lib/app/new-tab.ts:\n${problems.join("\n")}`).toEqual([]);
  });

  it("lists only files that exist", () => {
    const known = new Set(sources.map((entry) => entry.file));
    expect([...Object.keys(READS_WITHOUT_SHOWING), ...Object.keys(INVARIANTS), ...Object.keys(CLIPBOARD_HANDLED), ...Object.keys(OPENS_TAB_DIRECTLY)].filter((file) => !known.has(file))).toEqual([]);
  });
});
