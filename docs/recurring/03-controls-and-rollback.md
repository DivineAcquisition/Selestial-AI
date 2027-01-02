# Recurring: turning it on, and off again

## The two layers

| Layer | Who | What |
|---|---|---|
| `RECURRING_WORKSPACE` | Selestial, per deployment. `on`: everyone. `chosen`: companies opened one by one (`recurringSweep:open`). Anything else: nobody | The menu, every page and every row Recurring keeps |
| Switches in Recurring › Settings | The Owner, per company, each with a reason | One thing each |

| Switch | Before anyone touches it | Off means |
|---|---|---|
| Show Recurring | On | Nobody can open it. Plans go on |
| New plans | On | None starts here. Plans that run go on |
| Booking visits ahead | On | No new visit. Booked ones stay. Its place is kept, so nothing is lost when it is on again |
| Making invoices | On | No new one. Its date doesn't move, so the month is still there |
| Charging saved cards | On | Nothing new is asked of a bank. What it already has still arrives and is recorded |
| Memberships | Off | No one joins, no benefits are given |
| Changes from clients | Off | Their page shows their plan and nothing can be asked |
| Changes from agents | On | Agents look and nothing more |

Turning a switch on books, bills and charges nothing by itself. The ones that start on are what the app already did, so a company that
never opens Settings sees no difference.

## Before you turn it on for a company

```sh
npx convex run recurringSweep:startDryRun '{"companyId":"<id>","key":"before-<date>"}'
```

It reads every plan and writes one report (`recurringOperations`, kind `dry_run`): plans by source and state, missing clients or
properties, more than one live plan at an address, plans brought in and not started, monthly prices nobody agreed to bill monthly,
cards without permission, and running plans with nothing booked. Plans are named by id only. Run it twice: the same company gives
the same report. Nobody's billing changes because of it, and no old balance is collected.

## Environment variables (names only)

| Name | Where | What |
|---|---|---|
| `RECURRING_WORKSPACE` | Convex | `on`, `chosen` or unset |
| `ACTION_LINK_SECRET` | Convex, already set | Signs clients' private pages |

`BOOKING_AUTOMATIC_CHARGES` and every other live gate are as they were. Nothing here reads or changes them.

## Rolling back

1. **One thing is wrong:** switch that one off in Settings. No deploy.
2. **Recurring is wrong:** unset `RECURRING_WORKSPACE`. The menu item and pages go, and no hook writes. Clients, Sales, Calendar,
   Dispatch and Revenue work as they did: they never read Recurring's tables for what they do.
3. **The code is wrong:** deploy the commit before. The new tables are left where they are and ignored. New optional fields on old
   tables (`jobs.recurring`, `invoices.recurring`, `servicePlans.prices`, `recurringPlans.changes`) are allowed by nothing older, so **keep the
   schema when going back**: deploy the old functions with this schema, or clear those fields first.
4. **A price change was made** (`servicePlans.prices`): older code would book those visits at the old price. Before going back past
   this release, end or finish those changes by hand. `startDryRun` after the rollback is not available; list them first.

Memberships keep billing as ordinary monthly plans if Recurring is turned off: the month's invoice is the plan's. A visit an included one
already pays for is still never invoiced, on or off. No more included visits are given, so **before turning Recurring off for a company with
members, decide what becomes of the ones they were promised.**
