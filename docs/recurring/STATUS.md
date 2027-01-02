# Recurring: where the build stands

Branch `claude/eloquent-noether-70sc2r`, from `625730c0` (the brief's own reference revision; `HEAD` had no newer commits).
Nothing here is deployed. Live collection, production and real recipients are untouched.

## Supplied files

`Selestial-Recurring.html`, `recurringWorkspace.ts`, `recurringWorkspace.test.ts`, `recurring.js`, `model.test.cjs` and
`pressure.cjs` did not arrive in the build environment. The brief covers that case ("In the absence of any attachment,
implement the full brief below"), so screens follow its written specification and the app's own White Glass design.
Still to do when they arrive: compare the screens with the HTML, and the one-client query with `convex/recurring.ts`.

## Decisions taken

| Decision | Why |
|---|---|
| One index row for each plan, from either source (`recurringPlanIndex`), refreshed in a step of its own | The two sources keep their own rules. Nothing bills or books from the index |
| A change runs through the source's own handler, after a preview it is bound to | One writer for each operation |
| `RECURRING_WORKSPACE` off by default | With it off, no hook writes anything and every existing screen works as before |
| Tests run on convex-test and on a throwaway Convex backend on this machine | The shared sandbox passes some traffic on to production (`MOVED_TO`), so it fails the brief's own isolation rule |

## Phases

| Phase | State |
|---|---|
| 0 Baseline and map | In progress |
| 1 Read model and controls | In progress |
| 2 Pages | Not started |
| 3 Schedule changes | Not started |
| 4 Money | Not started |
| 5 Customer link, notices, agents, health | Not started |
| 6 Testing | Not started |
| 7 Recovery and release proposal | Not started |
