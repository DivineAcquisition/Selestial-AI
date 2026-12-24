# Recruiter: several roles at once

**Status: built December 21, 2026 on `claude/sharp-edison-nq44na` and released to `main` at `487406f` the same day
(production deployment of the site at 17:35 UTC; see docs/agents/ownership-reliability-review.md, Release).** Backend and
component behavior are tested against simulated providers. No email went through a real provider, and the screen
has not been exercised in a signed-in browser.

Where: Recruiter › Hiring setup › Roles (`/app/agents/recruiter/hiring-setup#roles`), above the existing Hiring needs
list. The Owner edits and the Manager reads. Pay amounts are not set here; they stay with Hiring setup's pay approval.

## One role definition

`convex/lib/recruiter/roleDefinition.ts` is the only description of a role (up to 10 in one list). It is used by the role list, by
Activation's role draft and by the Recruiter-path hiring brief:

| Field | Control | Check |
|---|---|---|
| Role name | text | required, at most 120 characters |
| Employee or contractor | single choice, per role | required; never defaulted |
| How many people | number | whole number from 1 to 500 |
| Kinds of cleaning | multiple choice (the company's service categories) | at least one |
| Location | text | required, at most 200 characters |
| Days | multiple choice, Monday to Sunday | at least one |
| Shift | single choice: daytime, evening, overnight, flexible | required |
| Pay basis | single choice: hourly, share of the job, per job, salary, not decided | required; share is refused for employees |
| Must-haves | free text, one per line | at most 10, 60 characters each |

`needFieldsFor` turns a definition into the role's `hiringNeeds` fields: its application questions (transport; own
supplies for contractors; evenings or overnight when the shift needs them; same-day turnovers for short-term rentals)
and its screening criteria. None of these criteria is fixed: a person reviews availability and experience, and only the
Owner can make a requirement fixed, in Hiring setup. The new `hiringNeeds` fields (`roleKey`, `schedule`, `payBasis`)
are optional.

## Mixed or unknown workforce

`engagementFromFacts` reads what the company said about its workforce:

- employees only, or contractors only: that engagement, confirmed;
- both, or subcontractors: **ask**. Activation's role draft waits with "Set up your roles" and the general hiring
  brief refuses. Nothing turns a mixed workforce into one employee vacancy. Saving roles in the list wakes the
  waiting work;
- nothing said: a draft is made with engagement and openings marked unconfirmed (`provenance`), so the role can't
  open until the Owner chooses both. This keeps the existing single-role automation working.

## What saving does

`recruiterRoles.save` (Owner, revisioned, so a second tab can't overwrite the first) checks every role and writes
nothing if one is invalid. For each role it:

1. creates the role as a draft, or updates a draft role. A role that is open, paused or closed is kept as it is.
   An update keeps questions and criteria added elsewhere, and clears a pay amount that no longer fits the pay basis;
2. gives the role its own application form (a draft until the role is published);
3. prepares the role's own agreement draft from the company's templates (`prepareAgreementFor`): a contractor
   agreement or an employee offer. Missing terms stay visibly marked, and an edited or sent agreement is never
   touched.

Saving the same list again changes nothing and makes nothing new. Roles left out of a save stay in the set; to stop
hiring for one, close it in Hiring needs.

Publishing a role and sending any agreement for signature still go through their existing reviews.

## Links and the email to the Owner

`hiringRoleSets` keeps the list, each role's form and agreement, and the one notice about them.

A role's application link is shown as live only when the company is active and has a handle, the role is open with
public applications on, links can be signed, and its form is published. Otherwise the list says why it isn't live.

When **every** role in the list has a live link and an agreement draft, the Owner gets one email (`recruiter_ready`,
the existing member notice with its dedupe key). It lists each role's application link and says that the agreement
is ready for review **in Selestial**. Agreements are never attached or linked publicly.

The email's state is shown beside the list: sent, on its way, not known yet, or didn't go. "Send the email again"
appears only when it didn't go, and sends a new notice under a new key (`…:retry1`, `…:retry2`). It does not rebuild,
duplicate or overwrite any role, form or agreement. A delivery that isn't known yet can't be retried, so it can't go
twice.

## Verification

- `convex/recruiterRoles.test.ts`: the acceptance scenario (3 evening commercial contractors and 1 daytime residential
  employee), with separate role details and screening, two agreement drafts of the right kinds, two forms, no link or
  email before publishing, each link resolving its own role, one email, and a retry after a failed delivery that
  creates nothing new. It also covers validation, stale tabs, updating drafts, keeping published roles, unusable links,
  and the Manager's read-only view without pay.
- `convex/activation.test.ts`: a mixed workforce waits and is woken by saving roles; an unknown one is drafted and
  can't open until engagement and openings are chosen.
- `src/components/app/recruiter-setup/role-list.test.tsx`: the right control for each field, and the Manager view.

## Not done

- Recruiter's standalone guided setup (`recruiterOnboarding`) still prepares one role. A Recruiter-only company adds
  more in the role list, and "Work on this role" opens any of them in the setup workspace.
- No real email provider was used. Delivery states come from the existing notice pipeline.
