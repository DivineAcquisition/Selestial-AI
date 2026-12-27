# GoHighLevel funnel tracking for the Selestial SaaS

Selestial product activity is copied into the GoHighLevel location `lD4QK8YDVqL9cLDI2xKI`, pipeline
**Selestial Trial**, so that location's workflows and dashboard can follow the funnel. This is tracking
only. It does not turn the retired prospect CRM sync back on (`docs/growth/02-ghl-cutover.md`), and it
does not touch a cleaning company's own HighLevel connection.

Code: `convex/ghlTracking.ts`, `convex/lib/ghlTracking/*`. Nothing is sent until the credentials below
are set on the Convex backend. This change does not deploy and does not call the live location.

## Product events

| Event in the app | Exists | What GoHighLevel receives |
| --- | --- | --- |
| Signup: Owner creates a company, email verified | Yes (`companies.create`, `acquisition.confirmRegistration`) | Contact upsert, opportunity **New Lead**, tag `selestial-saas` |
| Trial start: Autumn shows a card-required trial running | Yes (`billing.storeAccount` → `recordTrialActivated`) | Stage **Trial Started**, tag `trial-started`, **Trial Started Date** |
| Demo booked: calendar webhook accepted the booking | Yes (Cal.com, iClosed, legacy GHL calendar webhook) | Stage **Demo Booked**, tag `demo-booked` |
| Trial conversion to paid: first verified non-zero plan payment | Yes (`acquisition.invoicePaid`) | Stage **Customer**, status Won, tag `customer`, **Customer Date** |
| Subscription cancel: Autumn shows the plan has ended | Yes (`recordPlanEnded`) | Stage **Lost**, status Lost, tag `lost`, **Lost Date** |
| Demo cancelled | Yes (calendar webhook) | Tag `demo-cancelled`. No pipeline stage: the pipeline has none for this. |
| Demo no-show | Yes, only when staff record that the attendee did not come | Tag `demo-no-show`. A host absence is not a no-show. |
| Checkout opened | Yes, as Meta InitiateCheckout | Not mapped: the pipeline has no checkout stage. |
| CompleteRegistration / Meta Schedule | Yes, already sent to Meta from this app | Unchanged. |

A later event never moves **Customer** or **Lost** backwards. A trial that starts after a demo stays on
**Demo Booked**, and still gets the `trial-started` tag and **Trial Started Date**.

## How the app talks to GoHighLevel

Outbox: a `ghlTrackingJobs` row is written in the same transaction as the product event. A background
action then calls HighLevel API v2 at `https://services.leadconnectorhq.com` with
`Authorization: Bearer $GHL_TRACKING_TOKEN` and `Version: 2021-07-28`.

1. `GET /opportunities/pipelines?locationId=` and `GET /locations/{locationId}/customFields?model=contact` — match **Selestial Trial** and the field names below. Missing names are not created.
2. `GET /contacts/search/duplicate?locationId=&email=` — read existing custom fields so first-touch values are not overwritten.
3. `POST /contacts/upsert` — email, name, company, `source: "Selestial SaaS"`, custom fields. Tags are omitted here because upsert would replace them.
4. `POST /contacts/{contactId}/tags` — add the event tags.
5. `GET /opportunities/search?location_id=&pipeline_id=&contact_id=` then `POST /opportunities/` or `PUT /opportunities/{id}`.

### Contact custom fields

Last-touch fields are updated when the app has a value. First-touch fields are written only when that
field is empty on the contact.

| App value | Last-touch field | First-touch field |
| --- | --- | --- |
| utm_source | UTM Source | First UTM Source |
| utm_medium | UTM Medium | First UTM Medium |
| utm_campaign | UTM Campaign | First UTM Campaign |
| utm_id | UTM ID | First UTM ID |
| utm_term | UTM Term | First UTM Term |
| utm_content | UTM Content | First UTM Content |
| placement | Placement | (none in the location) |
| fbclid | FBCLID | First FBCLID |
| landing page | Landing Page | First Landing Page |

`fbclid` is sent only when the app kept it, which is only while advertising was allowed.

Dates are `YYYY-MM-DD`.

## Meta conversions

**StartTrial, Subscribe and Purchase are already sent from this app** to dataset `1177194188060448`
through Meta's Conversions API (`docs/marketing/meta-conversions.md`). This GoHighLevel work does not
send Meta events.

The GoHighLevel workflow "Trial started to Meta pixel" still has no Conversions API access token saved.
Leave that Meta action off: turning it on would send a second StartTrial for the same trial. The app's
own delivery still needs `META_CONVERSIONS_API_ACCESS_TOKEN` on Convex, and `META_CONVERSIONS_API_ENABLED=1`.
No token was invented or stored here.

The inbound webhook trigger in GoHighLevel is unused. The app writes through the API.

## Environment variables

Set on **Convex**, never as `NEXT_PUBLIC_*`, never committed:

| Name | Purpose |
| --- | --- |
| `GHL_TRACKING_TOKEN` | Private Integration token for location `lD4QK8YDVqL9cLDI2xKI`. Scopes: contacts read/write, custom fields read, opportunities read/write. |
| `GHL_TRACKING_LOCATION_ID` | `lD4QK8YDVqL9cLDI2xKI` |

`GHL_PRIVATE_INTEGRATION_TOKEN` and `GHL_LOCATION_ID` stay reserved for the retired prospect CRM. Tracking
does not read them.

The presenter demo and the sandbox never queue or send these rows.

Company deletion removes `ghlTrackingJobs` rows for that company. A company data export includes those rows, without GoHighLevel ids or delivery errors.

## Workflows in the location

All listed workflows were Draft. After this is deployed and the credentials are set:

1. Publish **Capture ad attribution** if it should copy the fields this sync writes. The sync already writes those fields.
2. Publish **Trial started to Meta pixel** only for the tag and date. Leave its Meta conversion action unsaved.
3. Publish **Demo booked**, **Customer won**, **Lost**, **Demo no-show** and **Demo cancelled** only after checking they do not also send Meta events the app already sends (`Schedule`, `StartTrial`, `Purchase`, `Subscribe`).
