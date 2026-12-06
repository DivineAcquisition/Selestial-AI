# Independent security assessment: proposed scope

Prepared December 6, 2026 as input for choosing and briefing an outside tester. It is not a contract, does
not commit to a vendor or a date, and claims nothing. The Owner decided on November 16, 2026 to have an
outside penetration test before public launch; none has been done.

## What to test (in priority order)

| # | Area | What the tester should try | Where it lives |
|---|---|---|---|
| 1 | **Tenant isolation** | Read or change another company's records with a valid sign-in: swapped ids in every argument, ids of other tables, paginated cursors, search, exports, file addresses. | `convex/lib/builders.ts`, `convex/lib/access.ts`; every public function goes through a builder (`convex/guard.test.ts`) |
| 2 | **Roles and areas** | An Office or area-limited member reaching Owner-only settings, pay, deletion, exports, permissions, ownership transfer. | `convex/lib/roles.ts`, `convex/lib/areas.ts`, `convex/members.ts` |
| 3 | **Staff and support access** | Reaching staff functions without a staff row; a staff member without a second factor; replaying or forging the session token sent to `signInFactors.confirm`; using a support session outside its company, after expiry, or to write where it is not allowed. | `convex/signInFactors.ts`, `convex/lib/signInFactors.ts`, `convex/lib/support/*`, `docs/operations/03-support-sessions.md`, `08-sign-in-security.md` |
| 4 | **Public links and unauthenticated endpoints** | Cleaner task links, booking pages, applicant pages, quality links, contact portal, support-file and photo addresses: guessing, replay after revocation, scope escape, enumeration. | `convex/http.ts`, `convex/lib/dispatch/links.ts`, `convex/linkAudit.test.ts` |
| 5 | **File intake** | Uploads that lie about their type (HTML or SVG as an image, polyglots), oversized files, content served inline, reaching a quarantined file by its address, reaching a public uploader's file. | `convex/lib/files/intake.ts`, `convex/fileChecks.ts`, `docs/operations/09-file-intake.md` |
| 6 | **Webhooks** | Unsigned, replayed or re-ordered Stripe, Resend, Telnyx and connector webhooks. | `convex/http.ts` and each provider's handler |
| 7 | **Agent actions** | Getting an agent to send, charge or change records past the company's authority levels, pauses, sending suspension or billing lock, including through crafted inbound text or email. | `convex/lib/permissionCatalog.ts`, `docs/foundation/07-agent-controls.md` |
| 8 | **Sign-in flows** | Account takeover via invitation acceptance, email change, re-confirmation for sensitive changes, session fixation on the custom sign-in screens. | `src/components/auth/*`, `docs/foundation/03-authentication.md` |
| 9 | **Developer API** (arrived on `main` separately) | Key handling, scope and rate limits, reaching another company's records with a valid key, webhook signing and replay. | `convex/developerApi.ts`, `convex/lib/developer/*`, `convex/developerWebhooks.ts` |
| 10 | **Web app** | XSS in rendered customer content, CSP, clickjacking, open redirects (`/auth/continue`), cache of signed-in pages. | `src/`, `next.config.*` |

## Out of scope

- The providers' own infrastructure (Convex, Vercel, Clerk, Stripe, Resend, Telnyx). Their reports are
  requested separately.
- Denial-of-service and load beyond the capacity notes in `docs/launch/capacity.md`.
- Social engineering of staff or customers.

## Rules for the tester

- **Not production.** A dedicated test backend and development sign-in instance, set up the way
  `tests/backend/journeys.mjs` sets one up, with synthetic companies only (`convex/capacitySeed.ts`
  shows how). No real customer data is copied there.
- No provider keys that can send real texts, emails or charges; provider sandboxes only.
- Findings go to the security-report queue (`/security/report`), and nothing is published before a fix.

## What Selestial provides

Source access, this document, the operations docs (`docs/operations/`), test accounts for each role, a
staff account with a second factor (needs a sign-in plan that offers one: owner action in
`docs/launch/technical-readiness.md`), and a contact for questions during the test.
