# Agreements

The company's own agreements: customer and service documents, workforce documents, reusable supporting
documents and business relationships. They live under **Company → Agreements** (`/app/agreements`).
Selestial's own Terms and the company's acceptance of them are a different thing and stay under
**Settings → Selestial Terms & Agreements** (`convex/agreements.ts`).

## What was reused, and what was added

| Reused | How |
|---|---|
| Company Chat (`docs/chat`) | Chat gets agreement tools (`convex/lib/chat/agreementTools.ts`) that call the same functions the workspace uses. An agreement started in Chat is the same record in Agreements (`agreements.conversationId`); a card in the thread opens it. `chatArtifacts` stays for other drafts. |
| Builders, roles, events, tasks | Every public function is a `companyQuery` / `companyMutation`; consequential tools are `confirm` tools bound to a preview hash; renewal reminders are ordinary tasks. |
| Signature provider idea (`lib/recruiter/signature.ts`) | Extended into `lib/agreements/signing.ts` (create, withdraw, remind, fetch signed, verified webhook). Hiring offers keep their own simpler adapter. Both are chosen with `SIGNATURE_PROVIDER`. |
| `companies.plan` | The one plan record (set by Selestial staff). There is no subscription, metering or billing system behind it. |
| Compliance profile | Prefills the legal name, signer and state. |

Added: `convex/lib/agreements/*` (catalog, clauses, variables, compose, intake, legal, access, store, signing,
signingStore, templates, upload, pdf, hash, diff, views, standing, facts, agents), `convex/companyAgreements.ts`,
`agreementTemplates.ts`, `agreementFiles.ts`, `agreementSigning.ts`, `agreementRenewals.ts`, the
`/webhooks/signature` route, three crons, eight tables, and the UI under `src/components/app/agreements`.

## Tables

`agreements` (state, lifecycle, terms, copied clause kit, parties), `agreementVersions` (immutable, hashed),
`agreementLinks` (record lookups), `agreementComments`, `agreementTemplates` + `agreementTemplateVersions`,
`agreementFiles` (originals), `agreementSignatureRequests`, `agreementProviderEvents` (idempotency). All but
the last carry `companyId`; all are in the company export (`lib/trust/exportTables.ts`).

## The pages

Plain white glass, one thin violet outline a screen (`docs/design-system/10-violet-glass-cards.md`). There are no tabs: a page
opens with where things are and the one thing to press, and everything else is a press away.

| Page | Address | File |
|---|---|---|
| What needs you, most pressing first | `/app/agreements` | `overview.tsx` |
| Every agreement, split All, You, Them, Signed, Put away | `/all` (`?view=you`, `?q=`, `?find=1`); `/awaiting-signatures`, `/renewals` and `/archive` are the same list opened that way, and the older `?view=drafts` and so on still work | `library.tsx` |
| One agreement | `/<id>`; an earlier version is `?version=2`, its versions are `?view=history` | `detail.tsx` (the page), `turns.tsx` (what each state says and gives), `sides.tsx` and `terms.tsx` (what opens at the side), `facts.tsx` and `paper.tsx` (the paper), `document.tsx` (every word), `history.tsx` |
| Start one, bring one in | `/new` (`?customer=<id>`), `/new?mode=upload` | `new.tsx`, `upload.tsx` |
| Templates, one template | `/templates`, `/templates/<id>` | `templates.tsx`, `template.tsx` |
| What a signer sees | `/c/sign/<link>` | `src/components/public/sign-page.tsx` |
| A client's papers | the client's Documents tab | `src/components/app/clients/documents.tsx` |

**Whose turn it is** is decided once, on the server (`convex/lib/agreements/standing.ts`), for the person asking: what one role must do, another
only waits on. The front page, the list, the agreement and a client's papers all read it, so they can't disagree. `agreement-words.ts` puts it in words.

**The short version on the paper is only a guide.** It is the agreement's own answers, a line each, with a blank where nobody has answered.
Every word is beside it, and is what gets approved and signed. A signer is not shown the short version: a shorter reading of the terms next to
the Sign button could be taken as the agreement. Showing one there is the owner's decision, with a lawyer.

**A signature is drawn only where one was recorded.** "Opened" and "arrived" are said only when the record has them.

**A yes is held, not tapped**, and what it means is written beside it. Held presses: approving a version, sending again to a corrected address,
approving a template.

Checks: `convex/agreementScreens.test.ts` walks one company through every state and, with `AGREEMENT_SCREENS_OUT=1`, writes the records that
`agreements.test.tsx`, `node tests/visual/app.mjs <directory> agreement` (pictures) and `node tests/visual/agreements.mjs` (presses, and an
accessibility scan in both themes) are drawn from.

## Four things kept apart

1. **Drafting.** A version is never edited. An answer or an edit saves the next version; `baseVersion` must match.
2. **Workflow.** draft → needs review → approved → sent → partially signed → signed, plus declined, withdrawn, expired, delivery failed. Approval names a version and its hash and is cleared by any new version. A document out for signature or signed cannot be edited; a change is an amendment or replacement (a new agreement pointing back).
3. **Lifecycle.** Effective date, term, renewal decision date, expiry, termination, supersession. `signed` with a future `effectiveOn` is "starts later". A renewal date opens a task; it never renews anything by itself. When an agreement's own words renew it, the page shows the last day to say no, and "Let it renew" (`letItRenew`) is a person recording that its next term has begun.
4. **Provenance.** `unsigned`, `provider_signed` (the signing service reported every signer), `externally_signed` (a named person verified an uploaded signed copy; Selestial collected nothing).

## Text comes from clauses, facts come from people

`lib/agreements/clauses.ts` is the shared clause library; a document type is a list of clause keys. The
model never writes legal text: it supplies facts through `record_agreement_answers`, which the validators
check (`compose.validate`). A fact nobody gave renders as `[[TO CONFIRM: …]]`. Approval needs every
required answer; sending also needs zero `TO CONFIRM` items, so text that needs a lawyer
(employment terms, background-check disclosure, separation, data terms) cannot go out unedited. A copy of
the clauses is stored on the agreement, so editing a template or the library never changes an existing one.
Hand-edited text is protected: an answer that would rewrite it is held and the clauses it touches are listed.

## Per sale (`lib/agreements/coverage.ts`)

A service agreement belongs to a sale: a Sales booking or an accepted proposal. A sale that needs one starts
its own, with two exceptions:

- **Repeat customer.** If the customer already has a signed agreement in force for the same service line,
  the new sale points at it (`bookings.requirements.agreement.coveredBy: "earlier_sale"`, or the proposal
  setup's `agreementId`). Nothing new is drafted or sent, and the booking can confirm without waiting.
- **New service line.** A sale in a line the customer has not signed for starts its own agreement. The lines are:

| Line | Agreement types |
|---|---|
| Residential | one-time, recurring, deep cleaning, move-in/out |
| Commercial | commercial MSA, office/janitorial |
| Short-term rental | turnover, property management |
| Each specialty | post-construction, specialty, event/emergency and specialized facility are each a line of their own |

"In force" means the agreement passes the pay link's test, `signedAtCurrentVersion`: the exact current
version is signed. It also means the agreement is not archived, terminated, expired or superseded, and is
linked to this customer. A draft, an agreement out for signature, a declined one and an ended one cover
nothing. If the covering agreement is later edited, every waiting booking that uses it goes back to
"waiting for signature" (`bookings.agreementChanged`).

The checks run in four places:
- when the office requests a booking;
- when the Sales agent books;
- when the agent's quote states whether an agreement follows;
- when a proposal is accepted.

The booking form shows which agreement covers the sale. Online booking (`/b/...`) still asks every visitor
to accept the agreement. The visitor is not signed in, so an email typed into a form is no proof that they
are a repeat customer.

## Access (`lib/agreements/access.ts`)

| Class | Documents | Office | Manager | Owner |
|---|---|---|---|---|
| company | customer, supporting, scope/authorization/notice types | read, draft | read, draft, approve, send | all |
| workforce | confidentiality, handbook, equipment, keys, safety acknowledgments; vendor and partner agreements | none | read, draft, approve, send | all |
| restricted | contractor, subcontractor, employee offer, employment, compensation change, background-check, separation | none | none | all |

The class is checked on get, list, search (a separate search filter per class), record panels, export, compare,
comments, signing and every Chat tool. A document you may not read is "Not found.", and nothing counts or hints at
hidden ones. Seeing a cleaner's schedule grants nothing. Audit events record actions and small facts, never the
document or a comment.

## Plans

Both: library, standard templates, guided drafting, version history, basic approval, signing as implemented.
Scale only (server-checked): second-approver routing. Template governance across locations and the customer
portal are not built, so they are unavailable on every plan. No usage limits or signature charges exist.

## Signing

Signed in Selestial by default (`HOSTED`, once the link secret is set): each signer is emailed their own link to `/c/sign/…`, reads the exact
approved version, agrees and types their name (`convex/sign.ts`, `lib/agreements/hostedSign.ts`). There is no separate signed file: the signed copy is that version with each
recorded signature under it (`exportVersion` returns them, and the page makes the PDF).

**An email that never arrives** is noticed from the message itself (`afterSigningEmail`, called where a message fails to send, bounces or is delivered). The signer
is marked, the agreement needs a person, and `fixAddress` takes the request back, corrects the address, approves the same version again and sends it. It needs
someone who may approve, and is refused where two people must.

**Signed ahead.** When Recruiter sends a worker's agreement under the Owner's approval (`docs/recruiter/15-screening-and-hiring-path.md`), the company's side is added after the worker
signs. The page says "signed ahead, added last" and asks nobody for it. If that approval stops covering it, the page sends the Owner to the worker's own page to sign by hand. A copy says when the
name was typed and when it was added.

`SIGNATURE_PROVIDER` can name an outside service instead. `mock` is a test double only, and no outside adapter is built. To add one: implement `SigningProvider`
(`createRequest`, `withdraw`, `remind`, `fetchSigned`), name it in `signingProvider()`, set `SIGNATURE_WEBHOOK_SECRET` and point the provider's callbacks at
`POST <convex site>/webhooks/signature` with `x-selestial-signature: sha256=HMAC(body)` and a JSON event
`{eventId, requestId, type, signerEmail?, at}`. Reports are verified, applied once per event id, ignored after the
request ends, and "completed" never overrides a missing signer. Reminders are limited to one a day.

## Uploads

`register` keeps the file; a scheduled action reads its first bytes (so a file that is not what it claims is
removed), extracts plain text only, and suggests a type; a person files it as an agreement or a supporting record
(insurance, license, official forms are never generated). PDF and Word are kept but not read. No malware scanning.
Unfiled uploads are removed after a day.

## Agents

Reads only, and only where they exist: `agreement_terms_for_customer` (scope, access, schedule, cancellation and
corrective terms for Dispatch and Quality; documentation-photo and advertising permission as two separate answers
for Marketing), `worker_document_status` (Recruiter's onboarding and the Cleaners workspace), `create_agreement_amendment` and the renewal task
(Retention), `start_agreement` for customer documents (Sales) and permitted workforce documents (Recruiter),
`read_agreement` and `list_agreements` (Customer Care). A clause is never an operating rule: changing a price,
schedule or onboarding setting is its own validated action. Marketing, Quality and Customer Care
are not built, so Chat performs these reads for a person today.

## Operational vs external

| Works now | Needs outside setup |
|---|---|
| Library, search, filters, overview, templates, versions, comparison, comments, approval (incl. Scale second approver), PDF export, uploads, supporting records, signing in Selestial, amendments, lifecycle and renewal reminders, Chat intake and revision, access control, audit, export | An outside e-signature service, if one is wanted: its adapter and credentials. A live model key (`ANTHROPIC_API_KEY`) for Chat's wording (not exercised against the live API). Subscription billing. Customer portal. Counsel to review any template you rely on. |
