/** A reply is let out letter by letter as it is written, never ahead of the record, and never with its marks showing. */
import { describe, expect, it } from "vitest";

import { parseMarkdown, plainText } from "./markdown";
import { mendMarkdown, nextLength } from "./typing";

/** Frames until everything waiting is on the page, at sixty a second. */
function frames(target: string, from: number, writing: boolean): number {
  let shown = from;
  let count = 0;
  while (shown < target.length) {
    const next = nextLength(target, shown, 1000 / 60, writing);
    expect(next).toBeGreaterThan(shown);
    expect(next).toBeLessThanOrEqual(target.length);
    shown = next;
    count += 1;
  }
  return count;
}

describe("letting a reply out as it is written", () => {
  it("spreads one save's words over about the time to the next one, instead of all at once", () => {
    const ms = (frames("x".repeat(60), 0, true) * 1000) / 60;
    expect(ms).toBeGreaterThan(200);
    expect(ms).toBeLessThan(600);
  });

  it("keeps up however fast the words come, and finishes quickly once the reply is whole", () => {
    // Ten seconds of a very fast model: 600 letters a save, three saves a second.
    let target = "";
    let shown = 0;
    for (let frame = 0; frame < 600; frame += 1) {
      if (frame % 18 === 0) target += "x".repeat(600);
      shown = nextLength(target, shown, 1000 / 60, true);
    }
    expect(target.length - shown).toBeLessThan(1200);
    expect((frames(target, shown, false) * 1000) / 60).toBeLessThan(700);
  });

  it("never shows half of an emoji, and has nothing to do once it is all shown", () => {
    const target = "🧹".repeat(20);
    for (let shown = 0; shown < target.length; ) {
      shown = nextLength(target, shown, 8, true);
      expect(shown % 2).toBe(0);
    }
    expect(nextLength("done", 4, 16, true)).toBe(4);
  });
});

const REPLY = `## Friday's **cover**

Maria can take *Friday morning* at \`9:00\`, and [Dana Ortiz](/app/clients/c1) is told. 2 * 3 rooms, 2*3 hours.

- **Maria Lopez**: free until noon
- [ ] Ask Jo
1. First [[TO CONFIRM: the start time]] then go

| Cleaner | Free |
| --- | --- |
| **Maria** | Friday |
| Jo | Monday |

\`\`\`js
const a = "**kept**";
\`\`\`

All set.`;

describe("half-written Markdown", () => {
  it("shows no marks at any letter of a reply", () => {
    for (let at = 1; at <= REPLY.length; at += 1) {
      const blocks = parseMarkdown(mendMarkdown(REPLY.slice(0, at)));
      // Every word on the page outside a block of code, which is shown as written.
      const words = [...JSON.stringify(blocks.filter((block) => block.kind !== "code")).matchAll(/"text":"([^"]*)"/g)].map((match) => match[1]).join(" ");
      expect(words, REPLY.slice(0, at)).not.toMatch(/\*\*|`|\]\(|\[\[|\|/);
    }
  });

  it("changes nothing in a reply that is whole", () => {
    expect(mendMarkdown(REPLY)).toBe(REPLY);
  });

  it("draws bold, links and tables from their first words", () => {
    expect(parseMarkdown(mendMarkdown("Ask **Maria Lo"))).toEqual(parseMarkdown("Ask **Maria Lo**"));
    expect(mendMarkdown("Ask **Maria*")).toBe("Ask **Maria**");
    expect(mendMarkdown("Ask **")).toBe("Ask");
    expect(mendMarkdown("See [Dana Ortiz](/app/cli")).toBe("See Dana Ortiz");
    expect(mendMarkdown("Here:\n| Cleaner | Fr")).toBe("Here:\n");
    expect(mendMarkdown("Here:\n| Cleaner | Free |\n| --- | --- |\n| Mar")).toBe("Here:\n| Cleaner | Free |\n| --- | --- |\n");
    expect(mendMarkdown("2 * 3 and 2*3")).toBe("2 * 3 and 2*3");
    expect(plainText(mendMarkdown("One\n- "))).toContain("One");
  });
});
