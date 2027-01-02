# Ad creative sets

Marketing › Creative Studio › **Ad creative sets** (`?view=sets`), and **Choose creative set** in Launch ads. A creative set is a saved, ordered collection of
ads with one brief. It is not a Meta ad set: it makes no budget, no audience and no campaign, and nothing in it can turn an ad on.

There are two ways to make a set, side by side under the same door:

| | Make them yourself (this page) | [Have them made](./09-creative-sets.md) |
|---|---|---|
| Shown | Always, to companies with Creative Studio | Only where `CREATIVE_SETS` is on |
| The owner | Picks styles, adds photos and clips, edits each ad | Gives a goal and approves one price |
| Files are made | In their browser, no credits | By the ad renderer and AI providers, for credits |
| Records | `marketingCreativeSets` and its tables | `creativeSets`, `creativeItems`, `creativeQuotes` |

They share the photo library, one permission check (`convex/lib/creative/rights.ts`) and ad approval. A set belongs to one way and can't be moved to the other.

## For the owner

1. **Choose.** Pick Static, UGC-style video or Animation, press **See all styles**, or start from a recommended mix. Picking is free and saved as you go. The
   line under your set says what you really have: "4 ads · 8 files · 1 video needs footage". Another size is the same ad, reshaped.
2. **Preview concepts.** Each ad has its own opening, words and button, from your published service, prices and confirmed claims. Edit one and the others stay as
   they are. Put in photos and clips, and say who agreed.
3. **Make selected ads.** The files are made in your browser. Keep the tab open. No credits.
4. **Approve** the ones you want. Changing words, files, the offer or where people go takes the approval back.
5. **Use them.** Take the set to a launch and pick the one picture to run there, or download everything. Downloading isn't publishing.

## What each style can do

| Style | Previewed | Made here | Downloaded | Launched from Selestial | Needs |
|---|---|---|---|---|---|
| Static | Yes | PNG | Yes | Square size only | Nothing (type and shapes), or a photo |
| UGC-style video | Yes, with its footage | MP4 | Yes, with captions | No | A clip of someone speaking, or an AI clip brought in |
| Animation | Yes | MP4 | Yes, with captions | No | Nothing |
| Before & after, split | Yes | PNG | Yes | Square size only | Two permitted originals, confirmed as one room |
| Before & after, cards | Yes, swiped | PNG for each card | Yes, in order | No | The same |
| Before & after, reveal | Yes | MP4 | Yes | No | The same |
| Cleaning in action | Yes, with its footage | MP4 | Yes | No | A real clip |
| Review spotlight, picture | Yes | PNG | Yes | Square size only | A saved review with permission |
| Review spotlight, moving | Yes | MP4 | Yes | No | The same |
| Service carousel | Yes, swiped | PNG for each card | Yes, in order | No | Nothing |
| Meet the team | Yes | PNG or MP4 | Yes | Photo, square size only | An agreed photo or clip |
| A finished file you upload | Yes | Used as it is | Yes | A picture nearest to square only | Your permission or rights |

**Why square only.** Selestial's Meta path makes one creative with one picture and one ad, and gives Meta the picture's address with no crop. Meta's reference says: "If the
image is taller than the aspect ratio 1:1, automatically crop it to 1:1" ([Ad Creative Link Data](https://developers.facebook.com/docs/marketing-api/reference/ad-creative-link-data/),
read December 28, 2026). These pictures have words on them, so a taller one is offered for download, not launched and cropped.

## How it is built

| Part | Where |
|---|---|
| Styles, sizes, mixes, counting, the presenter brief, what may be launched (pure) | `convex/lib/marketing/creative/catalog.ts` |
| What an ad says and shows, the first draft from records, the word rules (pure) | `convex/lib/marketing/creative/content.ts` |
| One ad's standing now, availability, briefs, the check on a launch's pick | `convex/lib/marketing/creative/sets.ts` |
| Every function | `convex/marketingCreativeSets.ts` |
| Marketing's writer for sets | `startCreativeWords` in `lib/marketing/runs.ts`, `runCreative` in `convex/marketingWork.ts` |
| A file's whole source chain | `convex/lib/ai/lineage.ts` |
| Drawing, and making files | `src/lib/app/creative/draw.ts`, `make.ts` |
| Screens | `src/components/app/creative/ad-sets/`, `src/components/app/marketing/launch-ads/creative-picker.tsx` |
| Each kind of ad's picture: Selestial's own art, no sample company or ad | `src/components/app/creative/ad-sets/style-art.tsx` |

**Records.** `marketingCreativeSets`, `…Items`, `…Revisions` (never changed after they are written), `…Renders` (one row for each version and size, for good), `…Presets`,
`…Uses`, and `marketingQuotes`. Files are ordinary `mediaAssets`, with `creative` naming the exact revision, size and card. New optional fields: `mediaAssets.imported`,
`mediaAssets.creative`, `mediaJobs.requestKey`, `marketingRuns.creative`, `marketingLaunches.brief.creative`. All additions are optional or new tables: no migration.

**Making files.** The browser asks for an output (`startRender`), draws it, uploads it and answers with a one-time token (`finishRender`). A double press finds the same row. An
answer from an attempt that was stopped or replaced is deleted. The server checks rights and words before and after, and the size and type of what arrives. Video is H.264 MP4 at 30 frames
a second through WebCodecs and [Mediabunny](https://mediabunny.dev) (MPL-2.0, used unmodified), opened again before it is kept. It has to run in the person's browser because Convex can't encode video.

**Truth.** The first draft uses published records only. `wordProblems` stops claims nobody confirmed, prices that aren't published, offers that aren't in the brief or have ended, urgency, deposit
promises, invented quotes, and an AI presenter speaking as a customer. What is found is shown on the ad with the way to fix it, and it blocks making and approving.

**Rights.** `rightsOf` (`convex/lib/creative/rights.ts`) follows a file to its sources each time it is used, and `lineageOf` adds the words and the stricter check for something made now. Missing, looping, another company's or unpermitted sources refuse it, and a chain that can't be followed counts as real work, so it never
reaches a generator. This also closed two gaps outside sets: a composition used to keep its permission after a photo under it lost one, and one with a missing source could be sent to a generator.

**In a launch.** The link is part of the launch's brief, so edits, a refresh and Undo keep it. Picking an ad puts its picture and its words in together. `pickProblem` is asked when it is picked, in readiness, at each queued step and again before
every object Meta is asked for. Nothing is picked by itself. One campaign runs one ad, so `marketingCreativeUses` credits its figures to that version alone.

## AI presenters

Everything works without another provider. **Copy Higgsfield brief** gives the presenter's description and approved lines only. The clip comes back through **Bring in an AI clip** with its tool and rights, is stored as AI-made, and is labelled
"AI presenter" on screen for as long as it shows. It can't be used as a cleaning clip.

Selestial doesn't buy presenter video. Read December 28, 2026:

- The [API](https://docs.higgsfield.ai/) is documented, with [signed webhooks](https://docs.higgsfield.ai/docs/how-to/webhooks.md) and [idempotency keys](https://docs.higgsfield.ai/docs/concepts/idempotency.md).
- None of the [video models'](https://docs.higgsfield.ai/docs/models/video-generation.md) descriptions that were read covers a speaking presenter. No UGC Factory endpoint is documented.
- A price comes only from a [per-request estimate](https://docs.higgsfield.ai/docs/concepts/billing-and-retention.md). Whether a web subscription covers API use isn't said.
- Whether Selestial may resell it inside its own product isn't clear from the [terms](https://higgsfield.ai/terms). Ask Higgsfield in writing.

When those are settled, an adapter belongs behind `mediaJobs`, which already has holds, one-press keys and polling. `planSegments` splits a longer script into lengths the current helper takes.

## Known gaps

- Direct launch is one square picture. Video, carousels and several ads in one campaign need a Meta upload path, a creative and ad record for each version, and their own pause, readback and results. None of that is built, and nothing says it is.
- The Meta path hasn't been tried against a live ad account.
- Making a video takes the browser a while and needs the tab open. A browser without H.264 makes a WebM and says so; one that can't write AAC makes a silent MP4 and says so.
- Finished files are checked for type and declared size, not watched. The person approving is the check on what a file shows.
- The clear area for Reels (14%, 35% and 6%) is from general knowledge. Meta's own page with it couldn't be read.
- Ads downloaded and run by hand have no results here.

## Proof

`convex/marketingCreativeSets.test.ts` (rules, rights, one-time outputs, isolation, the launch, with stand-ins for Meta and billing) and:

```bash
JOURNEY_SHOTS=./creative-shots npx vitest run --config tests/journey/vitest.config.ts tests/journey/creative-sets.journey.ts
```

which draws, encodes, plays, uploads and downloads real files in Chromium. The clips and photos in `tests/fixtures/media` are test patterns.
