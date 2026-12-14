# Security events

Staff › Security (`/staff/security`) lists security events across every company, newest first, with counts by
category for the last day and week. Only staff admins can open it. Other staff are told it is for admins, and
anyone who is not staff gets "Not found."

Code:

- `convex/lib/security/catalog.ts`: what is filed, and how.
- `convex/lib/security/record.ts`: writing events.
- `convex/securityEvents.ts`: the view and retention.
- `src/components/staff/security.tsx`: the page.

## What is filed

| Category | Events | Source |
|---|---|---|
| Sign-in | A sign-in confirmation whose token is not genuine, is someone else's, or is for another session. An expired or early token is ordinary and not filed. Also account notices: password changed, passkey added or removed. | `signInFactors.confirm`; the sign-in service's webhook |
| Access refused | A webhook whose signature or secret failed. An API request with a key that is malformed, unknown, expired or revoked. An API key used outside its scopes. | `providerWebhook` (`convex/lib/builders.ts`); `developerApi` |
| Permission changes | Members invited, joined, removed; roles and areas; ownership offered and handed over; invitations revoked or reissued; the team's two-step rule; agent permission levels | Company events |
| Staff administration | Staff added (from the console too), removed, role changed, capability granted or revoked, alert phone changed | `auditStaff` (`convex/lib/security/staffAudit.ts`) |
| Support sessions | Support Manage access granted or ended by the Owner. Sessions started, switched to Manage, extended, content revealed, ended. | Company events; `support.ts` `log` |
| Data exports | Export requested, downloaded | Company events |
| Deletion requests | Company deletion requested, company deleted | Company events |
| Integration credentials | API keys, partner and connection authorizations, webhook endpoints and secrets. Google, inbox, QuickBooks, Quo, HighLevel, Housecall Pro, Stripe and Square connections. | Company events |
| File inspection | A virus found; contents that are not the type the file claimed | `fileChecks.settle` |
| Suspicious activity | A messaging opt-out lifted by hand; a burst of incoming texts; a Quo event refused; verification-abuse and inbound-spike incidents | Company events; incidents |
| Unexpected money changes | A refund found in Stripe or Square that Selestial did not make; a dispute; a charge refunded or a payment voided; a provisional unlock; a support credit; a billing-dispute incident | Company events; incidents |

Webhook, API-key and sign-in refusals are **counted**: one row per hour for each route, key or account, with how
many times. A flood of bad requests is therefore one row with a count, not thousands of rows.

## What is never kept

Each row holds:

- the event's type and category;
- the company's id;
- who did it, by kind and id (a member, a staff member, the console, an integration, the system);
- what it was about, by table and id;
- for sign-in events, the sign-in service's account id;
- a short `detail` built only from an allowed list of facts (`COPIED_FACTS`: role, areas, mode, scopes, host,
  hours, system, kind, partner, events, paused, feature) or from a fixed reason.

It never holds:

- a token, a key or a secret;
- an email address or phone number;
- a message or file name;
- a reason someone typed. Staff's reason for a support session or a capability stays in that record's own
  history, which is already restricted.

A webhook's route is cut to its first two path segments, so a connection id or token in the address is not kept.

## Retention

Thirteen months (`SECURITY_RETENTION_DAYS` = 395), so a year-on-year look back still works. The daily
`old security events are deleted` job removes older rows in batches.

## What is not captured, and why

- **A signed-in person refused by a company they don't belong to, or a non-staff caller refused by the staff
  console.** These refusals happen inside the record's queries and mutations. A refused mutation keeps none of
  its writes, and a query cannot write at all, so there is nowhere to file them from. The person sees "Not found."
  and nothing is changed.
- **Failed passwords and codes at sign-in.** The sign-in service checks these and keeps their logs; Selestial
  never sees them. Use the sign-in service's dashboard for those.
- **Load-based anomalies** (an unusual number of requests from one account) beyond the detectors that already
  open incidents (`verification_abuse`, `messaging_inbound_spike`).

## When something looks wrong

| You see | Do |
|---|---|
| Webhook signature refusals for one route | If it is every delivery, the provider's secret on the backend is wrong or was rotated: check Staff › Key health. A burst from nowhere is someone probing: nothing was processed. |
| API key refusals for one company's key | Usually a revoked key still in someone's server. The Owner sees the same in their developer request log. |
| A sign-in confirmation refused: "another person" or "signature does not verify" | Someone tried to raise a session's factor evidence with a token that isn't theirs. Look at the account in the sign-in service and treat it as a security incident (docs/operations/02-incidents.md). |
| Ownership handed over, two-step turned off, and a new API key, close together | Ask the company's Owner, through a channel already on record, whether it was them. |
| A refund found in Stripe that Selestial did not make | Someone refunded directly in the company's Stripe account. That is allowed, but confirm with the Owner if it is unusual. |
