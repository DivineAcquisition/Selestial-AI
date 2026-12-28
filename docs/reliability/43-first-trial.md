# The first trial: found when one person is stopped, and never called fixed too soon

Added December 27, 2026. What each check looks for is in `docs/operations/02-incidents.md` (`client_failures`,
`agent_work`, `setup_health`); how screens report is in `04-errors.md`.

## The promise at each step, and the record that proves it

| Step | Proved by | If it goes wrong |
|---|---|---|
| Company created | the company and its Owner; `companySetups.milestones.startedAt` | `signup.company` report → `client_failure_blocking` |
| Answers saved | `companySetups.revision` | `setup.save` report; edits stay on the device and as a server draft |
| Trial started | Autumn's record, copied to `billingAccounts`; the company's `plan` | `setup_access_missing`; `purchase_not_applied` for a paid page |
| Workspace built after it | `attempt.state = "built"`, `build.activationId` | retried 3 times, then `setup_build_failed` |
| First result | `milestones.firstUsableAt` | `agent_task_failed`, `agent_task_not_started`, `agent_task_lease_expired`, `setup_draft_failed`, `setup_no_result` |
| First result opened | `milestones.firstOpenedAt` | `app.render` report |
| Published page | a published version at a working address | `published_form_broken`. A saved draft is not a live page |
| First agent action | `milestones.firstActionAt` (hourly catch-up) | `message_unconfirmed`, `message_stuck_queued`, `agent_task_failed`. A queued message is not a delivered one |

Not failures, and never alerted: leaving, going quiet, choosing no plan, waiting on an approval or an answer.

## Who hears

High incidents that need staff go by email to every active admin and support member (or those chosen under Staff ›
Operations › Alerts), grouped, every five minutes. Operations says when nobody would receive the next one, when the
threshold leaves high incidents out, when an alert is undelivered and when a check is stale. `GET /health`, polled by
the Uptime workflow from GitHub, notices a stopped scheduler from outside it.

A report is a signal to look. Nothing reads its area, route or reference as an instruction, and nothing retries, grants,
sends or charges because of one.

## Rollout

1. Merge. The production build deploys the backend, then the site (`scripts/build.mjs`). Every schema change is an
   optional field or a new literal, and the previous site keeps working against the new backend.
2. Staff › Operations: within 15 minutes “New companies' setup” shows a check time, no “Alerts have nobody to go to”,
   and `/health` still answers `{"ok":true}`. The first run may open incidents for older companies: they are real records.
3. A controlled check in a Selestial-owned test company, never a customer's: with the browser's network tools, block one
   `setup:save` answer, press “Tell Selestial”, and confirm the alert email arrives. Then finish the trial journey.
4. `SELESTIAL_RELEASE` on the production backend puts the release on each incident. It is not set by the build today.

## Rollback

Revert the commit and deploy. Delete `incidents` and `monitorChecks` rows of the new kinds and check
(`client_failure_blocking`, `agent_task_not_started`, `setup_*`, `published_form_broken`; `setup_health`) and clear
`incidents.closedQuiet` and `opsSignals.reference` **before** deploying the older schema, or it is refused.
