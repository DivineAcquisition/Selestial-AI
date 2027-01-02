# How a page in the app is laid out

One way to find, open and act on a record, wherever it is. The look is [White Glass](../design-system/11-white-glass.md); sizes, the top bar and layers are [Layout](../foundation/07-layout.md). This page says what goes where and which part draws it. What has been moved to it, page by page, is in [route-coverage.csv](./route-coverage.csv).

**State:** the owner approved the pilot (Clients, Applicants, Live Jobs) on January 2, 2027, and the pattern is on every list and schedule in the app. What was left as it was, and why, is in the coverage file.

## Five kinds of page

| Kind | The top of it answers | Built with |
|---|---|---|
| Overview | What needs a decision, then what is moving, then what came of it | each agent's own home |
| List or schedule | Which records, and how to find one | `src/components/app/records/` |
| Full record | Who or what this is, and its next step | the record's own page |
| Conversation | What was said, and the reply | Chat and Inbox |
| Guided task | One question at a time | setup and "new" pages |

## The name of a page

`PageTitle` in `records/title.tsx` draws it: a short trail, the name the navigation gives the page, and under it, in a few words, what the page finds today ("5 need you"). The name never changes. `RecordHeading`, `PageHeader` and the older `Answer`, `Headline`, `SmallHeadline` and `DispatchHead` all draw it, the last four when they are given a `page`. Without one they are for a page that isn't a list: an agent's home, a record, or a question in a guided task, where the sentence is the heading.

Tabs of any kind are white pills on the lavender tray (`VIEW_TRAY` and `viewPill` in `glass.ts`): `RecordViews`, `ViewTabs`, `PageTabs` and `Pills`. The one in use slides into sight by itself on a phone.

## A list of records, top to bottom

1. **`RecordHeading`**: a short trail and the page's name, both read from the navigation registry. The name never changes. A sentence that changes ("5 need you") is a view's count instead. At the right, one main press that *creates* (New client, Add applicant, New visit), and everything else behind three dots.
2. **`RecordViews`**: the ways to look at the list, each with its count, as white pills on a lavender tray: what needs a person first, then All, then the parts. The owner asked for this look to stay. The server's counts are used. A count that isn't known is left out, never guessed.
3. **`RecordBox`**, one white box, with in it:
   - **`RecordTools`**: the search, always shown and named, with **Filters** to its right saying how many are on. Date, order and List / Board / Map come after, at the right.
   - **`RecordFilters`**: what is hiding records, each with a press to take it off, and Clear filters.
   - **`RecordRows`** of **`RecordRow`**: who it is and one detail, two facts, and **`RecordStatus`** near the right edge. Violet with a hand is a person's turn. Nothing else is coloured, and every status is words and an icon.
   - **`RecordCount`**: how many are shown, out of how many. Where the server sends only the newest, it says so.

The columns follow the width of the *box*, not the screen: with little room the two facts go under the name.

## The open record

`RecordSplitView` in `src/components/app/records/inspector.tsx`.

- **Nothing opens by itself.** A person or a link opens a record. Closed, it leaves no empty column.
- **Beside the list** once the page itself has 56rem of room, so a folded sidebar counts. It is a named region and not a dialog: the list stays in use. All of it is on the screen, and its end scrolls clear of the round Chat button.
- **Over the list** with less room: a full-height sheet with the way back at its top. It is a dialog, so the keyboard stays in it and the menu and Chat are out of reach until it closes.
- **It is in the address.** Opening adds one step to go back from; moving to another record, and closing, add none. Back closes it and a link opens it.
- **For a page that opens its own rows**, `RecordBeside` in `records/beside.tsx` is all of this in one part, with a link to copy.
- **The keyboard** goes to the record a person opens, and back to its row when it closes, or to the row that took its place. Escape closes the top thing only: a menu, a dialog, a form inside the record, then the record. Live changes never move the keyboard.
- **Half-written words are asked about** before the record goes (`useUnsaved` in `records/unsaved.tsx`), whether by another row, Close or Escape. The browser's Back button and a reload are not caught.
- **`NextStep`**: whose move it is, what comes next and the one press for it. "Dispatch suggests" asks for a yes, "Dispatch is on it" is work under way, and only what the record says is done is called done. An agent is named only when the record says it is theirs.
- A record that takes the whole page and leads back to its list, such as a deal in the Pipeline, uses `RecordSplit`.
- The page's press makes a record. The open record's press changes that one (Book a visit, Book the interview, See the offer). Deep editing is on its own page, one press further.

## Rules that don't bend

- The sidebar, the top bar and the navigation registry aren't part of this. Nothing here changes them.
- What a person types to find someone stays out of the address unless the page already kept it there (Clients does; Applicants and Live Jobs don't).
- Feature code keeps its own questions, actions and words. The shared parts only draw.
- Approval holds, confirmations, retries and errors stay as they were.

## Agreed differences

| Where | What | Why |
|---|---|---|
| Applicants | `?peek=` opens someone beside the list, `?open=` is still their own page | Home, Chat and emails already link to `?open=` |
| Live Jobs | The map's own list steps aside while a visit is open | The map stays the larger of the two |
| Live Jobs | On a phone the visit comes from the bottom, not the side | It is the sheet the map already used, and it shares it with the map's list |
| Live Jobs | The panel has its own top, with previous and next | A day is worked through in order |
| Agents' homes, Home, a client's or a cleaner's page | The heading is a sentence | These are overviews and full records: what needs a decision comes first, in designs the owner chose |
| Calendar | Its days and views are in the same row as its name | The week needs the height |
| Live Jobs | The heading says "Live Jobs" | It is the navigation's own name for the page |

## The sidebar

`node tests/visual/records-shots.mjs <folder>` photographs the pilot pages with the sidebar open, folded and as the phone's menu, and writes its markup, size and place to `sidebar.json`. Run on two revisions, the two files are the proof that it didn't change.

## Adding a page

Give it a row in [route-coverage.csv](./route-coverage.csv); `src/lib/app/route-coverage.test.ts` says when one is missing. Use the parts above rather than a heading, tabs or a side panel of its own.

## Checking a page

- `npx vitest run --config tests/journey/sweep.config.ts tests/journey/every-page.sweep.ts` : every page as the Owner of a working company, on a desk and a phone. `every-redirect.sweep.ts` follows the old addresses.

- `node tests/visual/records.mjs` : every state at five widths, an accessibility scan, and the keyboard.
- `tests/journey/records.journey.ts` : a cleaner found, a visit booked and an interview set, over the real functions.
- A page's own tests, and its row in [route-coverage.csv](./route-coverage.csv).
