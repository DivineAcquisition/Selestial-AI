# Branches and Supervisors

Phase 6. **Built and tested, not released.** One feature, `team_governance`, for Expand (up to 3 locations, or what an Enterprise contract says). The Owner
chose on December 26, 2026: branches across the whole platform, a new Supervisor role, and limits for Managers and Office too.

## Branches

- A company with no branches works as one, as before. Adding a second names the first, which is the **main** one.
- Every client, site and cleaner that names no branch belongs to the main one, so **no record was rewritten**.
- A site is in its own branch, or its client's. A client is in its own branch and in every branch it has a site in. A cleaner can work for several.
- Everything else follows what it is about: visits, invoices, messages, requests, cases, agreements.
- The Owner, and anyone not limited, can **look at one branch** from the sidebar. Every screen then shows that branch, and a client, site or cleaner added
  while looking at it goes there.
- The main branch can't be closed. Another closes once nothing is in it.

## Limiting a person

The Owner limits a Manager, Office member or Supervisor to branches, sites or both, under Settings › People. It takes effect at once.

**It is held in one place.** `convex/lib/builders.ts` gives a limited person's function a database that holds only their part
(`convex/lib/branches/scope.ts`). It applies to every function there is and every one added later.

- **Reads** leave out what isn't theirs.
- **Changes** read the whole company, so a check for a double booking or a repeat stays true. They are refused when anything in the request, however deep,
  isn't theirs, and when they would change another branch or something the whole company shares (services, templates, settings).
- **Notices** are only about their records. They get no company-wide digest.
- Not for limited people, because each covers every branch: Company Chat, connected assistants, workflows, Marketing, Prospector, hiring and administration.
  Their menu and search leave these out.
- The limit doesn't depend on the plan. If the company leaves Expand, or the feature is withdrawn, limits stay until the Owner lifts them.

**Every kind of record has a place** in `convex/lib/branches/rules.ts`, all 495. A new one fails a test until someone places it, and until then a limited
person doesn't see it.

## Supervisor

- Runs the buildings they are given: shifts, offers, call-outs, crews, closed days, inspections, supplies and work orders. They have a workspace of their own.
- **Closed by default.** A Supervisor reaches only functions marked `supervisor: true`. `convex/supervisors.test.ts` lists them, so opening another is a
  decision. None holds a price, pay, margin, payment or setting.
- **Never decides on their own exception.** They can't approve a work order they asked for. Offering a shift on a closed day, outside the agreed hours, or past
  the weekly hours mark goes to an Owner or Manager instead, as one task.
- Reads a building's details and what was agreed, and can't change them.

## How it is tested

`convex/branches.test.ts` has two branches and a client with a site in each. An Austin-only Manager is given Dallas ids in:

- **every workspace read** (1,052 calls, with and without filters): none may name anything from Dallas. The Owner's one-branch view is held to the same;
- **every workspace change that takes an id** (178 calls): none may succeed, and no Dallas record may differ afterwards.

Both run over whatever functions exist, so new ones are covered.

## Release and rollback

- **To try it:** on a backend with sandbox billing, set `UNRELEASED_FEATURES=team_governance` with a test company on Expand.
- **To release:** `team_governance` to `built: true` in `convex/lib/billing/catalog.ts`. It is already a row in the plan comparison.
- **To withdraw:** back to `false`. Branches and limits already set keep working; no new ones can be made.
- **Don't revert the code while anyone is limited or is a Supervisor.** An older version ignores limits, and doesn't know the role. Lift the limits first.
- New table `branches`; new optional fields `members.scope`, `customers.branchId`, `properties.branchId`, `cleaners.branchIds`; new role value `supervisor`.

## Limits

- Records about a client as a whole (its notes, agreements, a contract over several sites) show to everyone who has one of its sites.
- A new inquiry, or a text from an unknown number, belongs to no branch yet, so only people without a limit see it.
- The list of who could take a shift is worked out from what the person sees. Offering checks the whole company again, and refuses a clash.
- A limited person's lists read more to fill a page. They haven't been timed on a live backend with many records.
- Services, prices, agreement templates, business hours and tax are the company's, not each branch's.
- Screens: [settings](screens/branch-settings.png), [a person's access](screens/branch-access.png), [a Supervisor's building](screens/branch-supervisor.png).
