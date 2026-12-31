# AI recommendations (HQ › Sales › Search)

What ChatGPT, Claude, Gemini and Perplexity answered when one of us asked them the same six buyer questions by hand,
and how Selestial came out. Written December 30, 2026.

Nothing here asks an assistant anything, signs in anywhere, opens a chat or fetches an address. A person runs the test
and records it. It stays apart from the visits, first touches and paying companies further down the same page: an
answer is never tied to a person, and an untagged visit is never assumed to come from an assistant.

## The benchmark

`convex/lib/searchVisibility/recommendations.ts` holds one series, `us-cleaning-owners-2026-12`: six questions, four
assistants and five round labels (Baseline, Week 1 to Week 4). That is 24 planned tests a round, each asked once in a
fresh chat with web search on. The first complete answer is the one recorded.

A later campaign with other questions is a new series with its own id. Never change a question's words or reuse an id:
the series is part of every row's key, which is what lets a later campaign use the same round labels.

## Scoring

| Result | When |
|---|---|
| Absent | A complete answer that doesn't name Selestial. |
| Mention only | Named in passing, listed neutrally, or advised against. |
| Recommended | Endorsed for that situation. |
| First choice | Explicitly the top pick. A place in a list isn't enough. |

- **Direct citation** is scored apart from the result. Yes only for a source link in the answer that opens selestial.io
  or a page under it. A bare name, a typed address, a review elsewhere or a look-alike host is No.
- Sellestial, selestial.com, selestial.co and the Celestial cleaning companies are other businesses.
- A test that couldn't be completed (a sign-in wall, a refusal, a failed search, an unfinished answer) is recorded as
  **not completed** with its reason. It is never Absent, enters no rate and is never in the CSV.

## The numbers

Coverage is completed tests out of those planned, for the rounds that have been started. Mentioned, recommended, first
choice and cited are each out of completed tests. Every one shows its numerator and denominator, and reads "Not
measured" when nothing was completed. Rounds are compared only on the assistant and question pairs completed in both,
with pairs flagged when the notes record a different model or mode. The samples are small and answers vary between
runs, so the page never says why a number moved.

"Other products named" reads the notes for the products listed in the code. A product that isn't on the list isn't
counted, and being named isn't being recommended.

## The file

UTF-8 CSV with these columns in this order, the same as the Selestial AI Visibility tracker's export. A byte-order mark
is fine.

```
Date,Round,Assistant,Question,Result,Direct citation,Notes
```

The server reads the file again when it is committed, and refuses:

- the whole file for a wrong header, an unclosed quote, more than 256 KB or more than 300 rows;
- a row for an unknown label or question, a date that isn't real or is in the future (New York time), or the same test
  given two different answers in one file;
- notes over 2,000 characters, or holding a formula start (`=`, `@`, `+1`), hidden characters, an email address, a key
  or token, a link to a chat, or an address that isn't a public https page.

Notes are untrusted text. They are shown as text, and only accepted https addresses (and plain hosts after "Sources:")
become links. The export puts an apostrophe before anything a spreadsheet would run and takes it off again on import,
so exporting and importing changes nothing.

## Importing and correcting

1. **Import CSV** shows what the file would do: new, already recorded, a different answer, or can't be read. Nothing is
   written by looking.
2. New tests are recorded. The same test again, in the same file or a later one, changes nothing: no row, no history
   line, no audit entry.
3. A different answer is a conflict. It is left as it was unless you tick it and say why. The import then names the
   revision you were shown; if someone changed the test meanwhile, the whole import stops and nothing is written.
4. **Record a test** and **Correct it** follow the same rules one at a time. **Remove it** is for a test recorded under the
   wrong round or question.

`aiTests` holds one row per series, round, assistant and question. `aiTestChanges` is only ever added to: who, when,
what it said before and after, why, and the file it came from.

## Who can see it

`growth.read` to view and export, `growth.edit` to record, correct, remove or import (`convex/aiRecommendations.ts`,
checked on the server). No company, cleaner or visitor can reach it. `/sales/` is disallowed for every crawler and needs
a staff sign-in, and nothing here appears on a public page, in the sitemap or in llms.txt.

## Checks

```bash
npx vitest run convex/lib/searchVisibility convex/aiRecommendations.test.ts
```

```bash
GROWTH_SCREENS_OUT=tests/fixtures/growthScreens.json npx vitest run convex/growthScreens.test.ts
```

```bash
node tests/visual/growth.mjs docs/screenshots/growth search
```

The last one draws the section from made-up sample rows and works it with a keyboard at desktop and phone widths.
