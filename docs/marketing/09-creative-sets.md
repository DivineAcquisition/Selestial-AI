# Creative sets

An Owner or Manager says what work they want more of, looks over a suggested set of ads, sees the most it can cost, and approves it once.
Finished ads can go into a campaign draft. Later, the Marketing Agent reads what came of each ad and suggests one thing to try next.

In Creative Studio this is **Ad creative sets › Have them made**. Making a set by hand, without credits, is [the other way](./11-ad-creative-sets.md).

**State on December 28, 2026.** Built and tested on one machine, with every outside company stood in for. **No provider was contacted, nothing was
billed and nothing is deployed.** Every switch is off by default. The figures below are test rates and simulated costs, not results.

Related: [the premium provider](./10-higgsfield.md) · [the ad renderer](../../scripts/render-worker/README.md) ·
[what each ad would have to charge](../economics/10-creative-rates.md)

## The journey

| Step | What the person sees | What happens |
| --- | --- | --- |
| Brief | "What do you want more of?", then a few facts, already filled in | Services, cities, confirmed claims and approved photos are read. A missing fact is asked for, never made up. |
| Plan | "12 ads, planned for you.", each with a reason and a live preview | Worked out by rule. Free: no AI, no credits. |
| Quote | "Create 12 ads · Up to 362 credits", what's reused, what's new, what will be left | The server prices every ad. Good for 30 minutes, 14 for the premium look. |
| Produce | "Making your ads", each with its own state | Every ad's credits are held first. Nothing is sent until every hold is confirmed. |
| Review | The file, how it was made, Approve for ads, Change it | Only the piece that changed is made again. |
| Learn | Spend, leads and bookings for each ad, and one suggestion | By rule, from the ad's own code. Nothing is made until its price is approved. |

Approving a price makes ads. It never publishes, turns on a campaign, changes a budget or buys credits.

## Formats

| Format | Made from | Voice |
| --- | --- | --- |
| Picture ad | One picture and words | |
| Carousel | 2 to 5 cards | |
| Before and after | Two real photos of one job, order confirmed by a person | |
| Animated ad | Moving stills and words | |
| Narrated reel | A clip, a picture, words, captions | Synthetic, and labeled so |
| Presenter ad | The company's own video of someone who agreed to be in it. Without one, a narrated reel is offered. | Their own |
| Cinematic ad | Several clips with titles | |

Shapes: 1080×1080, 1080×1350, 1080×1920. Video is H.264 with AAC sound, up to 30 seconds (45 for a presenter).

**Not offered, and nothing says otherwise:** avatars, lip-sync and creator-style (UGC) generation. No API for them was verified.

## One quote

`creativeQuotes` holds every price a person can approve: a set, some of its ads, a new version, a suggestion, or one picture or clip on its own
(`creativeSets.quote`, `creative.quoteGeneration`). A quote is worked out from the records, never from what a browser sends. Approving it sends back its id and
fingerprint. The server works the price out again and refuses if the ads, the photo permissions, the pieces, the rate card or the total changed.
Pressing twice finds the first approval.

`creative.generate` still works without a quote for Chat, which has its own approval step.

**What is charged**

- A finished ad is charged once, at its format's rate, after its files are stored. An ad that doesn't finish is charged nothing.
- A picture two ads share is made once and priced in the first of them.
- Changing words, a button or a shape is a new layout. Changing one piece costs no more than that piece on its own.
- **On the rate card in force today**, laying out pictures the company already has is free and one new square picture costs its published rate.
  Reels, animated ads and carousels have no published rate, so they are shown and can't be approved.

## Who may do what

| | Owner | Manager | Office | Selestial staff admin |
| --- | --- | --- | --- | --- |
| Look | Yes | Yes | Yes | Through a support session |
| Plan, approve a price, approve for ads | Yes | Yes, up to the Owner's go-ahead amount | No | No |
| Provider, model, cost, margin | No | No | No | Staff › Creative economics |

## Photos and people

- A real job photo needs recorded permission. Taking it back stops every ad that holds it at once: rendering, review, posts, campaigns and launches.
  Files already published elsewhere are the company's to take down.
- A real photo, or anything holding one at any depth, is never sent to a generative provider. If its layers can't be read, it counts as real.
- Descriptions with an address, phone number, email or a person's name are refused, and so is pretend proof (reviews, ratings, before-and-afters).
- A before-and-after is never made from generated pictures.

## Results, and what they don't say

Each ad has a code (`cr-…`). Leads and bookings are matched when the link carries it (`utm_content`), spend when the ad's name does.
An ad nobody tagged is **not tracked**. That isn't zero. An ad is compared only after enough spend and days (`JUDGE` in `lib/marketing/funnel.ts`).
The Marketing Agent reads the same numbers in Chat (`marketing_results`) and can't start anything.

## Try it on your machine

Nothing here needs an account, a key or a network connection beyond `npm ci`. FFmpeg and the Inter font must be installed
([setup](../../scripts/render-worker/README.md)).

```sh
npm ci
JOURNEY_SHOTS=./creative-shots npx vitest run --config tests/journey/vitest.config.ts tests/journey/creative.journey.ts
```

It opens the product's own screens in a browser, over its own server functions, with the real ad renderer. OpenAI, Google, ElevenLabs and Autumn are
stand-ins. It writes screenshots, the finished ads and `reconciliation.json` to `./creative-shots`.

| The demonstration | |
| --- | --- |
| Planned | 4 pictures, 3 narrated reels, 2 animated ads, 2 before-and-afters, 1 carousel |
| Asked of providers | 8 pictures, 3 clips, 3 voices |
| Drawn by the renderer | 13 times: 12 ads and one retry |
| Files | 23, checked for size, length, sound and captions |
| Approved | 362 credits |
| One reel breaks after its clip was paid for | 11 ads stay, 272 credits charged, 90 returned |
| Making that one again | 2 credits. The clip, picture and voice are used again. No provider is asked for anything. |

| Desktop | Phone |
| --- | --- |
| ![The price](./creative-sets/06-price.png) | ![A lower-cost set on a phone](./creative-sets/phone-04-lower-cost.png) |
| ![Eleven of twelve](./creative-sets/08-eleven-ready.png) | ![Review on a phone](./creative-sets/phone-06-review.png) |

More in [`creative-sets/`](./creative-sets/).

## Follow one approval

From Staff › Creative economics, "Follow one approval" (`creativeEconomics.trace`). This one is a premium reel in the test suite, so every piece has a
cost. **Simulated: a stand-in provider, test rates, a fictional company.**

| Link | Record | Value |
| --- | --- | --- |
| Quote | `creativeQuotes`, rate card `fixture-2026-12s` | Up to 90 credits, one line: `narrated_ad` |
| Hold | `aiExecutions`, key `creative:<quote>:<ad>`, one Autumn lock | 90 held before anything was sent |
| Picture | `mediaJobs` → `mediaAssets`, SOUL V2, request `…0001` | $0.094 |
| Clip | `mediaJobs` → `mediaAssets`, Kling 4.5 Preview, 6 s at 1080p, request `…0002` | $1.182 |
| Voice | `mediaJobs` → `mediaAssets`, `eleven_v4`, 67 characters | $0.00536 |
| Render | `mediaJobs` → `mediaAssets`, Selestial's renderer, 9 s | $0.0045 |
| Receipt | `aiExecutions` settled "confirmed" | 90 charged, 0 returned |
| Cost to Selestial | Sum of the four | **$1.28586**, shown as $1.29 |

The twelve-ad demonstration's own trace is [`creative-sets/reconciliation.json`](./creative-sets/reconciliation.json). Its pictures and standard clips read
"unknown", because no one has verified what OpenAI and Google charge for them. An unknown cost is counted and never treated as free.

## Records added

All additive. Nothing is renamed or required on an existing row, so old rows stay valid and no migration runs.

| Where | What |
| --- | --- |
| New tables | `creativeSets`, `creativeItems`, `creativeQuotes`, `mediaWebhooks` |
| `mediaJobs` | State `waiting`; kinds `speech_generate` and `ad_render`; optional `set`, `cost`, `request`, `ceilingMicros`, `allowanceMonth`, `usageId`; indexes by quote, request and cost state |
| `mediaAssets` | Optional `ad`, `captions`, `appearance` and what a piece was made for |
| `aiExecutions` | Optional `quoteId` |
| `costGovernorMonths` | Optional revenue label, basis and time checked |
| Campaign tracking stage | Optional `content`, sent as `utm_content` |
| Rate cards | Eight new tasks. Every historical card says "no rate" for them, so what it sells is unchanged. |

A company's export includes its sets, ads, credits and charges, without Selestial's suppliers or costs. Deleting a company deletes them all.

**Older code on newer data:** code from before this change can't read a `waiting` job or the two new kinds. Turn the switches off and let open work finish before
going back to an older release.

## Operator guide

Set on the Convex deployment with `npx convex env set`, never in the browser, Vercel or a file in this repository.

| Switch | Off means |
| --- | --- |
| `CREATIVE_SETS=on`, or `only:<company id>,<company id>` | No new set, quote or approval. Sets already there can be read, and approved work finishes. |
| `RENDER_WORKER=on` with its address and token | Nothing new is rendered. Ads that need it say so before a price can be approved. |
| `HIGGSFIELD_IMAGE=on`, `HIGGSFIELD_VIDEO=on` | No premium look. Standard is unchanged. |
| `BILLING_RATE_CARD` | The card in force. `fixture-2026-12s` holds test rates for finished ads and is refused with a live key. |
| Staff › AI models: `speech`, `ad_render`, `image_premium`, `video_premium` | The capability isn't offered. The two premium ones also need a recorded evaluation. |

`MEDIA_IMAGES_PER_MONTH` and `MEDIA_VIDEOS_PER_MONTH` still cap each company, whatever its credits. `COST_GOVERNOR` is unchanged and stays on observe unless you set it.

| If | Then |
| --- | --- |
| An ad says "Didn't finish" | It cost the customer nothing. Change or retry it: pieces already made are used again. |
| **Open charges** lists one over a day old | Look its request id up in the provider's console, then "Settle it" with the amount and where you read it. |
| A provider's answer was lost | Nothing is sent again. Standard: the cost stays open. Premium: the same request is asked about under its saved key. |
| The renderer restarts | Renders are handed over again, up to three times. |
| Holds stall | After 15 minutes everything is given back and nothing was sent. |

## Rollout

Each line is a decision someone makes. Nothing moves to the next by itself.

**Before any of it is switched on**

- [ ] The Privacy Notice and the provider list say that ElevenLabs reads scripts aloud. Today they say only that it writes out recordings.
- [ ] The premium provider's own list is done ([10-higgsfield.md](./10-higgsfield.md)).
- [ ] The renderer runs somewhere with no route out, and its license questions are answered.
- [ ] What OpenAI charges for a picture, Google for a clip and the renderer for a second is known and recorded.

**1. Simulation**

- [ ] The demonstration passes on the release being shipped.
- [ ] On a sandbox backend, `CREATIVE_SETS`, `RENDER_WORKER` and `fixture-2026-12s` are on, with a sandbox Autumn key.

**2. Internal pilot, with a ceiling**

- [ ] `CREATIVE_SETS=only:<company id>` for one internal company. A written dollar ceiling, and each prepaid provider account funded with no more than that.
      `MEDIA_VIDEOS_PER_MONTH` and `MEDIA_IMAGES_PER_MONTH` set low if the backend has no other company on it.
- [ ] Turn on one switch at a time: renderer, narration, sets, premium pictures, premium clips.
- [ ] Make each format. Compare every charge in the providers' consoles with **Creative economics**. Every open charge is settled.
- [ ] At least 20 finished ads of a format before its measured cost is used for a rate.

**3. A limited group**

- [ ] The owner approves rates: a new card in `rateCards.ts`, its cost ceilings in `creativeCeilings.ts`, and notice to customers.
- [ ] Margin and finish rate are reviewed for each format, on the source of credits that earns least.
- [ ] `CREATIVE_SETS=only:<id>,<id>` names them. `on` opens it to everyone with Creative Studio.

### Going back

1. Remove `CREATIVE_SETS`. No new approvals. Open sets keep going.
2. If a provider is the problem, remove its switch too. What was already sent is still followed, stored and settled. **Leave its keys in place** until
   Open charges is empty, or those answers can never be collected.
3. If the renderer is the problem, remove `RENDER_WORKER`. Ads waiting on it end, their credits go back and their pieces are kept for a retry.
4. Leave the two scheduled sweeps running. They release holds and settle what is open.
5. Wait until Creative economics shows no credits held and no open charges. Then an older release can go out.

Nothing is deleted in any of these steps: quotes, holds, charges, costs and files all stay.
