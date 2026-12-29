/**
 * Reading the public changelog the way a visitor would, to know that approved words are live. Each note on the page carries
 * its id and a fingerprint of its words (src/components/docs/changelog-list.tsx), so a merge, a build or a preview address
 * counts for nothing here: only the page itself does.
 */
export type NoteOnPage = { id: string; revision: string };
export type PageAnswer = { state: "live" | "waiting" | "unreachable"; words?: string };

const TIMEOUT_MS = 10_000;
const MOST = 4_000_000;

export function notesOnPage(html: string): Map<string, string> {
  const notes = new Map<string, string>();
  for (const [tag] of html.matchAll(/<li\b[^>]*>/g)) {
    const id = /\sid="([^"]+)"/.exec(tag)?.[1];
    const revision = /\sdata-revision="([0-9a-f]+)"/.exec(tag)?.[1];
    if (id && revision) notes.set(id, revision);
  }
  return notes;
}

async function get(url: string, redirect: "manual" | "follow"): Promise<Response | null> {
  try {
    return await fetch(url, { redirect, headers: { "User-Agent": "Selestial release check" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return null;
  }
}

const pathOf = (url: string) => new URL(url).pathname;
/** The same site: the host asked, or one under it. The public site sends the changelog on to the documentation's own host. */
const sameSite = (asked: string, answered: string) => {
  const home = new URL(asked).host.replace(/^www\./, "");
  const host = new URL(answered).host;
  return host === new URL(asked).host || host === home || host.endsWith(`.${home}`);
};

export async function readPublicPage(input: { page: string; notes: readonly (NoteOnPage & { title: string })[]; links: readonly string[] }): Promise<PageAnswer> {
  const response = await get(input.page, "follow");
  if (!response?.ok) return { state: "unreachable", words: `The changelog didn’t open${response ? ` (${response.status})` : ""}.` };
  // Sent on to somewhere else entirely is not the changelog.
  if (response.url && !sameSite(input.page, response.url)) return { state: "unreachable", words: "The changelog’s address leads to another site." };
  const onPage = notesOnPage((await response.text()).slice(0, MOST));
  const missing = input.notes.filter((note) => !onPage.has(note.id));
  if (missing.length) return { state: "waiting", words: `Not on the public changelog yet: ${missing.map((note) => `“${note.title}”`).join(", ")}.` };
  const changed = input.notes.filter((note) => onPage.get(note.id) !== note.revision);
  if (changed.length) return { state: "waiting", words: `The public changelog has other words for ${changed.map((note) => `“${note.title}”`).join(", ")}.` };
  for (const link of new Set(input.links)) {
    // A workspace page answers a visitor with its sign-in, which is an answer. Only a missing page or an error is not.
    const answer = await get(link, "manual");
    if (!answer || answer.status >= 400) return { state: "unreachable", words: `${pathOf(link)} didn’t open${answer ? ` (${answer.status})` : ""}, and the email links to it.` };
  }
  return { state: "live" };
}
