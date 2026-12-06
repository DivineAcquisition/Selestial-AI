# Developer access: progress

Internal progress notes for Developer Access, the Selestial API (v1), outbound webhooks and the developer
documentation. They are not for publication. The architecture, decisions and limitations are in
`00-architecture.md`.

Status at the end of this branch: **built and tested in code, not yet piloted.** Nothing here has run against
a real deployment, real DNS or a real partner. See "What code tests cannot show" below.

## Phases

Each phase was built as a vertical slice: schema, server, checks, screens and tests together.

### Phase 1: audit and contract

- The audit of what already existed is in `00-architecture.md` §1. Key findings:
  - There was no customer credential of any kind.
  - The website's shared `PUBLIC_FORM_SECRET` is the platform's own; it is not reused.
  - Inbound provider receivers already live under `/webhooks/...`. Outbound customer webhooks are separate.
  - Sales intake (`fileInquiry`, `enqueueRun`) and the Recruiter intake path were reusable as they stand.
- The v1 contract was written before the handlers: `convex/lib/developer/contract.ts`.
  - It defines eight routes, five scopes, the error catalog, statuses, events, field limits, validators and the
    proposed limits.
  - The OpenAPI document (`openapi.ts`), the public docs and the owner screens all read it.

### Phase 2: access, partners, connections, keys and staff controls

- **Developer access** (`developerAccess`) is invitation-only.
  - An Owner asks from Settings. The request also opens a Help & Support request in the `developer_access` area.
  - Staff grant, decline, suspend or revoke it, always with a reason; each decision records who and when.
- **Partners** (`integrationPartners`) are approved by staff and identified by a code (`P-XXXXXX`).
  - Each company's Owner connects a partner separately, choosing that company's scopes.
  - The Owner can revoke the partner. Staff can suspend it across every company.
- **Connections** (`integrationConnections`) are the Owner's authorization: direct or partner, with scopes.
- **Keys** (`apiKeys`):
  - format `sel_live_…` / `sel_test_…`; shown once; SHA-256 hash only; label; connection and company binding;
  - explicit scopes; optional expiry; last used;
  - rotation with a 24-hour overlap; revocation with who and why.
- **Attribution.** A new actor kind, `integration`, keeps member, agent, system and integration apart in the
  activity history.
- **Owner-only, and closed to staff support sessions**, on every developer function.

### Phase 3: the v1 API

- One HTTP entry point, `/v1/*` → `developerApiV1` (`convex/developerApi.ts`). Handlers call internal functions
  only.
- Routes:

  | Method | Path | Scope |
  | --- | --- | --- |
  | GET | `/v1/connection` | none |
  | POST | `/v1/inquiries` | `inquiries:write` |
  | GET | `/v1/inquiries`, `/v1/inquiries/{id}` | `inquiries:read` |
  | POST | `/v1/applications` | `applications:write` |
  | GET | `/v1/applications`, `/v1/applications/{id}` | `applications:read` |
  | GET | `/v1/roles` | `applications:write` or `applications:read` |

- Every request:
  - checks the full access intersection;
  - gets a request id;
  - is logged without its key, headers or body;
  - is rate limited.
- Writes:
  - need an `Idempotency-Key`; a replay returns the first answer, and a changed body is refused;
  - answer `202 Accepted` with a record id. Success means accepted, not done.
- Inquiries go through Sales intake with source `api`. Applications go through the Recruiter intake and
  `routeApplication`. No route books, charges, hires, rejects, exports or commands an agent.
- Consent is accepted only as evidence (channel, disclosure text, capture time, page URL) and only with
  `consent:write`. It never overrides a withdrawal or opt-out.
- Status reads cover only records the same connection submitted, in the same mode.

### Phase 4: outbound webhooks

- **Catalog:** `inquiry.created`, `inquiry.status_changed`, `application.received`,
  `application.status_changed`, plus `endpoint.test` from "Send test event".
- **Recording.** Events and deliveries are written in the same mutation as the business change. Sending is
  scheduled afterwards, so a failing endpoint never rolls back a record.
- **Signing.** `Selestial-Signature: t=…,v1=…` (HMAC-SHA256). Both secrets sign during a 24-hour rotation.
- **Retries.** Bounded, with backoff, for 8 attempts in all. An endpoint is turned off after 5 failed deliveries
  in a row.
- **Owner controls.** Manual replay keeps the event id and payload. Test delivery, disable and delete.
- **Destinations.** Https public host names only, checked at setup and again before each attempt.
  - Redirects are never followed.
  - There is a 10-second timeout, and response bodies are never read.
- **Eligibility.** Access, company, plan, connection, partner and scope are checked again before every attempt.
- **Crons.** A sweep every 30 minutes catches up deliveries and records. A daily cleanup applies retention.

### Phase 5: screens and documentation

- **Settings › Developer access** has four views:
  - Overview: the invitation or request, connections, permissions, revoke, partners and boundaries;
  - API keys: create, rotate, revoke, test or live, expiry;
  - Webhooks: endpoints, test event, delivery history, try again, signing secret rotation;
  - Usage & logs: a 7-day table, the request log with request ids, and records.
- **Staff › Developers** has four views: requests, companies with access, suspended or ended, and partners.
  - Every action takes a reason. Staff can set per-company limits and never see secrets.
- **Public developer docs** are at `/developers`, with `/developers/openapi.json`. They are generated from the
  contract and the OpenAPI document. There are 21 sections, including the four worked examples.
- **Help & Support** gained two guides: "Connect your website or a partner through the API" and "Revoke an
  integration's access".
- Added to the sitemap, the marketing footer, the Settings catalog and search, and the staff navigation.

### Phase 6: verification

See below.

## Verification

### Repository checks

Run on this branch on December 6, 2026, after the last code change:

| Check | Result |
| --- | --- |
| `npx eslint` | 0 errors. 16 warnings, all in files this branch does not touch. |
| `npm run typecheck` (`next typegen && tsc --noEmit`) | passes |
| `npm test` | 347 files passed, 2 skipped. 3,229 tests passed, 25 skipped. The skipped files are existing evals and dry runs. |
| `npm run build` | passes. It builds `/developers`, `/developers/openapi.json`, the four Settings pages and `/staff/developers`. |

### What the tests cover

`convex/developer.test.ts` runs the API end to end through `t.fetch` against convex-test:

- **Invitation.** Nothing can be made until staff grant access, and a paid plan is needed as well.
- **Pilot journey, direct.**
  - An invited Owner connects their website, makes a scoped key and submits an inquiry.
  - They read its status and receive a webhook whose signature verifies.
  - They revoke the connection. After that, requests are refused and queued deliveries are cancelled.
- **Pilot journey, partner.** One partner serves two companies:
  - each company needs its own Owner's authorization and its own key;
  - one company's key never reaches the other's records;
  - a company id in the body is refused.
- **Keys.** Missing, malformed, wrong, expired and revoked keys are refused. A key in the query string is never
  read. The old key stops 24 hours after a rotation.
- **Scopes.** Only the intersection of the key's, the connection's and the plan's scopes is granted.
- **Plans.** A Recruiter-only company is kept to recruiting.
- **Changes at request time.** Requests stop when the plan lapses, the account is unpaid, access is suspended or
  revoked, or the company is closing.
- **Validation.** It is strict, and its messages say what to fix.
- **Consent.**
  - Contact details alone create none.
  - `consent: true` without evidence is refused.
  - A withdrawal or opt-out always stands.
- **Applications.** They go through Recruiter's intake with no offer, rejection or hire.
- **Agent rules.**
  - A paused Sales holds the run.
  - An applicant is texted only with their own consent.
- **Status reads.** Only the connection's own records, newest first, paged.
- **Test keys.** They are checked like live keys but make no real record, message, consent or agent run.
- **Limits.** 429 responses carry `Retry-After`, per key per minute and per company per day.
- **Webhook delivery.**
  - Private-network destinations are refused, at setup and before each delivery.
  - Redirects are never followed. Retries use backoff and stop after the last attempt.
  - A failing endpoint is turned off.
  - A replay keeps the same event, and both secrets sign during a rotation.
  - Access is checked again before every delivery.
- **Secrets.** No secret or key is ever shown again, to the Owner or to staff.

`convex/lib/developer/developer.test.ts` covers:

- the key format and hashing;
- routing;
- the documented examples against the validators;
- that the OpenAPI document matches the server exactly;
- the documented signature check, including a changed body, a late delivery and a forgery;
- secret rotation, destination rules and the backoff schedule.

The screen tests are `src/components/app/settings/developers/developers.test.tsx`. They check:

- that the screens are the Owner's only;
- the invitation and request states;
- the words on each connection;
- key hints only, never a secret in an accessible label;
- the webhook states;
- the usage log;
- that the public docs list every route, scope, error and event, and hold nothing internal or key-shaped.

The guard, deletion, export, navigation, settings-catalog and tutorial tests were extended for the new tables,
pages and guides.

### What code tests cannot show

These need a real deployment and are **not verified**:

- **Real HTTP delivery** to a customer endpoint: TLS, timeouts, and how real servers answer.
- **DNS checks.** These use DNS-over-HTTPS in production; the tests stub them.
- **DNS rebinding.** It is not prevented (see `00-architecture.md` §4).
- **Convex scheduling and crons** under production load and timing.
- **The API address on a real deployment.** `/v1` on the deployment's HTTP-actions address has not been called over
  the network. `api.selestial.io` serves the client API and cannot serve `/v1` today (`00-architecture.md` §5).
- **Sealing secrets.** Endpoint secrets are sealed with `MAILBOX_TOKEN_KEY` on the deployment.
- **Email.** The Help & Support acknowledgement and the staff alert for an access request.
- **The screens in a browser.** No screenshot or visual check was done: layout, focus order, contrast, reduced
  motion and responsiveness are untested beyond the server-rendered markup.
- **The `/developers` page** on the public host, and its caching.
- **The worked examples** run against a live deployment. They are checked against the contract and validators,
  not executed over the network.

## Pilot checklist

Run on a staging or production deployment with `MAILBOX_TOKEN_KEY` set and a test company on a paid plan.

### Journey 1: an invited Owner

1. **Request access.** As the Owner, open Settings › Developer access and choose "Request developer access".
   - Check that a Help & Support request appears.
   - Check that staff are alerted.
2. **Grant access.** As staff, open Staff › Developers › Requests and grant it with a reason.
   - Check that the Owner sees access as active.
3. **Connect.** As the Owner, choose "Add a connection" with `inquiries:write` and `inquiries:read`.
4. **Make a key.** On API keys, make a **test** key.
   - Check that it is shown once.
   - Check that only its hint remains afterwards.
5. **Add an endpoint.** On Webhooks, add an endpoint (a request-capture service you control) with
   `inquiry.created`.
   - Store the signing secret.
   - Choose "Send test event" and verify the signature with the documented code.
6. **Submit.** Submit an inquiry with the documented curl example and an `Idempotency-Key`.
   - Check for a `202` and a request id.
   - Repeat the request and check that you get the same answer.
7. **Read it back.** `GET /v1/inquiries/{id}`.
   - Check the status.
   - Check that the request appears under Usage & logs with the same request id.
8. **Check the webhook.** Check that `inquiry.created` arrives and that its signature verifies.
   - Choose "Try delivery again" and check that the same event id arrives.
9. **Go live.** Repeat steps 6–8 with a **live** key.
   - Check that the inquiry appears in Sales with source "Connected integration".
   - Check that Sales holds the run while Sales is paused.
10. **Revoke.** Choose "Revoke access" on the connection.
    - Check that the next request is refused with `401 key_revoked`.
    - Check that any queued delivery shows "Not sent".

### Journey 2: one partner, two companies

1. **Approve the partner.** As staff, approve the partner under Staff › Developers › Partners and note its code.
2. **Connect both companies.** In company A and in company B, the Owner chooses "Connect a partner" with the code
   and that company's own scopes. Make one key in each company.
3. **Check the binding.** Check that each key reaches only its own company's records.
   - Check that a body naming the other company is refused.
4. **Revoke one company.** Revoke the partner in company A.
   - Check that company A's key stops.
   - Check that company B's key still works.
5. **Suspend everywhere.** As staff, suspend the partner.
   - Check that both keys stop.
   - Check that queued deliveries are not sent.
   - Reinstate it and check that company B works again.

### Also check during the pilot

- A Recruiter-only company is refused `/v1/inquiries` with `plan_not_included`.
- An endpoint that redirects, times out or answers `500` is retried on schedule, then turned off.
- The documented limits feel right. They are proposals and can be changed per company.

## Remaining decisions

None blocked the build. These are open:

- **The public API host.** Choose one (a second custom domain for the deployment's HTTP actions) before the
  docs print an address. Until then the Owner's screen shows the deployment's own address.
- **OAuth for partners.** Whether to move to it after the pilot. The migration path is in `00-architecture.md` §4.
- **Final limits.** The current values are proposals.
- **Management API.** Whether to offer an API for managing endpoints and keys.
