# Full-platform onboarding: implementation report

An Owner explains the business once, chooses several outcomes, sees what each agent will prepare, buys one plan that covers them, and gets real work to review. This is what was built, what was proven and how, what wasn't, and how to release it or take it back.

Follows [multi-agent-onboarding.md](multi-agent-onboarding.md). Written December 23, 2026.

## Read this first

- **Nothing here has run against a deployed Convex, Autumn's sandbox or Stripe's test mode.** The server functions ran for real, in `convex-test`, with the repository's stand-ins for Autumn and Stripe. The screens ran for real, in Chromium, over those functions. No production system was read or changed, nothing was pushed, and no message, charge or publication was made.
- The baseline is `01a1d77e` (main). No deployed version was checked, so this says nothing about what production runs today.
- Built on `claude/full-platform-onboarding` and merged into main with hosted checkout (#398) and #396, at the Owner's request on December 24, 2026. The merge was tested with hosted checkout off, as it is today, and on.

| Mark | Means |
| --- | --- |
| **Fakes** | The real code ran against stand-ins for Autumn and Stripe |
| **Browser** | The same, driven through the real screens in Chromium (`tests/journey`) |
| **Untested** | Not run |

No result below was verified in a provider sandbox.

## What was wrong, reproduced on the baseline

Each was written as a test of the wanted behavior and run on `01a1d77e`. All ten failed there, which is the reproduction. Numbers 1, 2, 10 and 11 were also seen on the original screens in a browser, over the original functions. Number 9 was reproduced by reading the list in the code.

| # | What the Owner met | Cause | Status now |
| --- | --- | --- | --- |
| 1 | "Your company is already working in Selestial", with every agent locked | A fixed message for any company with no setup row (`setup/flow.tsx`) | Fixed: "Review your company setup", from the plan and records |
| 2 | Chose all eight, two disappeared | The selection was cut to five others when the batch was made (`convex/activation.ts`) | Fixed: all eight survive, in any order |
| 3-6 | Marketing, Prospector, Care and Quality were chosen and nothing happened | They had no first task (`lib/activation/plan.ts`) | Fixed: each has one |
| 7 | Sales first with Retention recommended Launch, which leaves Retention out | The plan came from the first outcome only | Fixed: from the whole selection |
| 8 | An agent's own page sent the Owner back to setup | The pages weren't on setup's list (`lib/setup/routes.ts`) | Fixed |
| 9 | Home never listed work from four agents | A fixed list of four (`activation/home.tsx`) | Fixed |
| 10 | "Everything is running or ready", over eight chosen, six kept and three started | Fixed text, no check | Fixed: headlines are counted from records |
| 11 | The action bar covered all but the top edge of **Confirm purchase** at 1280 by 900. Clicking the button hit the bar | The purchase was drawn under the bar, at the very end of the page | Fixed: it is in the page, above the bar |

[The old message with every agent locked](onboarding/before-1-existing-company.webp) · [All eight, before](onboarding/before-2-all-eight.webp) · [The covered button](onboarding/before-3-purchase-covered.webp)

Read in the code only, not reproduced: a marker in the browser could start a build after a payment page. It is gone; the server continues the purchase.

### Found by driving the real screens

The server tests all passed while these were broken.

| Found | Fix |
| --- | --- |
| "Open" did nothing for a link to part of a page (Retention's plan) or to one record (a Dispatch task) | `safeSetupPath` keeps a plain section and `open=task:<id>`; a refused link now says so |
| An answered question couldn't be changed | "Already answered" lists each answer with **Change** |
| A purchase whose first answer was lost waited for a webhook to be read | `billing.runIntent` reads the plan as soon as billing confirms |
| After a declined card, the message was off screen | Purchase status sits where the Owner pressed, and comes into view |
| Home said "2 decisions needed" and "Nothing is waiting on your decision" together | The second is about approvals, and now says so |
| Home's review list showed one agent only | One item from each agent before a second from any |

## Before and after

| Moment | Before | After |
| --- | --- | --- |
| Describing the business | A text box with chips | Suggested agents, each with why and the Owner's own words; details to confirm; prices, pay, engagement, policies and consent named as theirs to set |
| Choosing | Several, some lost | Up to eight, one first, any set aside and taken up again |
| Preview | The first outcome only | Every outcome: what it makes, from which details, what's open, what it won't do |
| Plan | From the first outcome | One plan for the selection, beside what a cheaper one leaves out. Choosing that one names what is set aside |
| Paying | Depended on the browser coming back | Followed on the server. Closing the tab, two tabs or a lost answer make one purchase and one build |
| Results | One panel, optimistic wording | First useful item, then Also ready, Needs you, In progress, Done, Set aside |
| Home | "Start my first agent tasks" | A headline with checked counts, one next step, a review list, blockers with their fix |
| A company from before setup | "Already working" | Its plan, its records, and a review that changes nothing |

Screenshots, all from the real implementation with made-up companies:

| | |
| --- | --- |
| [In their own words](onboarding/01-in-their-words.webp) | [Outcomes chosen](onboarding/02-outcomes-chosen.webp) |
| [Review and plan](onboarding/03-review-and-plan.webp) | [The purchase](onboarding/04-purchase.webp) |
| [First results](onboarding/05-first-results.webp) | [All eight](onboarding/06-all-eight-results.webp) |
| [Home](onboarding/07-home.webp) | [An existing company](onboarding/08-existing-company.webp) |
| [Connections and permissions](onboarding/14-connections-and-permissions.webp) | [Two tabs](onboarding/13-two-tabs.webp) |
| [Phone: review](onboarding/10-review-phone.webp) | [Phone: results](onboarding/11-results-phone.webp) |
| [Phone: card declined](onboarding/09-declined-phone.webp) | [320 pixels](onboarding/12-outcomes-320.webp) |

## All eight, checked against the records

One company on Operate with nothing on record but its answers. Every row was opened in the browser. **Fakes, Browser.**

| Outcome | First task | What exists | What the Owner reads | Opens |
| --- | --- | --- | --- | --- |
| Sales | `sales.faq_answers`, with configuration | A booking form, three services, proposed answers: 5 drafts | 5 drafts are ready for review | The booking form's builder |
| Recruiter | `recruiter.role_draft`, `role_documents` | A role with its application, an offer letter: 2 drafts | 2 drafts are ready for review | Hiring setup, roles |
| Dispatch | `dispatch.readiness` | 2 decisions: cleaners, texting | 2 decisions need you | Import cleaners |
| Retention | `retention.follow_up_plan` | A follow-up plan | Ready for review | The plan in Retention's Playbook |
| Marketing | `marketing.campaign_draft` | A campaign brief | Ready for review | The campaign |
| Prospector | `prospector.strategy_draft` | A targeting strategy | Ready for review | Strategy |
| Care | `care.playbook_check` | 2 decisions: notice, who Care brings in | 2 decisions need you | Care's setup |
| Quality | `quality.standard_draft` | A company standard | Ready for review | Standards |

Headline: "11 drafts ready · 4 decisions needed". That is 5 + 2 + 1 + 1 + 1 + 1 drafts and 2 + 2 decisions, each record counted once. No AI credits, no messages, nothing published. With an upcoming visit on record, Dispatch reviews its coverage instead.

`convex/setupRegistry.test.ts` fails if an outcome can be chosen without a task, an openable output, a permission and reachable links.

## Which plan covers what

Worked out from what is on sale (`lib/setup/coverage.ts`). No price, credit or allocation was changed.

| Selection | Plan | If the Owner picks Launch |
| --- | --- | --- |
| Any of Sales, Recruiter, Dispatch | Launch | |
| Any of those with Retention, Marketing, Prospector, Care or Quality, in any order | Operate | It names what is set aside, only when they press it |
| An outcome no plan on sale includes | Named as not available | It stays in setup |
| Already covered | No plan step and no card check | |
| On Launch, adding Retention | Upgrade to Operate; billing gives the prorated amount | What they have keeps working |

The $1.00 hold is always described as a check that is released, never as a charge.

## How it works

| Part | Where |
| --- | --- |
| The one status every screen reads | `convex/lib/setup/status.ts`, `convex/setupStatus.ts overview` |
| Proof that a result exists, can be opened by this person, and its state | `convex/lib/setup/evidence.ts` |
| Each outcome's tasks, outputs, permission and links | `convex/lib/setup/registry.ts` |
| Plan for a selection | `convex/lib/setup/coverage.ts` |
| A purchase, from start to one build | `convex/lib/setup/attempt.ts`, `continue.ts`; `setup.startPlan`, `purchase`, `continueBuild`, `sweepAttempts` |
| Suggestions from the Owner's words | `convex/lib/setup/request.ts` proposes, `proposal.ts` checks |
| Screens | `src/components/app/setup/` |

- **Edited work is never rewritten.** Each draft remembers what it was made from and how it looked. A changed answer refreshes a draft only if nobody has touched it.
- **Text can't instruct anything.** A suggestion is limited to outcomes this company can choose and four plain details. It writes nothing until confirmed.
- **Setup never reaches anyone outside.** Work that comes from setup can't send, publish, book or spend, whatever the permissions say.

## Tests

| Check | Command | Result |
| --- | --- | --- |
| Full suite | `npx vitest run` | 6,682 passed, 0 failed, 25 skipped, on the tree that went to main |
| Browser journeys | `npx vitest run --config tests/journey/vitest.config.ts` | 19 passed, 0 failed |
| Types, server | `npx tsc --noEmit -p convex` | No errors |
| Types, app | `npx tsc --noEmit` | No errors |
| Lint | `npx eslint .` | 0 errors, 15 warnings, all in the baseline too |
| Earlier visual checks | `node tests/visual/setup-outcomes.mjs <dir>` | Passed |
| Earlier interaction checks | `node tests/interaction/run.mjs` | 111 passed |
| Build, no deploy | `SELESTIAL_BUILD_TYPECHECK=skip npm run build` | Built. Nothing deployed; no deploy key was set |

Baseline for comparison: 6,437 passed, 25 skipped.

| Situation | Kind | Result |
| --- | --- | --- |
| New Owner, own words, card on Stripe's page, one build, first draft, Home | Browser | Pass |
| All eight: survive a reload, built once on a double press, counted, opened | Browser, Fakes | Pass |
| Stop before paying; choose the cheaper plan | Browser, Fakes | Pass |
| Two tabs buying at once | Browser, Fakes | Pass: one purchase, one build |
| Billing's answer lost | Browser, Fakes | Pass: asked again with the same key, one invoice |
| Tab closed on the payment page | Browser, Fakes | Pass: built without it |
| Hosted checkout on: reviewed here, confirmed on the partner's page, left and resumed | Browser, Fakes | Pass: nothing built before payment, one build after |
| A purchase closed while it waits for a card | Browser, Fakes | Pass: folded to one line with a way back, never hidden |
| Card declined | Browser, Fakes | Pass: nothing charged, answers kept |
| Bank wants the $1.00 check approved | Fakes | Pass: a full plan goes on, and its first payment asks the bank. That bank window is existing code, **untested** here |
| Payment confirmed, build fails | Fakes | Pass: "Retry setup", no second purchase |
| Answers changed between paying and building | Fakes | Pass: nothing built from the older ones |
| Offline, failed save, two tabs editing | Browser | Pass |
| Back, Forward, reload | Browser | Pass |
| Biweekly to monthly after the build; an edited draft | Browser, Fakes | Pass |
| A result deleted; an agent paused; a plan ended | Fakes | Pass |
| Existing company, with and without a plan | Browser, Fakes | Pass |
| `SETUP_WORKSPACE` off, then on | Browser | Pass: the earlier panel and card, and nothing made again |
| The older screens over these functions, both the baseline's and the site live on December 24 | Browser | Pass: one purchase, one build |
| An older company hides the review card on Home | Browser | Pass: one press, no setup started, a way back |
| Recruiter-only company | Fakes | Pass: its own setup is unchanged |
| 320, 390, 768, 1280, 1440 pixels; 200% zoom; keyboard only; reduced motion; a 102-letter name | Browser | Pass |
| A screen reader | | **Untested**: labels, focus and announcements are checked, not a real reader |
| Safari and Firefox | | **Untested**: Chromium only |

Failures met on the way, and fixed: the browser findings above; a staff diagnostic missing from the reviewed list in `convex/reconcile.test.ts` (now listed, and limited to staff who may view workspaces).

Expectations changed on purpose in older tests: outcomes that were "set up later" now have work; the plan covers the selection; "in progress" and "nothing is waiting on your decision" on Home became "open" and "no approvals are waiting for you".

## Measures and events

`setupStatus.report` (staff) gives each measure with what it is out of, and null rather than zero when there is nothing to divide by. A preview, payment, queued task or visit to Home never counts as a result. No production rate is claimed.

| Question | From |
| --- | --- |
| Started, chose, previewed | `setup.outcome_selected`, `setup.context_confirmed`, `setup.preview_opened` |
| Bought, stopped, confirmed | `setup.plan_selected`, `setup.checkout_abandoned`, `setup.access_verified` |
| Built, and what each agent made | `setup.build_started`; `activation.task_*` with new, reused and decisions told apart |
| First thing to open, opened, published | `setup.first_usable_output`, `setup.first_output_opened`, `setup.first_output_published` |
| A decision settled | `task.done` on that item |
| A connection started, failed, made | `setup.handoff_started`, `_failed`, `_completed` |
| Finished | `setup.completed` |

`setupStatus.diagnose` answers "why is this Owner stuck?" for one company with states, counts and times only. It changes nothing and names the existing tool for each step.

## Known gaps

1. **No sandbox run.** No local Convex backend was available here, so no deployed function, real webhook or real payment page was exercised. Autumn and Stripe behave here as the stand-ins do. The first real run should be Autumn's sandbox with Stripe test mode.
2. **Hosted checkout is off** (`BILLING_HOSTED_CHECKOUT`, [billing/16](../billing/16-hosted-checkout.md)). Setup follows it when it is on, but its real pages haven't been opened. Off, the card on file is charged after the Owner confirms the amount here.
3. **Changing the card mid-purchase** goes to Stripe's page and returns to Billing, not to setup. The purchase is still there when they go back.
4. **No AI reading of the Owner's words.** Rules only, before and after payment. See the decision below.
5. **After setup, an email recap** is unchanged. There is one recap inside the app.
6. **Results for an unused outcome** (set aside after it was built) keep what was made. Nothing is deleted.

## Settings, by name only

| Name | Needed for | State |
| --- | --- | --- |
| `SETUP_WORKSPACE` | New, optional. Unset or `all`: everyone. `off`: nobody. Company ids: only them | Not set anywhere |
| `AUTUMN_SECRET_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | Buying a plan from setup | Not read or checked |
| `AGENT_PLAN_REQUIRED`, `BILLING_RATE_CARD`, `EARLY_OFFER` | Existing billing rules; unchanged | Not read or checked |

## Show it in five minutes

With a made-up company in a development workspace:

1. Create "Harbor Home Cleaning". In the text box: *We're in Baltimore with six cleaners. I need more of my estimates to turn into biweekly customers.*
2. Sales and Retention are suggested with the words they came from, and Dispatch as optional. Press **Use these 5**, then add Dispatch.
3. Confirm Baltimore and Homes. Choose to finish pricing later.
4. In the review, open Retention: the message says every two weeks, and it says there is no visit history.
5. The plan step recommends Operate and says Launch leaves out Retention. Buy it with a test card.
6. Results open by themselves. Open the booking form, then come back.
7. Change every two weeks to every month and update. Retention's message follows. Edit that message, change the answer again, and it stays as you wrote it.
8. Open the workspace: Home has the same counts.

## Release

**Merging to main deploys to production** (`scripts/build.mjs`): the functions first, then the site. Steps 1 to 3 come before that.

The steps as they were recommended. **Steps 1 and 2 weren't done before this reached main.**

1. In Convex development, Autumn's sandbox and Stripe test mode, buy from setup with: a new card, a declined card, a card that asks for approval, and an upgrade from Launch.
2. Set `SETUP_WORKSPACE` in production to Selestial's own test company, or `off`.
3. Close #383 instead of merging it. Its commit is included here.
4. Merge. For a minute or two the old site runs over the new functions, which was tested (see Roll back). Every schema change is an optional field or a new index, so existing rows stay valid and nothing is backfilled.
5. Run `setupStatus:migrationPreview`. It only reads, and lists what each older company would be shown.
6. Watch `setupStatus.report`: "paid with nothing to open" should be 0.
7. Widen `SETUP_WORKSPACE` to `all`.

## Roll back

- **Screens:** set `SETUP_WORKSPACE=off`. The earlier results panel and Home card return at once, over the same records. This doesn't undo the new choosing, preview and plan steps.
- **Everything on screen:** roll back the web deployment only. Tested in the browser: the older screens, over the newer functions, chose, bought, built once and opened Home without a failure. They bring back problems 1 and 9 to 11.
- **Functions:** keep the schema. Convex refuses to drop a field that rows still use, so take back code, not `companySetups.attempt`, `deferred`, `activations.later` or `company.retention.followUpPlan`.
- Drafts made by setup are ordinary private records. They stay, and nothing needs repairing.

`activation:repairMissingWork` is separate, takes one company at a time, and only reports unless told otherwise. It wasn't run on any real company.

## Decisions for the Owner

1. **Who sees it first?** Everyone, unless `SETUP_WORKSPACE` is set in production.
2. **When to run the sandbox purchases?** They are the biggest thing left unproven.
3. **Should AI read the Owner's words after they have a plan?** The rules handle plain requests. A model would need a price on the rate card first, and its suggestions would go through the same check.
4. **Is Launch right to offer beside Operate** when it leaves something out? It is shown with what is lost. It could be hidden.
