# Checklists: from the service to the crew, the office and the customer

One checklist, one set of records. Every screen groups and counts it with the same pure functions
(`convex/lib/checklist/areas.ts`, re-exported to the app by `src/lib/app/areas.ts`) and draws it with the same parts
(`src/components/checklists/areas.tsx`). Each audience has its own small wrapper, given only what it may see.

## Areas

- An area is an issued id (`checklistItems.areaKey`) or, for older rows, the trimmed section name. No name is "General".
- Areas are shown in first-seen order and tasks keep their order. Two areas that share a name but not an id stay two.
- A row is known by its record id. Test ids carry its place in the list; nothing else does.
- Counts are done, skipped with a reason, and left. A full bar reads "4 of 4 reviewed", never "done".

## Templates

- A published service's checklist is filed under `svc:<service key>`; one saved by name is filed under the name.
- The editor carries the `templateId` it opened. The company, the service and the newest version are read from that
  record, so a save or "Stop using" lands on that checklist. `expectedVersion` (0 for a new one) refuses a stale save.
- Publishing a service again updates its checklist only when its included tasks changed. A price change leaves a
  checklist edited in Dispatch alone (`checklistTemplates.edited`).
- A visit keeps the checklist it was given. `dispatchOps.setChecklist` changes one visit's own list: kept tasks keep
  their record and photos, a contract's task or a photographed one can't be dropped, and
  `jobs.checklistCustomized` says the list is no longer the saved version.

## An area's own rule (opt-in)

Two switches per room in the Dispatch editor, off for every checklist saved before them:

- **Before and after photos of this room.** Only a photo of that area counts (`evidence.areaKey`).
- **The crew lead confirms this area.** Complete needs both photos and every task answered; Partial and Not done need
  a note. With no lead on the visit, whoever is on it confirms.

They are copied to `checklistAreas` when the visit is made. A contract's dated tasks still replace the service's list;
its zones take the rule of the service's area with the same name. An area nobody confirmed stays visible to the office
and Quality, however the crew submitted.

## Answers and conflicts

`checklistItems.revision` counts every answer. A change names the revision (and state) its screen showed; when the
record moved on, it is refused with who answered and their reason, and nothing changes. The same answer again is
harmless. Pages that send neither still work, but can't replace someone's skip reason.

## Photos

| Limit | Value |
|---|---|
| Before, after or issue photos of the visit | 30 of each, as before |
| Photos of one task | 10 |
| Before or after photos of one area | 10 of each |
| Photos on one visit | 600, always keeping room for every one still required |
| Tasks on one saved checklist | 200 |

Checklists and photos are read up to 1,000 rows, so a visit issued before these limits is read whole.

## Links

The checklist link works the list, its task photos and the lead's confirmation. It adds no before or after photo; the
page says where to add them. A photo link shows and adds its own kind only. A focused link is given its own task's
photos and never the crew's other photos, the way in, the pay or the reports.

## The customer

`convex/lib/checklist/customerScope.ts` builds the visit page's "What's booked" from the pinned service version, the
extras on the visit's quote or plan, and the client's own contract tasks. It never reads the crew's words, so none can
leak. A typed scope, an imported visit or a correction gets one sentence instead of a guess. The office's own tasks for
a property are not shown. A cancelled visit, or a closed link, shows no scope.

## Tests

```bash
npx vitest run convex/checklistIntegrity.test.ts convex/customerScope.test.ts src/lib/app/areas.test.ts src/components/cleaner/checklist.test.tsx
```

```bash
JOURNEY_SHOTS=./checklist-shots npm run test:journeys -- tests/journey/checklists.journey.ts
```

The journey runs the real pages in Chromium over the real server functions in `convex-test`, with real uploads and the
mock text provider. It is not a deployed Convex backend, and sign-in is a stand-in.

## Under load (December 28, 2026)

Run on the sandbox's real Convex backend, with phones on live connections and made-up records that were deleted after.

- 60 tasks, each skipped by two phones at once with different reasons: one answer kept every time, the other told.
- 24 photos of one task at once: 10 kept. 40 before photos at once: 30 kept. One photo sent 8 times: one record.
- 200 photo tasks in 40 areas filled to 600 photos: finished and submitted with no false skip. The phone page opens in
  about 0.4 s, the office drawer in 0.6 s, Quality's review in 0.3 s.
- 24 check-ins in one instant and 600 page loads, 60 at a time: no errors.
- Both cleaners tapping Submit five times at once: one report each and one review per round.

Live Jobs reads every task of every visit on the day. About 150 visits of 200 tasks each passes Convex's limit of 32,000
records in one read and the screen fails; 200 visits of 40 tasks is well inside it.
