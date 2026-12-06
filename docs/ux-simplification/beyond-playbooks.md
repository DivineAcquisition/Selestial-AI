# UX simplification beyond the Playbooks

A companion to `README.md` in this folder, written by a second session that worked in parallel. It is kept in its own
file so the two sessions never edit the same lines. Read `README.md` first: it owns the Playbooks, the shared
`src/components/app/agentic` library, the browser checks and the change history.

## How the two pieces of work were combined (December 6, 2026)

Both sessions simplified the same agent Playbooks. `README.md`'s version reached `main` first and has more behind
it: change history, browser checks, and audit fixes across the app. The merge therefore keeps `main`'s version of
every file both sessions changed. This session's own guided component library (`src/components/app/guided`) and its
Playbook rewrites were dropped, so there is one library, `agentic`.

What this session added that `main` did not have, ported onto `agentic`:

| Piece | Where | What it does |
|---|---|---|
| Contextual chat starters | `src/lib/app/chat/starters.ts`, `chat/thread.tsx` | The chat panel's empty state offers starters for the page you're on (each agent and shared page), then the general ones. A starter fills in the message box; nothing is sent until the person sends it. |
| `AskAbout` ("Ask Selestial") | `agentic/ask.tsx`, `chat/chat-context.tsx` (`ask`, `prompt`, `clearPrompt`) | A button beside a business object that opens a new chat in the side panel with a prefilled message the person edits and sends. It renders nothing outside the workspace. It is on Services, Clients, Cleaners, Schedule, Inbox, Agreements and Integrations. |
| Quality standards inheritance | `src/lib/app/quality-standards.ts`, `screens/quality/standards.tsx` | A service (or client or property) standard lists each requirement it inherits from the company default, using `InheritedField` ("From company settings"). **Customize here** copies it under the same id, **Use the shared value** removes the copy, and a waiver needs a reason. Raw requirement ids are never shown; new ones are generated. A change shows a `ChangeReview` that says saving sends nothing. The pure functions are tested against the server's own validation (`checkedRequirements`). No backend change. |
| Checklist stale-save guard | `convex/dispatchOps.ts` `setChecklistTemplate` (`expectedVersion`), Dispatch Playbook | Editing a checklist sends the version it started from. A save made over someone else's newer version is refused, with a message saying so. This is tested in `convex/dispatchCore.test.ts`. |

**Applied after the other session's version.** The other session's branch (`claude/dreamy-wright-gmw0zl`) changed
the same Quality standards editor: save state, leave-page warning, discard confirmation. The inherit, customize and
restore editor was held back until that version was on `main`, then built on top of it. It keeps that version's
behavior and words exactly ("You have unsaved changes.", "Draft saved. Publish it to use it on visits.", Save off
until something changes, the leave-page warning, "Discard this draft?" with "Keep the draft"), and passes its browser
check.

## Progress log

(newest last)

- **Dec 6, merge.** `main` kept; this session's additions ported onto `agentic` and pushed to `main` (`4e5332ef`).
- **Dec 6, daily work and phones.**
  - **Shorter activity lists on agent overviews.** A shared `ShowMore` (`agentic/more.tsx`): the newest few show,
    and "Show N more updates" opens the rest in place. The rest stays in the page, hidden. It's used on Care, Quality,
    Sales, Recruiter and Retention. One name for every agent's activity: "What Sales has been doing" and "What
    Dispatch has been doing" (were "What Sales did", "What Dispatch did").
  - **Sales Pipeline board.** On any content width under about 1,340 px (normal beside the sidebar), the five
    columns overlapped: each column had a 16rem minimum, but the grid squeezed it narrower. The columns now keep 16rem
    and the board scrolls sideways inside itself.
  - **Pages that scrolled sideways on phones.** Screen-reader-only text inside a sideways-scrolling table or board
    escaped the scroller, because no ancestor was positioned, and widened the whole page: Recruiter's application
    forms by 194 px, the Live Jobs board by 152 px. One rule in `globals.css` makes every `overflow-x-auto` area
    positioned, so its content stays inside it. It's in the base layer, so position utilities still win.
  - **Long labels on phones.** Recruiter's interview calendar notice and the setup checklist's sentence badges now
    wrap instead of spilling. The "Include in recruiting / Ignore / Open in Gmail" buttons wrap on a narrow row.
  - **How this was found.** Every screen the tests render (92 screens) was drawn with the built CSS at 1280 px and
    390 px (184 renders). Each render was checked for page-level sideways scrolling and for content spilling out
    of its box. After the fixes, no render scrolls sideways.
  - **Left for the other session**, in files its pending branch changes: HighLevel's confirm button (a 34 px spill on
    phones), the coverage form (10 px), and the finance setup sentence "maps to a QuickBooks account for when that
    sync is built", which describes something that isn't built.
  - **Checks.** Typecheck clean; eslint clean on the changed files; 3,184 tests passed. One run had a single failure
    in `convex/google.test.ts`, which passes on every run alone (4 of 4, with and without these changes) and isn't
    touched here: a timing-sensitive test under load. All 32 browser interaction checks pass.
- **Dec 6, Quality standards editor.** Built on the other session's editor once it was on `main`. A service, client
  or property standard now shows what it inherits from the company default, each with **Customize here**, **Use
  the shared value** and a waiver that needs a reason. The added requirements are listed separately, and internal ids
  are gone. "How strict" is a two-choice control with a sentence for each choice, instead of a bare select. A new
  render test (`standards-editor.test.tsx`) covers the inherited view, hidden ids, no "unsaved" before an edit, and
  Owner-only publishing. Checks run on the merged result: typecheck clean, eslint clean, quality tests pass, and all
  44 browser interaction checks pass, including the other session's standards check.
- **Dec 6, the items left open.** With the other session's branch fully on `main`, these were fixed here.
  - **HighLevel's confirm button** ("Connect *location* to *company*") wraps on a narrow screen instead of running
    34 px past its box.
  - **Coverage hours.** The opening and closing time fields wrap onto two lines on a narrow screen instead of
    spilling 10 px.
  - **Finance setup** no longer says each expense category "maps to a QuickBooks account for when that sync is
    built". There is no QuickBooks mapping anywhere in the product, so the sentence described something that isn't
    there.
  - **Two tests that failed only under full-suite load.** `convex/google.test.ts` "connects each tool…" was a race in
    the test: adding a Drive folder schedules an access check that refreshes Drive's token, and the fake Google answers
    every token request with the newest connection's scopes, so a check still running while Calendar connected stored
    Calendar's scopes on Drive. The test now lets the check finish first, as the disconnect test already did. Real
    Google answers each refresh with that grant's own scopes, so the product isn't affected.
    `convex/dispatchCore.test.ts` "three-cleaner" takes about 2.6 s alone and went past the 5 s default under load. It
    now has a 20 s limit, as other heavy tests in `convex/` do.
  - **Checks.** Both screens redrawn with the built CSS at 1280 px and 390 px show no spill and no sideways scroll.
