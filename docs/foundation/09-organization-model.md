# Organization model: tenant, roles, areas, and what comes later

Decided December 6, 2026, with no named enterprise customer yet. The aim is a small model that is enforced
on the backend today, and that the larger pieces (branches, custom roles, SSO, provisioning) can be added
to later without a migration that changes anyone's access.

## What exists, and is enforced

| Concept | Today | Where enforced |
|---|---|---|
| **Tenant** | A `company`. Every record carries `companyId`. Another company's id answers exactly like a missing one. | `convex/lib/access.ts` `requireMember`; `convex/lib/builders.ts`; checked against a real backend in `tests/backend/journeys.mjs` |
| **Membership** | A `members` row binding one sign-in to one company, with a role and a status. A person can belong to several companies. | Same |
| **Role** | Owner (everything), Manager (operations and approvals), Office (the queue). Exactly one Owner. | Company builders (`managerQuery`, `ownerMutation`, …) |
| **Functional area** (new) | Operations, Recruiting, Finance, Reporting, Administration. A member with no areas set works in every area their role reaches; every existing member is in that state. | Company builders: each module outside Operations takes its builders from `areaBuilders(area)` (`convex/lib/areas.ts`). `convex/areas.test.ts` fails if a mapped module bypasses it, or if an unmapped module claims an area. Checked with real sign-in tokens in `tests/backend/journeys.mjs`. |
| **Team two-step rule** (new) | The Owner can require two-step verification for everyone. | `requireMember` |
| **Ownership transfer** (new) | The Owner offers the company to an active Manager. The Manager accepts, and the two roles swap in one step. Both sides need a sign-in from the last ten minutes, and the offer expires after 72 hours. | `convex/members.ts` (`offerOwnership`, `acceptOwnership`, `cancelOwnershipOffer`); `convex/areas.test.ts` |

**Role and area together.** The role says how much someone may do, and the area says where. Both must
allow a call. Example: an Office member limited to Recruiting can read applications, but still can't
change hiring settings, because those are Owner-only.

**What areas do not do yet:**

- **No screen sets them.** `members.setAreas` is called directly. This is the agreed progressive
  disclosure: no new admin screens until a customer needs them.
- **Screens are not hidden.** A member limited out of an area sees that area's screens answer "Your access
  doesn't include Finance". Hiding navigation by area is the first UI step, once areas are in use.
- **Mapping is by module.** A module's functions share one area. Where one module mixes areas, the mapping
  picks the dominant one and the role checks still apply. Splitting such a module is a refactor that does
  not change anyone's current access.

## Agents and scheduled work

Agents (Dispatch, Recruiter, Care, …) do not act as a member, so member areas and roles do not limit
them. What limits them:

- the company's per-action authority levels (`convex/lib/permissionCatalog.ts`: off, propose, execute and
  report, execute), set by the Owner;
- the company's pauses, its sending suspension, and the billing lock;
- the plan.

**A proposal waiting for approval is decided by a person, through a company function.** That function's
role and area checks apply to the person deciding. Example: a Finance proposal can only be approved by
someone whose areas include Finance (or who has no areas set), and whose role allows the approval.

**Scheduled work started by a person runs under the authority in force when it runs, not when it was
scheduled.** Each run re-reads the authority levels, pauses and suspension. A member removed after
scheduling something does not keep it running on their authority.

## Compatibility

- **Additive only.** `members.areas` and `companies.ownershipOffer` are optional fields, and absent
  means the old behaviour.
- **No call changed shape.** `members.list` gained one field (`areas`).
- **Support sessions** keep their preview role and staff capabilities. Areas do not apply to them.

## Designed for, not built

| Later piece | How it fits |
|---|---|
| **Branches / locations** | A `branches` table under the company, `branchId` on the records that belong to one place (jobs, cleaners, customers' properties), and `members.branches` working like `areas`: absent means all. The builders would gain one more check, and the indexes one more prefix. No branch scoping was built, because no customer needs it yet. |
| **Custom roles** | Today's three roles become named presets over the same two dimensions (how much × where). A custom role would be a stored preset. The checks do not change. |
| **SSO** | Clerk enterprise connections (a plan feature, not bought). Membership is by verified email and bound sign-in, so an SSO sign-in joins exactly like a password one. Per-customer connections and domain verification are an operational step. |
| **Provisioning (SCIM)** | It would create and deactivate `members` rows through the same paths as invitations and removal, which already take effect on the next call (verified on a real backend). Deferred until a customer asks for it. |
