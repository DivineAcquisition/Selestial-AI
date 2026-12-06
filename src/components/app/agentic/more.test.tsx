import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { moreWords, ShowMore } from "./more";

describe("a shortened list on a daily-work page", () => {
  it("names how many are hidden, in words", () => {
    expect(moreWords(1, "updates")).toBe("Show 1 more update");
    expect(moreWords(5, "updates")).toBe("Show 5 more updates");
  });

  it("shows the newest few, keeps the rest in the page but hidden, and needs no button for a short list", () => {
    const items = ["a", "b", "c", "d", "e"];
    const html = renderToStaticMarkup(<ShowMore items={items} first={3} noun="updates" itemKey={(x) => x} render={(x) => <span>item {x}</span>} />);
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html.match(/<li hidden="">/g)).toHaveLength(2);
    expect(html).toContain("item e");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Show 2 more updates");
    const short = renderToStaticMarkup(<ShowMore items={["a"]} itemKey={(x) => x} render={(x) => x} />);
    expect(short).not.toContain("<button");
  });
});
