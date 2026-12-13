# Sign-in security: staff two-step, the team rule, and how the backend knows

This covers three controls and the evidence they rest on:

- **Staff two-step**: every staff-console read and write needs a sign-in whose second factor was
  confirmed recently.
- **Support sessions**: they need a second factor confirmed in the last ten minutes.
- **The Owner's team rule**: the Owner can require two-step verification for everyone in the company.

The code and its tests are the authority. This page states what was verified and how.

## Where the evidence comes from

The sign-in service (Clerk) states when a session last used each factor in the session token's `fva` claim:
`[minutes since the first factor, minutes since the second factor]`, with `-1` meaning never.

**The record's runtime does not pass `fva` on.** On a real self-hosted Convex backend (December 6, 2026), the
identity a function receives carried the token's text and number claims (`sid`, `sts`, `v`, email, name), but
not `fva`, which is a list. Before this change every check read `fva` from the identity. So staff two-step
(added in this branch) and the older support-session check would have refused everyone on a real deployment.
They failed closed, but nobody could pass them. The simulated test harness passes claims through unchanged,
so it could not show this. Only the real-backend journey did.

Other routes were tried and do not work:

- Clerk has no session-claim shortcode for factor age. `{{session.factor_verification_age}}` and
  `{{session.fva}}` come through as literal text.
- Clerk's Backend API session object carries no factor times.
- `{{user.two_factor_enabled}}` works, but it says only that the account has a factor enrolled. It does not
  say that this session used one, or when.

**What the backend does instead** (`convex/lib/signInFactors.ts`, `convex/signInFactors.ts`):

1. The app hands its current session token to `signInFactors.confirm`
   (`src/components/app/sign-in-factors.tsx`). It does this when someone signs in, and again when their
   factor times change: after a two-step code, after a re-confirmation, or after turning two-step on.
2. The action verifies the token before recording anything:
   - the RS256 signature, against the issuer's published keys (`<issuer>/.well-known/jwks.json`);
   - the issuer, person (`sub`) and session (`sid`) must all equal the caller's own;
   - the token must not have expired.

   It then records the absolute time of each factor, against that session, in `signInFactors`. Each time is
   placed at the earliest minute the claim allows. An older token never replaces a newer one. Writes are
   limited to 30 per session per hour.
3. Every check passes the identity through `withFactorEvidence`, which adds `fva` back from that record. The
   age keeps counting from the stored times without new writes.

**Fail-closed properties:**

- A missing, foreign, forged, tampered or expired token records nothing, and the checks then refuse.
- Nothing the browser decides is trusted: the server verifies the token itself.
- Another session, or another person naming this session, sees no evidence.

**Verified:**

- `convex/signInFactors.test.ts` (6 tests): a real RSA key, forged/foreign/tampered/expired tokens, the clock
  running on, and session isolation.
- `tests/backend/journeys.mjs` against a real backend with real development-instance tokens:
  - before confirming, `staff:me` reports no evidence and staff reads are refused ("doesn't say");
  - another person's genuine token is refused ("another person");
  - a token with its body edited is refused ("signature does not verify");
  - the session's own token is recorded;
  - then the console reports a first-factor age and "needs two-step verification".

**Not verified on a real backend:** the positive path, where a session with a real second factor passes.
The development test people have no authenticator enrolled, and the production plan offers none (below).
The logic is covered by the tests above. A real-factor pass is an operational check to run once a plan with
second factors is active.

## Staff two-step

Where it is enforced: `convex/lib/builders.ts` (`staffQuery`, `staffMutation`) and
`convex/lib/support/access.ts` (`requireStaffSecondFactor`).

| Call | Needs |
|---|---|
| Any staff read or write | Second factor in the last 12 hours (`STAFF_VERIFIED_SESSION_MINUTES`) |
| Admin-only writes, and writes whose capability is marked sensitive (money, suspension, deletion, staff administration) | Second factor in the last 10 minutes (`RECENT_VERIFICATION_MINUTES`) |
| Starting a support session, switching to Manage, extending, revealing content | Second factor in the last 10 minutes; the interim mode is never accepted |

Other behaviour:

- A caller who is not staff still gets "Not found." and is never shown a two-step prompt.
- The first-admin bootstrap cannot bind a staff row without two-step.
- The console (`src/components/staff/console.tsx`) asks for the code before anything else. It asks again
  when a sensitive action needs a fresh one.

**The production plan blocks this today.** On December 6, 2026 the production sign-in plan refused both
authenticator-app second factors and passkeys (`unsupported_subscription_plan_features`). With the default
setting (`STAFF_TWO_STEP` unset, meaning "required"), no staff member can open the console on production
until the plan includes a second factor and each staff member enrolls one.

**Interim mode** (`STAFF_TWO_STEP=interim_reverify` on the backend) is an explicit, weaker stopgap:

- Staff without a second factor may instead re-confirm their first factor with an emailed code, on the same
  12-hour and 10-minute clocks.
- The console shows a banner while it is in use.
- Support sessions never accept it.

Turning it on is the Owner's decision. It is not a substitute for two-step and should be removed once the
plan allows second factors.

### Emergency access

There is no break-glass bypass in code, on purpose. If every staff admin is locked out:

- Someone with the production backend's admin access (Convex dashboard or deploy key) runs the internal
  `staff:grant` function.
- Or, for the founding admin, they set `STAFF_BOOTSTRAP_EMAIL` while no active admin exists
  (`convex/lib/builders.ts`).

That person then still needs two-step, or the interim mode set deliberately, to use the console. Each such
use is visible in the backend's function logs and the staff audit. Record it as an incident
(docs/operations/02-incidents.md).

## The Owner's team rule

Where it is enforced:

- `convex/teamSecurity.ts` holds the setting.
- `convex/lib/access.ts` (`requireMember`) enforces it on every company read and write by a member.

How it behaves:

- It is off for every company until the Owner turns it on. A company that never opens it sees no change.
- The Owner can only turn it on if their own sign-in already shows a second factor, so they cannot lock
  themselves out.
- Changes are refused inside a support session, and recorded as `security.two_step_required` or
  `security.two_step_optional`.
- A member without two-step is stopped on their next call. `src/components/app/gate.tsx` shows them why,
  with the security settings to fix it.
- It does not apply to scheduled agent work, link pages (cleaners, applicants, customers) or support
  sessions, because none of these sign in as a member.

It depends on the same production plan as staff two-step. An Owner cannot turn it on until their account
can enroll a second factor.

## Owner changes that need a recent sign-in

Some Owner changes would let someone keep or widen access after a signed-in session is taken over. Each needs a
factor confirmed in the last ten minutes: the password, an emailed code, or a second factor.

Where it is enforced: `convex/lib/recentSignIn.ts` (`requireRecentSignIn`). The ages come from the same verified
factor evidence as staff two-step (`convex/lib/signInFactors.ts`).

| Change | Where |
|---|---|
| Handing over the company, and accepting it | `members.offerOwnership`, `members.acceptOwnership` |
| Raising a member to Manager | `members.setRole` (only when the role goes up) |
| Inviting a Manager | `invitations.create` (only for the Manager role) |
| Making or rotating an API key | `developer.createKey`, `developer.rotateKey` |
| Authorizing a partner, or giving a connection more permissions | `developer.connectPartner`, `developer.updateConnection` (only when permissions widen) |
| Sending events to a new webhook address, or a new signing secret | `developer.createEndpoint`, `developer.rotateEndpointSecret` |
| Giving Selestial Support Manage access | `support.grantManage` |
| Turning the team's two-step rule off | `teamSecurity.setRequireTwoStep` (only when turning it off) |
| Entering a texting or job-system key | `quo.connect`, `quo.rotateKey`, `connectors.connectHousecall` |

Taking access away never asks, because it must stay quick in an incident. That covers:

- lowering a role or removing a member;
- revoking a key, a connection or an invitation;
- deleting a webhook endpoint;
- ending Support access;
- turning the two-step rule on.

**What the person sees:**

1. The refusal carries the code `recent_sign_in`.
2. The app's request runners (`useRun` in `src/components/app/form.tsx`, `useConfirm` in
   `src/components/ui/fields/confirm.tsx`) catch it and open "Confirm it's you"
   (`src/components/app/confirm-sign-in.tsx`).
3. The person confirms with their second factor, or with an emailed code when they have none.
4. The new confirmation is recorded for the session, and the same request is sent once more.
5. Signing out and back in also counts.
6. Backing out changes nothing.

The server checks the ages again on the retry; nothing the browser says counts.

**Not verified on a real backend:** the emailed-code confirmation for an Owner. It is the same Clerk call the
staff console's interim mode uses. Check it once on the development instance: an Owner signed in more than ten
minutes ago makes an API key, confirms the emailed code, and the key is made.

Support sessions cannot make any of these changes: a support write is closed unless it is opened by name
(`support:` on the builder), and none of these is.

## Sign-in instance settings

**Session token claims**, on both instances: `aud: "convex"`, `email`, `email_verified`, `name`.

- `fva` and `sid` are native to the session token.
- The development instance was returned to exactly this set on December 6, 2026, after probe claims used to
  test shortcodes were removed.
- No production setting was changed for this work.

## Owner actions

1. **Choose a sign-in plan that includes authenticator-app second factors** (passkeys too, if wanted), then
   have each staff member enroll one. This is a purchase decision; nothing was bought.
2. Until then, either:
   - leave staff two-step strict, so the production console stays closed, or
   - set `STAFF_TWO_STEP=interim_reverify` on the production backend on purpose, and record the decision in
     docs/operations/00-decisions.md.
3. After the plan change, run the real-factor check: a staff member with an authenticator signs in, the
   console opens, and a sensitive write asks for a fresh code.
4. **SSO for a prospect** needs Clerk enterprise connections, which are also a plan feature. The code needs
   no change to accept an SSO sign-in: membership is by verified email. Configuring a connection per
   customer is an operational step, and is deferred until there is a named customer.
