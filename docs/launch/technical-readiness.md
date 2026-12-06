# Technical readiness package: enterprise foundation

Prepared December 6, 2026 on branch `claude/selestial-enterprise-foundation-y43h4n` (PR #228), validating
the audit of commit `03fb6f9`. Every finding was re-checked against the code; nothing here relies on an
older document, and nothing is called correct because a setting's name exists.

**This is not a statement that Selestial is enterprise-ready.** A passing build proves the code builds.
What each control is, where it lives, how it was checked, and what it still depends on are below.

Evidence words used:

| Word | Meaning |
|---|---|
| **Verified (real backend)** | Run against a real Convex backend (self-hosted, throwaway) with real development sign-in tokens. |
| **Verified (tests)** | Unit or convex-test suite in this repository. Providers are simulated. Not proof it works live. |
| **Verified (live, read-only)** | Observed on production without changing it. |
| **Unverified** | Built, not yet run where it matters. |
| **External** | Needs a plan, account, secret, dashboard setting or decision outside the repository. |
| **Deferred** | Intentionally not built; designed for. |

## 1. The audit's findings, re-checked

| # | Finding | Before | Now | Classification | Where / evidence |
|---|---|---|---|---|---|
| 1 | Restore never rehearsed | Missing | Restore rehearsed end to end between two throwaway backends: 65 s from export to a healthy deployment, all 273 tables matched, a stored file restored. Not done with a production backup. | **Implemented, verified (real backend)**; production rehearsal **external** | `tests/backend/recovery-rehearsal.mjs`, `docs/operations/05-recovery-runbook.md` (Rehearsal) |
| 2 | CI does not run signed-in journeys | Missing | 13 journeys with real sign-in tokens against a throwaway backend (isolation, roles, areas, removal taking effect, staff refusals, forged tokens). Passed 13/13 locally. A CI job runs them, **only once the `CLERK_SECRET_KEY` development secret is set**; until then it warns and checks nothing. | **Implemented; verified locally (real backend); unverified in CI** (external: secret) | `tests/backend/journeys.mjs`, `.github/workflows/ci.yml`, `docs/launch/release-checks.md` |
| 3 | Only Owner/Manager/Office roles | Roles existed and were enforced | Roles unchanged; added functional areas (Operations, Recruiting, Finance, Reporting, Administration) enforced on the backend, and ownership transfer. No new admin screens. | **Implemented, verified (tests + real backend)** | `convex/lib/areas.ts`, `convex/members.ts`, `convex/areas.test.ts`, `tests/backend/journeys.mjs`, `docs/foundation/09-organization-model.md` |
| 4 | No org-wide two-step | Missing | The Owner can require two-step for the whole team; enforced on the backend from the verified sign-in token. | **Implemented, verified (tests + real-backend refusal paths); external** (production sign-in plan offers no second factor) | `convex/teamSecurity.ts`, `convex/lib/access.ts`, `docs/operations/08-sign-in-security.md` |
| 5 | Staff console without two-step | Partial (support sessions only, unverified claim) | Every staff read and write needs a second factor; sensitive ones within 10 minutes. The evidence is the sign-in token's own claim, verified against the sign-in service's published keys (the backend could not otherwise see it). Fails closed. | **Implemented; refusal paths verified (real backend); positive path unverified; external** (plan) | `convex/signInFactors.ts`, `convex/lib/signInFactors.ts`, `convex/lib/builders.ts`, `docs/operations/08-sign-in-security.md` |
| 6 | No malware scanning | Missing | One intake for every upload path: limits per kind of file, content checked against its claimed type, quarantine, statuses ("Checking file", "Not scanned", "Ready", errors). Uses the same ClamAV scanner client as Applicant Brief (`FILE_SCAN_URL`); without it files are recorded "not scanned" and never shown as safe. Whether it is set on production was not checked. | **Pipeline implemented, verified (tests); scanning external** (run the scanner, set it) | `convex/lib/files/intake.ts`, `convex/fileChecks.ts`, `convex/fileIntake.test.ts`, `docs/operations/09-file-intake.md` |
| 7 | No external monitoring | Missing | A scheduled probe outside the service (GitHub Actions, every 15 min) checks backend health and the site, and opens/closes an `uptime` issue; a safe alert test on demand. The probe ran OK against production (read-only). Scheduled runs start only once merged to `main`. It pages no one. | **Implemented; probe verified (live, read-only); schedule unverified; paging external** | `.github/workflows/uptime.yml`, `scripts/uptime-probe.mjs`, `docs/operations/06-heartbeat.md` |
| 8 | Trust documents out of date | Partly true | `03-authentication.md` corrected; internal control register updated (backups, staff two-step, file intake, monitoring), all kept off public pages. Public pages not changed. | **Implemented (internal docs); public text needs legal review** | `docs/foundation/03-authentication.md`, `src/lib/trust/register.ts`, section 5 below |
| 9 | Workload performance unknown | Missing | Synthetic test at two sizes. Two screens failed at the large size and were fixed; one is at the edge. | **Implemented, verified (real backend) on synthetic data** | `docs/launch/capacity.md` |

## 2. What changed, by phase

### Phase 1: release safety

- **Signed-in journeys on an isolated backend**: `tests/backend/journeys.mjs`, `tests/backend/clerk-dev.mjs`.
  Never touches production; refuses any backend not on the machine and any non-development sign-in.
- **Release gate** (`scripts/release-gate.mjs`, called from `scripts/build.mjs`): a production build stops
  unless the commit's required checks passed. Tested (`scripts/release-gate.test.mjs`).
- **Idempotency**: payment, refund and message paths already used one request key each (re-checked; covered
  in the suite). Not changed.
- **Branch protection**: written as steps for an administrator (`docs/launch/release-checks.md`). Not set
  (needs repository admin).

### Phase 2: recovery and monitoring

- Recovery rehearsal with measured time (65 s mechanical, throwaway). Data RTO target stays 4 hours (most of
  it is provider reconciliation, which a throwaway cannot exercise); RPO is production's newest backup age,
  which only the Convex dashboard shows.
- External probe and safe alert test (above). An independent paging route is an owner choice
  (`docs/operations/06-heartbeat.md`, "Setting up a paging monitor").

### Phase 3: privileged access and files

- Staff two-step from verified token claims; fails closed; interim mode exists only as an explicit, logged,
  weaker owner choice and never for support sessions.
- Support sessions: recorded, scoped, time-limited, audited (existing; re-checked; second factor now real).
- Emergency access: no bypass in code; the documented path uses backend admin access and is recorded as an
  incident (`docs/operations/08-sign-in-security.md`, "Emergency access").
- File intake across all upload paths (list in `docs/operations/09-file-intake.md`). Files from public link
  uploaders are visible only to the company's signed-in members allowed to see that record, never to the
  public or to other link holders. This is how "staff-visible only" was read; confirm that reading.

### Phase 4: organization model

- Areas enforced on the backend for every module outside Operations, refused on the very next call after a
  change; ownership transfer with recent sign-in on both sides and a 72-hour offer.
- Scheduled agent work runs under the authority in force when it runs (re-reads authority, pauses,
  suspension each time).
- SSO and provisioning: extension points described, not built (`docs/foundation/09-organization-model.md`).
- Additive only: optional fields, one new index, no call changed shape except one added field.

### Phase 5: capacity, trust text, assessment scope

- `docs/launch/capacity.md`: results, fixes, limits, bounded-query review.
- `docs/launch/security-assessment-scope.md`: proposed scope for the outside test the Owner already decided on.
- Trust text needing legal review: section 5.

### Phase 6: this package and staff metrics

- **Staff-only business metrics**: live companies by plan, new companies, activation (companies 14–90 days
  old that have a visit), and what people did with agent proposals in the last 30 days. Staff console
  dashboard, "Business at a glance". Counts only: no provider cost or margin. Reads are bounded and say
  when a number is a floor. `convex/platformMetrics.ts`, `src/components/staff/platform-metrics.tsx`, tests
  beside each.
- **No cost leak to customers**: the customer-facing AI usage tab no longer returns provider cost
  (`convex/ai.ts`); a test fails if it does again (`convex/aiCostPrivacy.test.ts`). Costs and margins remain
  in Account Economics, staff admins only.

## 3. Owner actions

| # | Action | Unblocks | Where |
|---|---|---|---|
| 1 | **Choose a sign-in plan with authenticator-app second factors** (and passkeys if wanted); then each staff member enrolls; then run the real-factor check. | Staff console on production; team two-step; finding 4 and 5 | `docs/operations/08-sign-in-security.md` |
| 2 | Until then, decide whether to set `STAFF_TWO_STEP=interim_reverify` on production (weaker; logged) or keep the console closed. | Staff access on production | Same |
| 3 | Add the **`CLERK_SECRET_KEY` (development instance) Actions secret**. | Journeys in CI | `docs/launch/release-checks.md` |
| 4 | **Branch protection** on `main` (repository admin). Optional: `RELEASE_GATE_GITHUB_TOKEN` (raises the gate's rate limit; the repository is public, so it works without). | Release gate enforced at merge | Same |
| 5 | **Confirm production backups are scheduled and include file storage** (Convex dashboard), then a production-backup rehearsal into a new, isolated deployment. | RPO, production restore evidence | `docs/operations/05-recovery-runbook.md` |
| 6 | **Pick a paging route and a person** who watches `uptime` issues (or an uptime service that pages). | Monitoring that reaches a person | `docs/operations/06-heartbeat.md` |
| 7 | **Run the ClamAV scanner** (`scripts/file-scanner`) on a machine you control and set `FILE_SCAN_URL` and `FILE_SCAN_TOKEN` on production; one setting covers every upload path and Applicant Brief. | Files can be "Ready" instead of "Not scanned" | `docs/operations/09-file-intake.md` |
| 8 | Fix the **duplicate DMARC record**; confirm the **Stripe webhooks** (carried over from the launch record). | Email trust; payment reconciliation | `docs/launch/readiness.md` |
| 9 | **SSO**: the sign-in service's enterprise connections are a plan feature. Decide when a prospect needs it. | SSO for a customer | `docs/foundation/09-organization-model.md` |
| 10 | After merge, a **controlled production acceptance**: one company created for it, sending suspended, no real customers; run the signed-in checks there. | Controlled production evidence | `docs/launch/release-checks.md` |
| 11 | Legal review of the trust text in section 5. | Public trust pages | Section 5 |
| 12 | Engage the outside security assessment. | Independent assurance | `docs/launch/security-assessment-scope.md` |

## 4. Residual risks

- Some file reads still hand out permanent (unguessable, non-expiring) file addresses: applicant files,
  requirement files, walkthrough photos, agreement files, receipts, data exports.
- Signed agreement copies produced by the signing flow are not run through the intake checks.
- Company Knowledge uploads (merged from `main` at release) use their own format checks, are not
  malware-scanned, and their "original file" link is a permanent address.
- The "kept by a record" check for re-used uploads does not cover cleaner photos or assessment photos
  (both now require a fresh upload instead).
- The cleaners directory is close to the one-second limit at about 400 cleaners and 3,000 held visits in
  two weeks; customer pickers stop at 200 customers (`docs/launch/capacity.md`).
- The staff two-step positive path has not run with a real second factor.
- CI journeys and the uptime schedule have not run on GitHub yet.

## 5. Trust text for legal review (not published)

Nothing below has been published. Public pages were not changed.

| Text | Today | Proposed, matching verified behaviour |
|---|---|---|
| Backups and restoration (`src/lib/trust/register.ts` `backups`; any public mention) | "Managed by Convex; no restore has been tested." | "Backups are managed by our database provider. Our restore procedure has been rehearsed on test systems; a rehearsal with a production backup is planned." Do not state an RPO/RTO publicly until a production rehearsal has run. |
| Staff access (`staff`, `staff-mfa`) | Second factor only for support sessions, unverified | "Selestial staff need a second sign-in factor for any access to the staff tools, and access to a business's records happens only in a recorded, time-limited support session." **Only after owner action 1 is done**; until then it is not true in production. |
| Two-step sign-in for customers | Not mentioned | "An Owner can require two-step sign-in for their whole team." **Only after owner action 1.** |
| Uploaded files | Not mentioned | "Uploaded files are checked against their declared type, kept out of view if they fail, and never described as safe unless scanned." Malware scanning must not be claimed until owner action 7. |
| Monitoring | Not mentioned | Do not claim 24/7 monitoring; owner action 6 decides what can be said. |

Documents that need legal review before any public use: the Security overview (`/security`), the Privacy
notice (`/privacy`), the Terms (`/terms`), and the subprocessors page (`/security/subprocessors`), each
against this table and the control register.

## 6. Readiness matrix

| Bucket | What belongs in it |
|---|---|
| **Ready for controlled pilots** (you onboard and watch each company; one location; after merge and the launch record's own pilot actions) | Tenant isolation and roles; areas; ownership transfer; release gate (once branch protection is set); file intake with honest "not scanned" status; staff metrics without costs; capacity at single-location size (all reads well inside limits). |
| **Larger multi-location companies** | Not yet. First: page the cleaners directory or split its next-visit read; a search-backed customer picker; then re-run `capacity.mjs` at the company's real size. |
| **Requires operational verification** | Journeys in CI (secret); uptime schedule and alert test on GitHub after merge; production-backup rehearsal; real second-factor sign-in; controlled production acceptance company. |
| **Requires external review or configuration** | Sign-in plan for two-step and passkeys; paging route; file scanner; backup settings; DMARC; Stripe webhooks; legal review of trust text; outside security assessment; SSO plan. |
| **Intentionally deferred** | Branch/location scoping; custom roles; full SCIM provisioning; dedicated customer infrastructure; formal certification (SOC 2 readiness starts after the penetration test, per the Owner's decision). This work added no developer API; one arrived on `main` separately (`convex/developer*.ts`) and was not reviewed here beyond adding it to the assessment scope. |
