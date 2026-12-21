# Agent ownership and reliability review

Branch `claude/sharp-edison-nq44na`, starting at `5d88eea` (Billing: confirm purchases from Autumn's invoice list).
Everything here was verified with local tests against simulated providers. While the work was done, no production data,
deployment, campaign or recipient was touched, and no production flag was read or changed.

## Release

On the owner's instruction, the branch was fast-forwarded to `main` at `487406f` on December 21, 2026 (PR #377, recorded
as merged). That was before the holds in the per-agent table below were cleared.

- CI passed on the commit, both on the pull request and on `main`.
- Vercel deployed it to production at 17:35 UTC. The post-deployment probe reported the backend, public site and sign-in
  as fine. The probe checks availability only; none of this branch's behavior was exercised in production.
- Whether the Convex backend was deployed with the site depends on `CONVEX_DEPLOY_KEY` in the production build, which
  was not checked here. The production build log answers it: `scripts/build.mjs` prints "The backend is not deployed"
  when the key is missing. Until the backend is deployed, the new schema and functions are not live.
- Not run in production: `internal.activation.repairMissingWork`. Run it per company, dry run first.
- Still unverified in production: delivery through a real email or SMS provider, the Recruiter role list in a
  signed-in browser, and the owner-facing wording of the emergency stop.

## What changed

| Area | Defect found | Change |
|---|---|---|
| Approvals | An approved runtime action ran with only a subset of the gate's checks: Off, the action's lane, the hand-off contract, what the tool needs connected and send caps were not checked again, and the recipient was not bound. A lent tool resolved by name could reach a same-named tool. | `approvals.ts` runs the gate's own helpers at execution. The step records the tool's owner (`toolAgent`) and a recipient fingerprint (`recipientKey`); a changed tool, recipient, preview or amount refuses. |
| Borrowed sends | A send borrowed through `use_agent_tool` only counted against the borrower's cap. | Both agents' caps apply; the lender's row also counts `borrowedSends`. A lender paused or switched off lends nothing. |
| Emergency stop | With the runtime off for an agent, a company stop returned "workflow", so the older automation kept working. Automatic paths and the send-time policy did not read the company or global stop. | `whoWorks` reads the stop first; `authorityFor` reads every agent as paused under a stop (mutations only); `checkSend` refuses every agent message (refused, not held, so resume sends no backlog). People's sends and STOP replies still go. |
| Prospector replies | "Don't send me any more quotes" became a pricing lead; curly apostrophes defeated opt-outs; "Stop please", "No walkthrough please" and "Wrong person, contact our facilities manager" were misread. Opt-outs after the Sales hand-off were not applied by Prospector. | Reader fixed (suppression wins); opt-out or complaint after hand-off suppresses the address before filing with Sales; Sales' opt-out words widened. |
| Activation | `extendActivation` returned early when priorities were unchanged and inserted nothing for a priority whose work could not start, so a retried Build never added it. | Reconciles each time; blocked work for an added priority waits with its next step. `activation.repairMissingWork` (internal, one company, dry run by default) repairs older batches. |
| Capability matrix | Counts were hand-kept. | `docs/agents/capability-matrix.md` is generated from code and held equal by a test. |

## Schema, config and rollout

- Additive optional fields only: `agentRunSteps.toolAgent`, `agentRunSteps.recipientKey`, `agentDailyUsage.borrowedSends`.
  Older rows read as before; an approval on an older step is held to a stricter match (same action and risk).
- Recruiter multi-role setup adds optional `hiringNeeds.roleKey`, `hiringNeeds.schedule`, `hiringNeeds.payBasis` and a new
  `hiringRoleSets` table (in the company export and deletion plan). Existing roles are not migrated or changed.
- No new flags. Existing names involved: `AGENT_RUNTIME_PAUSED`, `AGENT_EVENTS_DEFAULT`, `AGENT_RUNTIME_PROSPECTOR`;
  `UPDATE_CAPABILITY_MATRIX` is a test-only regeneration switch.
- Migration left for review: `internal.activation.repairMissingWork` per company, dry run first, then `dryRun: false`.
- Rollback: revert the commits on `main` (`5d88eea..487406f`); the optional fields and the `hiringRoleSets` table can stay. The stop changes mean a stopped company sends no agent
  message from any path. Confirm that with the owner-facing copy before release.

## Reconciliation

- 100 catalog actions = 91 with an execution path + 9 unavailable. The 91 include 5 person-only decisions
  (`manual_only`: cleaner consequences, decisions after a background check, pay runs, prices/pay/policies, legal/injury/damage/payment disputes).
- Unavailable (no execution path, nothing can switch them on): `dispatch.close_visit`, `dispatch.jobber_assign_visit`,
  `dispatch.jobber_reschedule_visit`, `dispatch.override_time_between_jobs`, `sales.discount_in_band`,
  `sales.discount_out_of_band`, `retention.recover_payment`, `care.apply_fee`, `recruiter.advance_candidate`.
- 39 actions are taken over by the runtime; none is orphaned, no runtime tool names an action outside the catalog or an unavailable action.

## Per agent

Release decisions below were made before the push to `main`. The holds are still open checks, not blocks.

| Agent | Direct | Delegated | Draft | Approval every time | Unavailable | Verified here | Release decision |
|---|---|---|---|---|---|---|---|
| Sales | 6 | 0 | 1 | 1 | 2 | Opt-out reading, stop, shared approval path | Hold for a live provider check |
| Recruiter | 12 | 0 | 0 | 3 | 1 | Added-priority activation, stop at send time, multi-role setup (docs/recruiter/14-multi-role-setup.md) | Hold for a live email check and a browser pass of the role list |
| Dispatch | 8 | 2 | 0 | 0 | 4 | Shared gate, stop | Hold for a live SMS check |
| Retention | 9 | 1 | 1 | 0 | 1 | Borrowed `send_check_in`, caps, revalidation | Ready for review behind existing controls |
| Customer Care | 13 | 1 | 0 | 0 | 1 | Shared gate, stop | Hold for a live provider check |
| Quality | 7 | 2 | 0 | 0 | 0 | Borrowing Retention's tool after controls change | Ready for review behind existing controls |
| Marketing | 11 | 1 | 2 | 0 | 0 | Shared gate, stop | Hold for a live provider check |
| Prospector | 6 | 1 | 0 | 0 | 0 | Reply table, suppression after hand-off, idempotent hand-off | Ready for review; keep `AGENT_RUNTIME_PROSPECTOR` as it is |

"Hold" means the code paths pass locally but nothing was sent through a real provider; no integration is marked verified.

## Not done here

- Section 6's department-by-department live verification, section 7's owner UI wording, campaign UX, and browser
  journeys.
- Recruiter's standalone guided setup still prepares one role; further roles are added in Hiring setup's role list.
- The older workflows' own approval kinds each carry out their work separately; the send-time stop covers their
  messages, but each was not re-audited for the revalidation added to runtime approvals.
- Prospector suppressions use the existing `marketing` scope.
