# Recurring: routes and who may do what

## Pages

| Route | Owner | Manager | Office | Given Revenue | Limited to some addresses | Supervisor, cleaner, outside |
|---|---|---|---|---|---|---|
| `/app/recurring` | Yes | Yes, without money | Yes, without money | Yes | Theirs only, no company totals | No |
| `/app/recurring/plans` | Yes | Yes | Yes | Yes | Theirs only | No |
| `/app/recurring/visits` | Yes | Yes | Yes | Yes | Theirs only | No |
| `/app/recurring/billing` | Yes | No | No | Yes | No | No |
| `/app/recurring/memberships` | Yes | Looks, enrolls | Looks | Looks | Theirs only | No |
| `/app/recurring/new` | Yes | Yes | No | No | Theirs only | No |
| `/app/recurring/settings` | Yes | Looks | Looks | Looks | Looks | No |
| `/c/plan/<token>` | Whoever has the link, for that one plan | | | | | |
| `/staff/recurring` | Selestial's staff only | | | | | |

The server decides each call. The menu and buttons only follow it.

## Functions

| For | Functions |
|---|---|
| Anyone in the company | `recurring.access overview issues plans plan planVisits planActivity visits undecidedDays nextDays`, `recurringChanges.preview`, `recurringControls.list`, `memberships.offers forPlan members current`, `planLinks.forPlan` |
| Day-to-day work | `recurring.takeIssue` |
| Managers | `recurring.prepare setIssueAside`, all of `recurringEnroll`, `memberships.useFor stopUsing changeVersion`, `planLinks.make address end answer` |
| Revenue: the Owner, or whoever they gave it to | All of `recurringMoney` but the two below |
| The Owner | `recurringControls.set`, `recurringMoney.stopCard settleDifference`, `memberships.saveOffer publishOffer archiveOffer adjust settleRefunded`; and letting a client see their bills |
| The link | `planLinks.view ask` |
| Selestial's staff | `recurringHealth.overview tryAgain` |

`convex/recurringRoles.test.ts` calls every one of these as each kind of person, and fails when a function is added and not listed.
Plan changes keep the permissions of their own functions: a Clients plan is a Manager's to change; a Sales plan is changed by whoever
does day-to-day work, as before.
