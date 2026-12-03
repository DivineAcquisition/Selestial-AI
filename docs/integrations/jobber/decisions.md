# Jobber integration: owner decisions

Agreed December 3, 2026, before Phase 1 (discovery). These decide scope; anything not listed here is not
authorized, and unanswered points never enable external writes or customer communication.

| Topic | Decision |
|---|---|
| How Jobber and Selestial work together | Jobber manages its operational records; Selestial can make **selected changes** within owner-set permissions. Connecting never starts a migration. |
| First-version outcomes | All four: quote follow-up and bookings (Sales), visits and cleaner assignments (Dispatch), inactive and at-risk customers (Retention), completed work and service issues (Care, Quality). Onboarding import is included. |
| Agent authority | **Execute supported actions within configured permissions.** Each action type is off until the owner turns it on; only writes backed by a verified Jobber mutation are offered. |
| Schedule ownership | **Selestial owns new work only.** Existing Jobber jobs and visits stay owned by Jobber: agent changes to them are written to Jobber and shown as done only after Jobber confirms. Work booked through Selestial lives in Selestial's calendar. Dispatch must check both calendars before assigning a cleaner, so nobody is double-booked. |
| Customer messages | Sent through **Selestial's connected messaging** (HighLevel, Quo, Gmail, Selestial texting) under its consent rules, after checking reply history there. Never through Jobber. |
| Jobber team members | **Suggested matches** to existing Selestial cleaners; the owner confirms each link. Nothing is created automatically. |
| History | **12 months plus everything upcoming**, as context only. Past records never trigger outreach. |
| Disconnect | Sync stops and pending agent work is cancelled immediately; the **owner chooses** to keep the imported records as a read-only snapshot or remove them. |
| Plans | **Paid plans only**, through the existing entitlements. |
| Invoices and payments | **Read-only.** Selestial never creates, charges, or changes invoices or payments, and never records the same revenue twice. |

## Follow-ups that depend on these decisions

- **Developer Center scopes:** the app is read-only today. Write scopes are added, while the app is in Draft,
  only for the mutations verified in the Phase 1 capability matrix.
- **Gallery:** images 2 and 6 in `gallery/` say Selestial changes nothing in Jobber. Redraw them once
  approved actions are built and tested.
- **Still open:** one Jobber account per Selestial company (assumed for now); which Jobber reminders or
  automations each company already runs (asked during setup, since the API cannot be relied on to report them).
