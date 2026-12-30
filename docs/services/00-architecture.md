# Services

**Company → Services** (`/app/services`) is where a cleaning company designs what it sells, prices
it, checks what each job leaves it, and changes it safely. It replaced Settings › Services & pricing on
November 16, 2026; the old page redirects here.

It is the company's own pricing for its customers. Selestial's plans, Autumn billing and credit rates stay
under Settings › Plan & Usage.

## Decisions on record (Malik, November 16, 2026)

| Question | Decision |
|---|---|
| Categories fully supported at launch | Homes, short-term rentals, commercial. Property management, post-construction and specialty are templates that start on a walkthrough. |
| Audience | Internal builder first. Published services feed visit creation, Dispatch, checklists, Chat and agreement scope. Nothing customer-facing yet. |
| Who publishes | The Owner approves every live change. Chat and agents draft and submit; no tool publishes. This keeps the product brief's rule that changing prices always needs a person (`PERSON_ONLY` in `convex/lib/permissionCatalog.ts`). |
| Pricing methods | All of them, through one engine. |
| Research | Runs on its own when setup is finished (with a switch to skip it). Web research is one research brief: 10 Selestial Credits, on rate card `2026-11b`. |
| Recurring, packages, property prices | Modeled with real calendars and labeled annual averages. Nothing charges a customer. |
| Area and demand adjustments | Area and travel adjustments: yes. Demand pricing: built, off until the owner switches it on and sets its rate, with two triggers (days the owner marks, and how full the day is). The larger applies, never both, and a cap holds. |
| Strategy | Owners choose cost-plus, positioning or market-led. The cost floor is checked whatever they choose. |
| Plans | Everything on both plans. Research uses credits on either. |
| Outside systems | No sync in this release: Selestial connects to no outside pricing system yet. Nothing claims a price changed elsewhere. |

### Property prices (decided November 17, 2026)

| Question | Decision |
|---|---|
| What a property's own price changes | Its base price for one service. Extras, rush, discounts, the minimum and rounding still come from the service. |
| Who approves it | The Owner approves each one in Changes. Managers, and Chat on a person's request, propose it. Visits use it only once it is approved. |
| When the service's price changes | The property keeps its price until a person changes it or its end date passes. The review of a catalog change lists the properties that have their own price. |
| Review or end date | Optional. The Owner gets a reminder two weeks before either one. After an end date, the property pays the service's price again. |

## Where things are

| Piece | File |
|---|---|
| What a service is (validators and types, one definition) | `convex/lib/services/spec.ts` |
| The pricing engine | `convex/lib/services/engine.ts` |
| Profitability | `convex/lib/services/profit.ts` |
| Tables | `convex/lib/services/schema.ts` |
| Checks, hashes, change descriptions, specialists' notes | `convex/lib/services/store.ts` |
| Drafting and review steps (shared by the workspace and Chat) | `convex/lib/services/workflow.ts` |
| Visit pricing and the day's fullness | `convex/lib/services/operations.ts` |
| Property prices: proposing, approving, the price in force on a day, reminders | `convex/lib/services/propertyPrices.ts`; public functions in `convex/propertyPrices.ts` |
| Templates | `convex/lib/services/templates.ts` |
| Import parsing, row by row | `convex/lib/services/imports.ts` |
| Organizing a messy price list: checks, and the model call | `convex/lib/services/arrange.ts`, `arranger.ts` |
| Research rules, screening, company records | `convex/lib/services/research.ts`, `researchStart.ts`, `webResearch.ts` |
| Public functions | `convex/services.ts`, `convex/servicesImports.ts`, `convex/servicesResearch.ts` |
| Chat tools | `convex/lib/chat/serviceTools.ts` |
| Screens | `src/components/app/services/*`, pages under `src/app/(product)/app/services` |
| Routes, the pages and windows of one service, and older links | `src/lib/app/services.ts` (`PARTS`, `WINDOWS`, `placeOf`, `olderPlace`); navigation entry in `src/lib/app/navigation.ts` |
| Every sentence the pages say about a service | `src/lib/app/service-words.ts` |
| One service: its front, its frame, its pages, its windows | `service.tsx`, `page.tsx`, `price.tsx`, `moves.tsx`, `parts.tsx`, `own.tsx`, `windows.tsx`, all in `src/components/app/services/` |
| What is on screen, saving it, and conflicts | `src/components/app/services/desk.tsx` |
| Talking to Selestial about a service | `src/components/app/services/assistant.tsx` |
| A card's sample price, and who checked a change | `convex/lib/services/card.ts` |
| Reviewing several drafts together | `src/components/app/services/review-all.tsx`, page `/app/services/review` |
| Selestial's draft edits and safe undo | `convex/lib/services/edits.ts`; table `serviceDraftEdits` |
| The pieces every page is made of; tips, switches and amounts other areas share | `look.tsx`; `shared.tsx` |
| Animated price | `src/components/app/services/visuals.tsx` |

## The pages (December 30, 2026)

Services is a menu of cards. Each card opens one service, shown as how it runs: they book, they pay, who goes, they clean,
you keep. Each of those is a way into its own page. It stays under Company and is about the company's prices for its
customers, never Selestial's own plans.

These pages show few words on purpose. Each top answers one question, each page has one main press, and red is only for
what failed or was refused. Nothing the older pages could do was removed.

**The front page** (`home.tsx`)

- **The one that needs you is the big card**: its new price beside the old one, and its steps: who changed it, what the
  agents found, your yes, live. The Owner holds **Hold to publish** there. If an agent isn't sure, the card says so and
  opens the service instead: a doubt is looked at before a yes.
- Several wait in turn ("1 of 3"), and **Publish several** opens them together.
- **The other cards** say the price a usual job pays, with its unit. A service with no price says "No price yet", never $0.
- With nothing waiting it says so, and the kinds narrow the cards.
- **The menu with three dots** holds the rest: Bring in my prices, Publish several, Try a job, Market prices, Your costs
  (Owner), Every change, and Not offered any more.
- A Manager sees who has their change and can take it back. Office staff see what they can offer and Try a job.
- **What Selestial used** (`services.startingPoint`) shows who the company cleans for, what it offers, its areas, and
  whether costs are known, with where each came from: you said so, a file, found but not checked, or not known yet. Two
  answers that don't match are both shown and never picked.

**The first visit** offers four ways: Write them for me, Bring in my prices, Work them out from my costs, Start empty.

- **Write them for me** runs `configure.regenerate({ kind: "services" })`, the same idempotent build onboarding uses. It
  adopts drafts already made from the same template and never rewrites one someone edited (`buildServices`).
- When setup doesn't know who the company cleans for, it links to setup instead.
- While it writes, the page shows the real `configOutputs` state, and the reason if it stopped.

**One service** (`service.tsx`)

- The front: how it runs, the change that waits (or what is missing), and the rest: Extras, Own prices, History, Market
  prices. On a computer the pages are also across the top.
- `?part=` opens a page and `?open=` opens a window over whatever is behind it. So Back works, and a link can point at
  either. `olderPlace` sends older links (`#price`, `?panel=review`, `?finish=1`) to the page that does it now.

| `?part=` | Page |
|---|---|
| `price` | Each amount, and a job to try beside it |
| `when` | When the price changes: ten things, each a switch with its figures in a window |
| `included` | Tasks by room, photos, and what isn't included |
| `extras` | Extras, each with its price in its row |
| `team` | How many go, how long, skills, tools, what must be true first |
| `booking` | What customers are asked, and when you look first |
| `guests` | Rentals only: turnover times, laundry, restocking |
| `own` | Homes with their own price |
| `costs` | Owner only: where the money goes |
| `history` | Every version, and going back to one |
| `finish` | Only what a new one still needs |

| `?open=` | Window |
|---|---|
| `review` | Check it, then publish (or send it to the Owner) |
| `assistant` | Tell Selestial |
| `words` | Name and words |
| `customers` | What customers and the team see, today and with the changes |
| `method` | Another way to price it |
| `back` | Send it back |
| `stop`, `restore` | Stop offering it, bring it back |
| `own` | Give a home its own price |
| `conflict` | Two people changed it |

**Changing one** (`desk.tsx`)

- What is live can't be typed over: **Change it** starts a draft. While a change waits for a yes, changing anything takes
  it back, and the page says so first.
- Edits are saved after 900 ms against the revision they started from, one save at a time, and at once when the page is
  left. A second save waits for the first, so your own slow save is never mistaken for someone else's.
- A refused save keeps both versions until one is picked. A newer draft is adopted only when nothing on screen is unsaved.
- An amount half typed ("3x") is never saved.

**What customers see** uses the same engine booking uses (`engine.quote`), for today and for the changes. **Try a job**
changes the inputs on screen only. Nothing is booked, quoted or saved.

### Selestial on a service

The line under each page and its window are Chat, focused on one service. It uses the same `chat.send`, run, tools, credits and
retry (`ConversationBody` from `chat/thread.tsx`). It is not a second assistant and does not send the person
to Chat.

- **Its conversation.** The first message creates a conversation with `origin: { kind: "service_draft",
  serviceId }`. `conversationFocus` tells the model to:
  - work on that service only, with `read_service` and `edit_service_draft`;
  - use only amounts the person gave or that are already on the service;
  - never publish.

  `services.assistant` finds the person's own conversation again, since conversations are private.
- **Stale answers change nothing.**
  - Before sending, the page saves any unsaved edits. It then sends the draft revision on screen
    (`draftRevision`, stored on the chat message). A live service with no draft sends none.
  - `edit_service_draft` refuses if the draft has moved since (`staleRequest`, `edits.ts`). It tells the
    model why, so a late answer never overwrites newer manual edits.
  - Edits the same answer already made don't count as moved.
- **What it changed, and Undo.**
  - Each edit Selestial makes is recorded part by part, before and after, in `serviceDraftEdits`, with its
    summary from `describeChanges`.
  - Undo (`services.undoEdit`, Owner or Manager) puts back only the parts that still hold what Selestial
    wrote. Parts changed since are kept and named.
  - A second Undo changes nothing.
- **Honest states.** Thinking, failure, retry and stop are the chat run's own states. Credits follow
  `aiExecutions`: one per answer, and a retry of a failed answer isn't charged again (`docs/chat`).
- **Say it in your own words** (`/app/services/new`) creates the draft, sends the description to Selestial, and opens the
  service with its window showing.

### Finishing a draft (`finish.tsx`)

`gapsOf(spec)` lists what a draft still needs, by who can do it:

- **Selestial**: a customer description, what's included, what's not included, and the questions a
  price needs. Selestial writes these from what is already on the service.
- **Price**: the price itself, set by the person.
- **Confirm**: that example prices fit the company's market, and each requirement.
- **Fix**: any other blocker, with the section where it is fixed.

The **finish** page (`?part=finish`) asks only for these, in order, the price first:

- The price is typed right there. The Owner, when their costs are known, also sees what their costs suggest:
  `suggestPricing`, the arithmetic onboarding uses, with how it got there. **Use these** is the Owner's own choice.
- Each requirement is a yes only a person gives.
- **Write it for me** saves what is on screen, then sends one request built only from the words and lists that are missing
  (`finishRequest`, `gaps.ts`). The request forbids changing any amount and forbids submitting or publishing. It carries the
  draft revision, so the stale guard and Undo apply.
- Each item is ticked off as it is done, and the last press is **Check it**.

A card that isn't finished, a new service, and "Not ready yet" in Publish several all open it.

A draft with no price says "No price yet", never a firm price.

### Check it, then publish

`services.reviewPreview` reads everything from the saved draft on the server:

- what changes, and example prices before and after (`priceComparison`);
- blockers and warnings;
- what publishing does (`impactLines`);
- the booking forms that offer the service, live or not (`bookingForms`);
- any change already open.

The window waits for the last edit to be saved, and acts only on the revision it shows.

The impact text matches what the application does:

- New quotes and visits use the new version.
- Live booking forms that offer the service show it as soon as it is live. No booking form is published or
  changed by publishing a service.
- Booked visits keep their scope and price, and sent and accepted proposals keep theirs.
- Recurring customers keep their price. If a Sales recurring plan is changed later, it is re-priced from
  the live service, with the Owner's approval unless the Owner made the change.
- Property prices and signed agreements keep theirs.

No blanket grandfathering is promised.

What each role sees:

- **Owner: Hold to publish** (`services.publishDraft`), after saying why. The revision they checked is submitted, approved
  for its exact hash, and published or scheduled, in one step. Every check of submit, approve and publish
  still runs. A retry finds no draft and changes nothing.
- **Manager: Send it to the Owner** (`services.submit`). Agents can do neither.
- **A change already waiting**: the Owner can hold to publish it, say yes and publish later, or send it back with words.

A yes that puts something live is always a held press, so a stray tap can't do it.

**Several at once** (`/app/services/review`): changes that were sent and drafts that are complete are in one list with
checkboxes. One an agent isn't sure about starts left out. One reason covers the drafts; a change someone sent already
says why. Each is published, or sent, on its own for the exact version shown. One that fails says why, and the rest keep
their results.

## Showing, not explaining

These rules apply to every Services screen:

- **Only what is needed to fill a field stays visible**: the unit beside every amount, and a few words under it. An empty
  amount says what empty means ("None", "Never").
- **The effect is shown, not described.** The job beside the price moves as the amounts change.
- **A setting that is off takes one line**, with its switch.
- **Totals first.** Every line of the total is in "How it adds up", folded. A job you look at first is "From $400.00" or
  "Set after a walkthrough", never a bare number or $0.
- **Costs are a picture with words.** One bar splits a job's price into what it goes on and what you keep, with the full
  split as the bar's accessible name. Profit is never called "net profit", and costs that weren't entered are named.
- **A change shows only what moves**: the job, its new price, and what it was. Jobs that cost the same say so.
- **Example prices are named.** `keptTemplateAmounts` (`convex/lib/services/store.ts`) lists the amounts that still exactly
  match a ready one's numbers. The Owner can't publish until they say those are their prices.
- **Who changed it is shown.** An amount Selestial wrote carries its mark until a person changes it.
- **Market prices start a real Chat conversation.**
  - The page opens on Chat's own composer with ideas to start from. Sending creates a conversation with `origin: research`
    (`chat.send`) and opens it in Chat (`docs/chat/00-architecture.md`).
  - Chat can start a brief with `start_research`, after the person approves. Looking on the web costs 10 credits. When it
    finishes, the conversation gets a "Research ready" message, and `read_research_brief` reads it.
  - Earlier chats and every brief are listed, with where each started. Office sees the briefs without the box.
- **Your price sits beside theirs only when both are where a price starts** (`advertised_starting`), so like is compared
  with like.
- Motion respects reduced-motion settings, and screen readers hear the final price, never the frames in between.

## One catalog

- `services` holds identity: a stable `key` (a migrated service keeps its Settings id, so visits that name it
  still resolve), its status (`draft`, `active`, `archived`) and which version is live.
- `serviceVersions` are immutable. Each stores the whole spec and the SHA-256 of its canonical form. A
  rollback writes a new version whose `basedOn` names the old one; history is never rewritten.
- `serviceDrafts` holds the one working draft per service, shared by people and Chat. Every save names the
  revision it started from. A different revision is refused, with who saved and when. Nothing is overwritten
  unless a person chooses "Save my version over theirs".
- On first open by the Owner, the services in `companies.businessSettings.services` are copied once into
  version 1 (live, `source: "settings"`). Settings' copy is left as a record and is no longer read once
  `companies.servicesMigratedAt` is set. Before that, `jobs.create` still reads it, so nothing breaks
  between deploy and first open. `services:migrateCompany` (internal) moves a company without anyone
  opening the page.

## The engine

Pure, deterministic code. It never reads the clock, randomness or the database. The builder preview, Pricing
Studio, Chat and visit creation all call it, so the same version and inputs give the same price everywhere.
A model never produces a price.

**Methods:**

- fixed per visit;
- hourly per cleaner, or hourly for the crew. The label always says which, with a minimum and billing
  increments;
- size bands, half-open, where each band covers its lower bound up to but not including its upper bound;
- rate per square foot or meter, in millicents, so $0.085 survives;
- bedrooms and bathrooms;
- per unit (room, load, window, turnover);
- recurring package, priced per calendar month;
- custom quote, with an optional "from" price that is always labeled.

**Calculation order** (`CALCULATION_ORDER`, shown to owners in these words):

1. Base price from the method.
2. Property condition. Price and time change separately; a level can require a walkthrough.
3. First-clean reset.
4. Extras. An extra linked to an included task is shown as included and never charged.
5. Short-term rental laundry, by load.
6. Area or travel.
7. Rush or after-hours.
8. Demand, when on: the larger of a marked day and a busy day, never both, capped.
9. Recurring discount and promotion, on the cleaning amount only, combined by the service's rule. "Best only"
   applies the larger. "Stack" applies the recurring discount first and the promotion to what remains. The
   total discount never passes the service's limit. Only approved promotions, inside their dates, apply.
10. Minimum charge.
11. Rounding.

**How results are reported:**

- Every line is rounded half away from zero when it is computed, and the total is always the sum of the
  lines shown (tested across a grid of inputs).
- Restocking billed at cost is listed as "billed after the visit" and is never in the total. Condition
  charges apply only after a person reviews photos.
- Each result is one of: **firm**; **estimate** (hourly work, or an assumed input such as an unstated
  condition, postal code or date); **walkthrough** (above the largest band or area limit, a severe
  condition, a flagged answer, a custom quote, or a postal code outside a refusing service's areas); or
  **incomplete**, which lists exactly what is missing. A walkthrough or incomplete job has no price unless a
  "from" price is set, and that is labeled.
- Time is labor-minutes (all cleaners) and minutes on site (on the clock). The engine warns when a visit
  passes the service's longest visit, suggesting a crew that would fit. It also warns when a turnover cannot
  fit between checkout and check-in, and when laundry passes the site's machines.

**Recurring schedules are calendars, not "four a month":**

- Every 7 days is 52.18 visits a year (4.35 a month on average, 4 or 5 in a given month).
- Every 14 days is 26.09 (2.17 on average).
- Twice or once per calendar month is exact.
- `scheduleDates` lists the real dates, clamping a 31st to the month's end.
- Studio shows the twelve-month calendar and labels every annual figure as an estimate.
- A monthly package keeps one price per calendar month and shows the per-visit annual average.

**Checks before review** (`checkSpec`):

- Blockers:
  - an unnamed service;
  - overlapping or gapped bands;
  - malformed amounts;
  - demand pricing on without a cap or a trigger;
  - illustrative amounts not confirmed;
  - requirements not confirmed.
- Warnings:
  - a price drop or a jump of more than 50% at a band boundary;
  - $0 prices;
  - an extra that is also an included task;
  - missing scope or exclusions;
  - unapproved promotions.

## Profitability

From the costs the Owner entered under Pricing setup (`pricingProfiles`). These costs are the Owner's alone,
like pay: Managers and Office never receive them.

- Pay is one model at a time: hourly with payroll costs, a set amount per cleaner per visit, or a share of
  the price. The models never mix.
- Direct costs are labor, supplies, travel, equipment, laundry by load, and card fees (percent plus fixed).
- Contribution after direct costs is labeled as not net profit. "Estimated operating profit before taxes"
  appears only when an overhead allocation is entered.
- Margin is a share of price and markup a share of cost. Both are said in words: "It keeps 48% of the price, 91% on top of its
  costs." A price is only called fine when it keeps what the Owner asked for and isn't under their smallest job (`priceSays`).
- A cost not entered is listed as missing and never counted as $0.
- The floor price and the target price are solved, not estimated. Costs that grow with price, such as a
  revenue share or a card fee, are included in the solve.
- Prices below the floor margin or the minimum job are flagged.

## Review and publishing

- **Draft.** A person or Chat edits the draft, which is saved after a short pause.
- **Submit.** Submitting freezes the draft as a new version and opens a change `in_review`. The change
  records the version, the live version it replaces, a hash binding the two (plus timing), and the reason.
  It also stores evidence: research, import rows, and example jobs priced before and after. Alongside that
  are the specialists' notes, the impact in words, and whether customers must be told or agreements
  reviewed.
- **Approve.** Only the Owner approves, and approval is for that hash. The Owner may approve only, approve
  and publish, or approve and schedule for the start date.
- **Returned.** Any later save of the draft returns the change, and the approval goes with it. So does a
  live version that moved. Approving or publishing re-checks both.
- **Scheduled.** A scheduled change is published by the scheduler at its start date after checking
  everything again. If anything moved, it is returned with the reason and an event.
- **Published.** The service's live version moves, and other open changes of the same kind are marked
  superseded. The service's checklist template gets a new version if its scope changed.
- **Archive and restore** are changes too, reviewed the same way. An archived service is refused for new
  visits; booked ones keep it.
- **What is never touched.** Accepted quotes, booked visits, recurring customers' prices and signed
  agreements stay as they are. The impact text says so, and repricing an existing customer is a separate
  workflow that is not built here.

Every step writes an event (`service.*`) to the append-only log.

## Property prices

On a service, this is its **Own prices** page (`own.tsx`).

A property can have its own base price for one service, for example after a walkthrough, or for a rental
listing priced differently from the bands.

**Where it shows.** The **Property prices** panel sits under the service, whether or not a draft is open. It
shows three groups:

- the prices in force, each with its date (a due date stands out) and its own cleaner time, marked when it
  kept its price through a change to the service;
- the proposals waiting for the Owner, each linked to its review;
- the ones that ended or were replaced, folded away.

**Proposing.** Owners and Managers choose the customer and property, the base price, optionally the cleaner
time there, a review or end date, and why. The form prices the service's example job at the property and
elsewhere, with the same engine visits use. Sending it opens a change of kind `property_price` in
**Changes**. A newer proposal for the same property and service replaces an older open one.

**Reviewing and approving.** Only the Owner approves, one button, for that exact proposal (its hash).

- The review shows the property and customer.
- It shows the proposed price beside the property's current one (struck through) and the service's price.
- It prices the example job both ways.
- The catalog version is not checked: a property price keeps its price when the catalog moves (the
  decision above).
- What is checked is the property's own price. If another price for the property was approved or ended
  after this was proposed, the review says so and approval is refused.
- Approving writes a `propertyPrices` row (`active`). The one it replaces is kept, marked `replaced`.
- Approving one property's price never touches another property's proposal.

**Pricing.** The engine takes `propertyPrice` (`QuoteInput`), which replaces only the base line ("Base price
for this property").

- The size, rooms or walkthrough the method would need are not asked again.
- Condition, first clean, extras, area, rush, demand, discounts, the minimum and rounding still apply, in
  the usual order.
- The time is the property's own cleaner time when given, else the method's, else the service's usual.
- An hourly service becomes the property's flat price. A monthly package's per-visit average follows the
  property's monthly price.

**Visits.** `jobs.create` looks up the price in force at the property, for the service, on the visit's own
day (`priceInForce`). It never takes one from what a screen or a model sent: `quoteInputValidator` has no
such field, and the server removes one if it appears.

- The visit form reads the same price (`propertyPrices.forVisit`) to show it. "Base price for this property"
  appears in the breakdown, and the price the person saw is checked as usual.
- The saved quote keeps the property price's id in its inputs.
- A visit on the last day of an end date gets the property's price. A visit the day after pays the
  service's price, whether or not the daily sweep has run.

**Dates and reminders.** A daily cron (`propertyPrices.sweep`, 12:23 UTC) does two things:

- Two weeks before a review or end date, it opens one task for a person, about the property. It says
  Selestial will not change or extend the price.
- After an end date, it marks the price ended.

It never proposes, approves or extends anything.

**What's different here** (optional, added November 18, 2026). A property price can also carry the
property's own scope and extras, reviewed and approved with it:

- **Tasks also done here**, one per line: at most 20, 800 characters together. They are added after the
  service's scope on each new visit there, under "At this property:". They are also added to the visit's
  checklist, in an "At this property" section. This happens whether the price came from the engine or was
  typed, because they are scope, not price. When a long service scope would push the visit's scope over
  its 2,000 characters, the service's part is shortened and the property's tasks stay whole.
- **Extras here**: an extra the service sells can be included at no charge at this property, or sold at
  the property's own price.
  - An extra the service already includes stays free whatever the property says.
  - An included extra's time is still planned.
  - The line reads "Included at this property" or "…, this property's price".
  - A price equal to the service's is dropped, and an unknown extra is refused.
- The review lists both, the extras against the service's price, and the impact says them in words.
  Proposing the same terms again is refused. Chat's `propose_property_price` takes `addedTasks` and
  `extras`.

**Ending early.** The Owner can end a price with a reason. Booked visits keep their price.

**On Customers & Properties.** Each customer's row lists the property prices in force for their
properties. Each entry shows the service, the base, its tasks and extras, and its date, and links to the
service where it is changed (`propertyPrices.forCompany`). A full page per customer is still not built.

![Customers & Properties with property prices](../screenshots/services/19-customers-property-prices-1440.png)

**A change to the service.** Its impact says how many properties keep their own price, and its review lists
them under "N keep their own price". An archive request leaves property price proposals alone.

## Operations

- **Visits.** `jobs.create` takes a service key and `quoteInput`.
  - It prices the live version with the engine, using the visit's own date. When the busy-day rule needs
    it, it adds how full that day is: booked crew-minutes against ready cleaners' availability. Nothing
    about the customer is used.
  - It refuses an incomplete or walkthrough job unless a person types the price. A typed price is recorded
    as `priceSource: "manual"`.
  - If `expectedTotalCents` (the price the person saw) differs, the visit is refused, never silently
    repriced.
  - The visit's `serviceSnapshot` stores the version, the quote id and where the price came from.
    `serviceQuotes` stores the inputs, their hash, the lines and the engine version.
  - A property's own approved price, in force on the visit's day, replaces the base (see Property
    prices).
- **Dispatch.** The visit takes the service's crew, skills, arrival window, and the engine's minutes on
  site.
- **Checklists.** Publishing writes the included tasks, by room, with photo requirements, as the service's
  checklist template; visits copy it as before.
- **Chat, sales quotes and agreements.**
  - `quote_service` and `read_service` are the only way Chat states a price or a scope.
  - Agreements and proposals drafted in Chat read scope from `read_service`.
  - Sales and Retention are not released, so their quoting and offer workflows do not exist yet. Their notes
    on each change say so.
- **Not built here:** a customer booking flow, a customer portal, payments, and sync to outside systems.

## Agents and Chat

Chat's tools (`convex/lib/chat/serviceTools.ts`) call the same workflow functions as the workspace, as the
member chatting, with their role as it is now:

| Tool | Kind | Who |
|---|---|---|
| `list_services`, `read_service`, `quote_service`, `run_pricing_scenarios` | read | everyone; draft prices and costs only for Managers and the Owner, costs only for the Owner. `quote_service` takes an optional `propertyId` and uses that property's approved price |
| `start_service_draft`, `edit_service_draft`, `attach_research` | draft | Owner, Manager |
| `submit_service_for_review` | write, approved in chat first | Owner, Manager |
| `propose_property_price` | write, approved in chat first; then waits for the Owner in Changes | Owner, Manager |
| `start_research` | write, approved in chat first (shows the 10-credit cost for web research) | Owner, Manager |
| `read_research_brief` | read | everyone |
| `update_price_book` | unavailable | says publishing is the Owner's, in Changes |

**Rules Chat works under:**

- Edits land on the same draft the workspace shows, attributed "Selestial, asked by <name> in Chat".
- From the workspace's Selestial panel, an edit for a screen that has since moved is refused, and each edit
  can be undone part by part ("Selestial in the workspace" above).
- A workspace tab that was open at an older revision is refused on its next save, and its edits are kept on
  screen.
- Chat never publishes, approves, or confirms that template amounts suit the market.
- The Chat price calculator now takes a schedule and uses its annual average. Every 14 days was being
  treated as 2 visits a month.

**Specialists' checks** (`specialistNotes`, run in code at submission) are structured contributions on the
change:

- **Dispatch** checks that a usual visit fits the longest-visit limit and, for a turnover, the checkout to
  check-in window. It also counts ready cleaners with the skills, and compares the estimate with the median
  time on site of the last completed visits. It can propose a crew size, which a person applies with one
  click.
- **Recruiter** reports how many ready cleaners meet the requirements and whether an open hiring need covers
  the skills. No applicant is named.
- **Sales and Retention** say they are not released.

## Templates

There are 22 structural templates across the six categories. Each one includes:

- scope by room, with photo marks, and exclusions;
- suitable pricing methods;
- required quoting questions with walkthrough rules;
- extras, linked to included tasks where the work is included;
- staffing and time;
- walkthrough situations;
- for specialty, post-construction and warehouse work, the training, insurance or equipment the company must
  confirm.

Every amount is illustrative (`illustrative: true`), and a service made from a template cannot be submitted
until the owner confirms its amounts and requirements in the Review step. Tests check that every template
validates, prices once its questions are answered, and blocks publishing until confirmed.

## Import

CSV or pasted text is read twice, both free to the company: row by row in code, and then organized by Selestial.

### Organized by Selestial (December 30, 2026)

Real price lists are rarely one service per row. The first live one was a grid: a heading for each home size, a row
for each frequency under it, extras and membership notes in a side column. Row by row it became 55 "services" with names
like "EOW". So an import is also organized (`arrange.ts`, `arranger.ts`):

1. **Code tags every number** in the file with an id: `WEEKLY | ⟦n3 $97.50⟧`.
2. **The model says what belongs together** (Claude Sonnet 5.5, the registry's `chat` entry). It answers with ids, never
   amounts: which rows are one service, its method, sizes, schedule and extras, and what is neither.
3. **Code reads the amounts back** by id and checks the rest (`checkArrangement`):
   - an id that isn't in the file, a price used as a size, or bedrooms used as square feet is dropped, and the service says so;
   - wording with a number the file doesn't have is dropped, and so is a task whose words aren't in the file;
   - sizes meet ("1001-1400" then "1401-1800"); a real hole or overlap is said, never filled;
   - bedroom and bathroom prices are kept only when a base plus an amount for each gives back every listed price exactly;
   - an hourly price with no "per cleaner" or "per crew" waits for a person to say which;
   - every amount nothing used is listed.
4. **A person checks it.** Each price shows the row it came from. They pick services and extras, rename them, and make the
   drafts (`acceptArranged`). Nothing is published.

So a price can be put on the wrong service, which the review is for, but it can't be misread or made up.

- Each frequency with its own price for every size is its own service, because one percentage off can't give those exact
  prices. A percentage the list states becomes a recurring discount on one service. **Known gap:** the booking page always
  offers "One time" beside a service's schedules, so a weekly-only service there can be booked once at the weekly price.
  The review says this.
- Lists state no visit times. Drafts start at 60 minutes per 1,000 sq ft (at least 2 hours), and the team notes say to change it.
- An import read before this can be organized later. If its rows were already drafted one by one, the drafts nobody edited,
  submitted, published or put on a booking form can be removed as the organized ones are made; the person sees how many.
- Free, up to 20 a day for each company and 40,000 characters a list. The cost is recorded for staff
  (`services.import_arrange`). When it can't run or fails, the rows are still there.
- Live check: `AI_EVAL=1 OPENROUTER_API_KEY=… CLAUDE_PROVIDER=openrouter npx vitest run convex/lib/services/arrange.test.ts -t live`.

### Row by row

- Each row keeps its source ("Row 4", "Line 7") and its raw text.
- Flags:
  - unclear unit ("$60/hour" without per cleaner or per crew is never decided for the owner);
  - missing price;
  - missing scope;
  - listed twice;
  - already in the catalog.
- A person corrects and drafts each row, or skips it.
- An unclear value becomes an illustrative amount that must be confirmed.
- The row's source travels into the review as evidence.
- An empty, binary or unreadable file is kept as a failed import with the reason, and nothing is created.
- PDFs and photos are not read. Pasted text can be handed to Chat instead, at Chat's normal cost.

## Research

A brief answers one question.

**Free parts:**

- What the company's own completed visits show (count, median booked price, median time on site), counted
  in code and labeled "Your own records".
- Sources the team adds, each labeled by kind of price: starting price, estimate or firm price.

**Web research** (when asked for, and on its own once setup is finished):

- One Anthropic call with the web search tool, at most 5 searches, billed as one `research_brief` through
  the existing Autumn reserve and finalize flow.
- Nothing is charged if it does not finish.
- Code screens the answer:
  - a finding must cite a page retrieved in that run, or it is dropped and the brief says how many were;
  - "company data" can only come from code;
  - AI inferences carry no price.
- A typical range is computed in code only from three or more comparable prices with one unit. It is
  labeled by its weakest price kind and as not a market average.
- If web research cannot run (no model, no rate on the card in force, no credits, billing unreachable), the
  brief says why in words and keeps the free parts.

The brief shows what was found, what is comparable, what remains uncertain, options with tradeoffs, every
finding with its kind and numbered sources, and each source with when it was read and what it could not
show. **Keep it there** attaches a finding as evidence to a service's draft, and it goes into the review. It
never changes a price.

## Permissions summary

| | Office | Manager | Owner |
|---|---|---|---|
| Read catalog, versions, changes, research | ✓ | ✓ | ✓ |
| Price a job from a live version | ✓ | ✓ | ✓ |
| Draft, import, research, submit, withdraw own, start rollback | | ✓ | ✓ |
| Costs, profitability, pricing setup | | | ✓ |
| Approve, publish, schedule, return, archive or restore | | | ✓ |
| Read property prices; visits use them | ✓ | ✓ | ✓ |
| Propose a property price | | ✓ | ✓ |
| Approve or end a property price | | | ✓ |

A record of another company is "Not found." (tested).
