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
| Quality standards inheritance (logic only, editor pending) | `src/lib/app/quality-standards.ts` (editor: `screens/quality/standards.tsx`, not yet merged) | A service (or client or property) standard lists each requirement it inherits from the company default, using `InheritedField`. **Customize here** copies it under the same id, **Use the shared value** removes the copy, and a waiver needs a reason. Raw requirement ids are never shown; new ones are generated. The pure functions are tested against the server's own validation (`checkedRequirements`). No backend change. |
| Checklist stale-save guard | `convex/dispatchOps.ts` `setChecklistTemplate` (`expectedVersion`), Dispatch Playbook | Editing a checklist sends the version it started from. A save made over someone else's newer version is refused, with a message saying so. This is tested in `convex/dispatchCore.test.ts`. |

**Held back to avoid a clash.** The other session's branch (`claude/dreamy-wright-gmw0zl`, not yet on `main`)
changes the same Quality standards editor: save state, leave-page warning, discard confirmation. The inherit,
customize and restore editor is applied on top of that version only once it is on `main`. Until then, `main` has
the tested logic (`quality-standards.ts`) but not the screen.

## Progress log

(newest last)
