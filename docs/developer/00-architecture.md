# Developer access, the Selestial API and webhooks

Internal architecture notes. They are not for publication. The public developer documentation is at
`/developers` (src/components/developers/docs.tsx) and is generated from the same contract as the API.

## 1. Audit at the start (HEAD 6b660d4)

What existed:

- **No customer-facing API or credentials.** Nothing accepted a company's own credential.
- **The website's server actions share one secret.** `PUBLIC_FORM_SECRET` lets the website's own server actions
  call public Convex functions. These are `src/app/actions.ts`, `apply/actions.ts`, `b/actions.ts`,
  `founding/actions.ts` and `trust-actions.ts`. The secret is the platform's, not a company's. It is **not** reused
  for the API.
- **Provider webhook receivers live in `convex/http.ts`.** They take inbound events from Stripe, Clerk, Resend,
  Telnyx, Quo, Jobber, HighLevel and others, under `/webhooks/...`. Nothing sent webhooks *out* to customers.
- **Sales intake already existed.** `convex/lib/sales/intake.ts` provides `fileInquiry` and `enqueueRun`:
  - dedupe keys;
  - customer matching;
  - a source on every opportunity;
  - a Sales run that `salesAgent.begin` holds while Sales is paused.
- **The Recruiter process already existed.** Its intake path is used by the application page, mail and imports. It
  creates applicants and applications, grants email permission with `grantApplicationEmail`, and calls
  `routeApplication`. That step honours:
  - pauses;
  - approvals;
  - contact checks;
  - the `applicant.smsConsent` record that Recruiter needs before texting.
- **Consent already had a model.** `convex/lib/compliance/permissions.ts` holds `contactPermissions` with their
  sources (`setPermission`, `currentPermission`, `activeSuppressions`). A withdrawal always stands.
- **Activity history already existed.** Every change goes through `recordEvent`. Actors are a member, an agent or
  the system.
- **Company lifecycle checks already existed.** These include:
  - `DELETION_PLAN`, `EXPORT_TABLES` and `NOT_EXPORTED`;
  - the guard tests (raw builders only in `convex/lib/builders.ts`; events only through `recordEvent`);
  - billing lock (`billingLockedAt`) and verified plans (`verifiedPlan`, `planIncludesAgent`);
  - suspension and closing.
- **Help & Support already existed.** It has the `supportRequests` pipeline, alerts, reply-by-email, My requests
  and the help library.

## 2. Decisions

- **One HTTP entry point.** `convex/http.ts` routes `/v1/*` to `developerApiV1` (`convex/developerApi.ts`). No
  Convex function is reachable as the API. Handlers call internal functions only.
- **One contract.** `convex/lib/developer/contract.ts` defines:
  - routes, scopes and errors;
  - limits, statuses and events;
  - field lists and validators.

  The OpenAPI document (`openapi.ts`), the public docs and the owner screens all read it. The tests check the
  docs' examples against the validators and run the documented signature check.
- **Credentials.** The key format is `sel_<live|test>_<12-char id>_<40-char secret>`.
  - Only a SHA-256 hash of the secret is stored. The key is shown once.
  - A key has a label, a company binding, a connection, explicit scopes, an optional expiry and a last-used time.
  - Rotation keeps the old key valid for 24 h. Revocation records who revoked it and why.
  - A key in a query string is never read: the request is answered as having no credentials, and the query
    string is not logged.
  - A company or tenant id in a body is refused. The company is always the key's.
- **Effective access is the intersection of the following, checked on every request:**
  - developer access granted;
  - the company is not suspended, closing or deleted, and not billing-locked;
  - a verified paid plan;
  - the connection is active, and for partners the partner is active;
  - the key is active and unexpired;
  - the key's scopes ∩ the connection's scopes;
  - the plan covers the scope's agent (`SCOPE_AGENT`);
  - for reads, the record was created by the same connection in the same mode.
- **Partners.** An `integrationPartners` row is approved by staff and identified by a code.
  - Each company's Owner connects the partner separately (`connectPartner`), with that company's own scopes.
    Keys are issued per company.
  - The Owner can revoke the partner. Staff can suspend it everywhere.
  - Partners are separate from support sessions: `ownerOnly` refuses support sessions on every developer function.
- **Intake reuse.**
  - Inquiries go through `fileInquiry` with source `api`, the connection-scoped dedupe key and an integration
    actor, then `enqueueRun`.
  - Applications use the same applicant/application path as the application page, with `routeApplication`.
  - No API path books, quotes, charges, refunds, hires, rejects, exports or commands an agent.
- **Consent.** Consent is accepted only as evidence: channel, exact disclosure text (≥ 20 characters), a capture
  time no more than 30 days old, and the page URL. It also needs the `consent:write` scope.
  - It is recorded as a `web_form` permission naming the connection, for the exact address given.
  - It never overrides a withdrawal or opt-out, and never covers marketing.
  - Contact details alone grant nothing.
  - Applicant SMS consent also sets `applicant.smsConsent`, as the application page does.
- **Attribution.** A new actor kind, `integration`, records the connection and partner. Owners see words such as
  "Website quote form (integration) submitted a new inquiry from Jordan Rivera". Every request is logged in
  `apiRequests` with:
  - company, connection, key, partner and mode;
  - operation, route and status;
  - error code and record;
  - request id and time.

  The raw key, headers and body are never logged.
- **Outbound webhooks.**
  - **Recording.** An event (`webhookEvents`) and its deliveries (`webhookDeliveries`) are written inside the same
    mutation as the business change. Sending happens later (scheduler), so a failing endpoint never rolls a record
    back.
  - **Payload.** Ids and statuses only.
  - **Signing.** HMAC-SHA256 over `t.body`, sent as `Selestial-Signature: t=…,v1=…`. Endpoint secrets are sealed
    with `MAILBOX_TOKEN_KEY`. During a rotation the previous secret also signs for 24 h.
  - **Retries.** 1, 5, 30, 120, 300, 600 and 1440 minutes, for 8 attempts in all. After 5 failed deliveries in a row
    the endpoint is turned off.
  - **Owner controls.** Manual replay keeps the event id and payload. There is a test event, and the endpoint can be
    disabled and deleted.
  - **Safe destinations.**
    - https only, with a public host name.
    - No IP literals, ports, credentials or fragments. No private or internal suffixes, and no Selestial or
      Convex hosts.
    - The host is resolved with DoH before each attempt. A private address is refused.
    - `redirect: "manual"` is used and redirects count as failures. There is a 10 s timeout. The response body is
      never read.
  - **Eligibility.** It is checked again before every attempt: access, company, plan, connection, partner and
    scope, and whether the endpoint still takes the event's type. A delivery whose type the Owner removed from the
    endpoint after it was queued is cancelled (`event_type_removed`) and never sent; test events always go.
- **Owner UI.** Settings › Developer access has four views: Overview, API keys, Webhooks, and Usage & logs.
  - It is owner-only and closed to support sessions.
  - The access request opens a Help & Support request in the `developer_access` area.
- **Staff UI.** Staff › Developers handles requests, companies with access, and partners.
  - Grant, decline, suspend and revoke each require a reason. Each records the staff member and the time.
  - Staff can change per-company limits, revoke a key or connection, and approve, suspend or reinstate a partner.
  - Staff never see secrets.
- **Data rights.** All developer tables are in `DELETION_PLAN`. They are exported or explicitly not exported in
  `exportTables.ts`. Retention: request logs 30 days, idempotency answers 24 h, events 30 days.

## 3. Limits (proposals)

The `DEFAULT_LIMITS` values in `contract.ts` are conservative proposals for the invite-only pilot, not commitments:

| Limit | Value |
| --- | --- |
| Requests per key | 120 a minute |
| POSTs per connection | 30 a minute |
| Live accepted submissions per company | 500 a day (UTC) |
| Test accepted submissions per company | 300 a day (UTC) |
| Connections per company | 10 |
| Keys per connection | 5 |
| Endpoints per connection | 5 |
| Replays per company | 20 an hour |
| Test events per company | 20 an hour |

Staff can override the first four per company (`developerStaff.setLimits`).

- API accounting (`apiRequests`) is separate from AI credits, email and SMS usage.
- No new price exists. The API is included in paid plans.

## 4. Limitations and what is not built

- **No true sandbox.** Test keys run the same checks against the real account and store only labelled test
  records. They create no customer, applicant, opportunity, message, consent, task or agent run. Test records never
  change status.
- **No OAuth.** Each company's Owner gives a partner that company's key by hand. The future migration path:
  - Add an authorization-code flow that creates the same `integrationConnections` row (kind `partner`) after the
    Owner's consent screen.
  - Issue a per-company token in place of a pasted key.
  - Keep scopes and the effective-access intersection unchanged. Existing keys keep working.
- **No API to manage webhooks** (and none for keys) in v1. Only the Owner manages them, in Settings.
- **DNS rebinding.** The resolved address is checked before the attempt, but the fetch resolves again. A host that
  changes its answer in between could reach a private address. Selestial runs no private services that Convex's
  outbound network can reach, which would limit the impact, but that has not been verified. A pinned-IP fetch is
  not available in the Convex runtime.
- **The staff list has no count badge.** A new request also raises a Help & Support request, which is counted.
- **Coarse statuses only.** Prices, notes, reasons and hiring outcomes are never exposed.

## 5. External setup before a pilot

- `MAILBOX_TOKEN_KEY` must be set on the deployment. It already seals mailbox tokens. Without it, endpoints can't be
  created and the screens say so.
- **The API host is `https://api.selestial.io/v1`.**
  - On December 6, 2026 `api.selestial.io` answered `/health` with 200 and `/version` with 404, exactly like
    the deployment's own `.convex.site` address. So the domain now serves the backend's HTTP routes, not its
    client API, and `/v1` is reachable there once this code is deployed. The app itself always connects on
    `<name>.convex.cloud` (`scripts/convex-address.mjs`), so nothing in the app depends on the domain.
  - The public docs, examples and OpenAPI document print this address (`API_ORIGIN` in `examples.ts`).
  - **Set `PUBLIC_API_ORIGIN=https://api.selestial.io` on the production deployment.** Until then the Owner's
    Overview shows the `.convex.site` address, which also works but names the deployment. Setting it also moves
    the Google lead-form webhook address shown to Owners onto the same domain; that route answers there too.
  - If the domain is ever reassigned in the Convex dashboard, the docs' address stops working: keep it on the
    HTTP-routes side.
- **The documentation** serves `/developers` (the API reference, inside the docs hub's Developers view) and
  `/developers/openapi.json`: on the docs host once `DOCS_ORIGIN` is set, on any host before that
  (docs/docs-hub/00-architecture.md).
- **Help & Support email** settings, as already configured, are used for the access-request acknowledgement and
  staff alerts.
- **Staff** need an admin staff record to grant access and approve partners.
