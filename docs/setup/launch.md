# Launch: from a finished setup to a business customers can use

Setup (docs/setup/simple-onboarding.md) prepares private drafts and can't publish them. Launch is the explicit step after it.
The Owner reviews everything on `/app/setup/launch`, says what Selestial may do, and approves once. Each piece is then
published by its own small job, through the same functions the workspace's own buttons use.

## How it works

| Part | Where |
| --- | --- |
| The checklist: outcome, source of truth, operation, proof and repair for each of the eleven rows | `convex/lib/launch/checklist.ts` |
| Records: `launches`, `launchItems`, `launchLog`, `agreementJurisdictions`, `staffingPlans`, `retentionPrograms`, `launchCreatives`, `creativeStyles` | `convex/lib/launch/schema.ts` |
| Starting choices, read from what the Owner confirmed | `convex/lib/launch/facts.ts` |
| The review, and the hash an approval holds on to | `convex/lib/launch/review.ts` |
| The list of pieces | `convex/lib/launch/plan.ts` |
| One handler for each kind of piece, and how each is taken back | `convex/lib/launch/publish/` |
| The runner: approve, work, wait, retry, check again, take back, status | `convex/launch.ts` |
| Drawing the ten drafts | `convex/launchCreative.ts`, `convex/launchCreativeRender.ts`, `convex/lib/launch/creative/` |
| Screens | `src/components/app/setup/launch/`, `src/components/app/creative/launch-drafts.tsx` |

Rules it keeps:

- One launch for each company, and one row for each piece (company and key). Approving twice, from two tabs or after a change,
  finds the same rows. Every handler looks for what exists before making anything.
- An approval holds on to what was on screen. A draft changed since waits for the Owner.
- Setup's cap of eight tasks is unchanged. Launch has its own queue: four pieces at a time, the rest in line, none dropped.
- A piece is one mutation. If it throws, nothing of it is kept; it is tried three times, and the other pieces go on.
- `launch.sweep` (every 3 minutes) restarts a step whose worker went away and looks again at anything waiting.
- Anything the Owner paused, archived or took down stays that way unless they choose it by name.
- Nothing is started for people already on file. Only something that happens afterwards starts a workflow.
- The win-back sequence is marketing: only people who agreed to it get it, and its email carries the business's mailing address
  (Booking rules) and an unsubscribe link. Without the address, its email waits.
- "Your business is ready" is said only when every row that applies is. Pieces outside the plan are counted apart.

## What counts as proof

| Row | Ready means |
| --- | --- |
| Services and prices | Active at a published version that passes every price test |
| Agreements | An approved version, a current qualified review of exactly those words for that state, and a sample for every service with nothing left open |
| Booking pages | The public address answered 200, and a test request went through every step, agreement included |
| Application pages | The public address answered 200; the role is open with its own published form |
| Workflows | The workflow's own test passed and it is published, or the agent that does the work is on the plan and not paused |
| Quality standards | Published versions, and the email service's own answer about the one email |
| Customer support address | An email Selestial sent to it came back into this company |
| Staffing plan | A saved plan read from today's records. Hours nobody gave are "unknown" |
| Repeat-business program | Three saved sequences, each with a published workflow |
| Ten ad drafts | Each file read back from its own bytes: size, and for a video its length and every frame |
| Nearby businesses | At least ten organizations Prospector judged a fit. Fewer is said as the number it is |

## Agreements and states

`convex/lib/launch/jurisdictions.ts` lists official pages for federal law, Maryland, Texas, California, Florida and New York.
They are what a reviewer reads the text against. They never approve anything.

A text is used for a state only when a named, qualified person's review of exactly those words is on record and not older
than a year. There are two ways to record one: the Owner records their own lawyer's (on the review screen), or an admin
records Selestial's counsel's review for every company (`launch.recordCoverage`). One changed word needs a new review.
Until then the home page takes estimate requests, which bind nobody. When the review is recorded, a page this launch made
and nobody edited starts taking bookings by itself.

Agreements already signed keep their own words, whatever happens to the template.

## Marketing drafts

Each is drawn by Selestial's own renderer from the company's records: name, color, logo, live services, live pages. Nothing
is bought, and no outside model is called, so the cost is $0. Videos are 1080 by 1920, H.264, silent with captions.

To move the way a reference video does:

```
node scripts/launch/inspect-reference.mjs reference.mp4 "Name"
```

It measures scene lengths and transitions and prints the input for `launchCreative.saveStyle`. Watch the reference and a
finished video side by side before setting `active: true`. Only pace is taken. Videos already made keep their style until
the company chooses the newer one. With no style saved, Selestial's own is used and the draft says so.

## Settings

| Setting | Why | Without it |
| --- | --- | --- |
| `SUPPORT_EMAIL_DOMAIN` (new, optional) | The domain support addresses are made on. Falls back to `SALES_REPLY_DOMAIN` | No address is made, and the row waits on Selestial |
| `SALES_REPLY_DOMAIN`, `RESEND_API_KEY`, and Resend receiving for that domain | The check has to arrive | The address is never announced |
| `NOTIFY_EMAIL_FROM` or `EMAIL_FROM` | The check and the two notices | They wait |
| `LINK_ORIGIN` | Public addresses, and opening them to check | Pages publish and wait on Selestial |
| `ACTION_LINK_SECRET`, `PUBLIC_FORM_SECRET` | Existing: application links and public forms | Existing behavior |
| Hunter or Data Axle for Prospector | Finding businesses | The row waits, or the Owner uploads a list |

There is no feature flag. Nothing in this release runs for a company until its Owner approves a launch.

## Rolling out

1. Set the settings above. Check that `SUPPORT_EMAIL_DOMAIN` receives.
2. Deploy Convex, then the app. The schema only adds tables and optional fields, so there is no migration or backfill.
3. Launch one internal company. Open its four links signed out, and write to its support address from another mailbox.
4. Have counsel review the agreement texts, and record each with `launch.recordCoverage`.

## Rolling back

- One company: "Take this launch back" on its launch page. It closes the pages, roles, workflows and services the launch
  opened, and archives its drafts and unused templates. Bookings, applications, messages, signed agreements, the support
  address and the log stay. Anything that was there before, or changed since, is left alone.
- The release: revert the code but **keep the schema files** (`convex/schema.ts`, `convex/lib/*/schema.ts`,
  `convex/lib/eventShapes.ts`, `convex/lib/email/managedSchema.ts`, `convex/lib/booking/definition.ts`). Convex checks
  existing records against the schema it is given, so an older schema is refused once any company has launched. Pages, roles
  and workflows a launch published are ordinary records and keep working. Take the launch back first for a company whose home
  page has a different agreement for each service, or tell it that mail to its support address goes to the general inbox.

## Tests

- `convex/lib/launch/launch.test.ts`: prices, terms by state, staffing, sequences, claims, links
- `convex/launch.test.ts`: the whole launch, with signed-out customers and applicants, email, recovery, plans, taking back
- `convex/launchCreative.test.ts`: twenty files for two companies, drawn and read back
- `tests/journey/go-live.journey.ts`: the Owner's side in a real browser, 320 to 1280 pixels, with the ten drafts drawn and played
- `tests/journey/public-pages.journey.ts`: a signed-out customer books and signs, a business asks for a walkthrough, and two people apply
