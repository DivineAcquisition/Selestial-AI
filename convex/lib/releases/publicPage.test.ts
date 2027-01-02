/** Reading the public changelog for approved words: only the page itself counts, and only on Selestial's own site. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { notesOnPage, readPublicPage } from "./publicPage";

const PAGE = "https://docs.example.test/changelog";
const notes = [{ id: "one", revision: "aaaaaaaaaaaaaaaa", title: "One" }];
const list = '<ol><li id="one" data-revision="aaaaaaaaaaaaaaaa" class="group">…</li><li id="two" data-revision="bbbbbbbbbbbbbbbb">…</li><li class="x">other</li></ol>';
const answer = (body: string, url: string, status = 200) => Object.defineProperty(new Response(body, { status }), "url", { value: url });
const serve = (routes: Record<string, () => Response>) => vi.stubGlobal("fetch", async (url: string) => routes[String(url)]?.() ?? new Response("", { status: 404 }));
afterEach(() => vi.unstubAllGlobals());

describe("the public changelog page", () => {
  it("reads each note's id and fingerprint, whatever else is in the list", () => {
    expect([...notesOnPage(list)]).toEqual([["one", "aaaaaaaaaaaaaaaa"], ["two", "bbbbbbbbbbbbbbbb"]]);
    expect(notesOnPage("<li id='quoted'>no</li>").size).toBe(0);
  });

  it("is live only with every note, in exactly the approved words", async () => {
    serve({ [PAGE]: () => answer(list, PAGE) });
    expect(await readPublicPage({ page: PAGE, notes, links: [] })).toEqual({ state: "live" });
    expect((await readPublicPage({ page: PAGE, notes: [...notes, { id: "three", revision: "cccccccccccccccc", title: "Three" }], links: [] })).words).toMatch(/“Three”/);
    expect((await readPublicPage({ page: PAGE, notes: [{ ...notes[0], revision: "dddddddddddddddd" }], links: [] })).words).toMatch(/other words/);
  });

  it("follows the public site to its documentation, and nowhere else", async () => {
    const www = "https://www.example.test/changelog";
    serve({ [www]: () => answer(list, PAGE) });
    expect(await readPublicPage({ page: www, notes, links: [] })).toEqual({ state: "live" });
    for (const elsewhere of ["https://example.test.evil.test/changelog", "https://notexample.test/changelog"]) {
      serve({ [www]: () => answer(list, elsewhere) });
      expect(await readPublicPage({ page: www, notes, links: [] }), elsewhere).toMatchObject({ state: "unreachable" });
    }
  });

  it("waits for a page that is down and a link that is gone, and takes a sign-in page as an answer", async () => {
    serve({ [PAGE]: () => answer("", PAGE, 503) });
    expect(await readPublicPage({ page: PAGE, notes, links: [] })).toEqual({ state: "unreachable", words: "The changelog didn’t open (503)." });
    const app = "https://app.example.test/app/dispatch";
    serve({ [PAGE]: () => answer(list, PAGE), [app]: () => new Response(null, { status: 307 }) });
    expect(await readPublicPage({ page: PAGE, notes, links: [app] })).toEqual({ state: "live" });
    expect(await readPublicPage({ page: PAGE, notes, links: [app, "https://docs.example.test/using-selestial/gone"] })).toMatchObject({ state: "unreachable", words: expect.stringContaining("/using-selestial/gone") });
  });
});
