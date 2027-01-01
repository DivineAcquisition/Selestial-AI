# Marketing's pages

Each page answers one question first; everything else is a press away (`docs/design-system/09-one-answer.md`). Every campaign is shown as the
ad a customer will see (`src/components/app/marketing/look.tsx`).

| Page | Address | It answers | One press away |
| --- | --- | --- | --- |
| Home | `/app/agents/marketing` | Which of the next 7 days have room, and the ad that could fill them | Ads waiting on you, money to jobs, campaigns, posts, ideas with their evidence, what Marketing did |
| Launch ads | `/launch`, `/launch/<id>` | What work do you want more of? Then the ads, then the two decisions, then where they stand ([`07-launch.md`](./07-launch.md)) | Every change in words, the words and searches, earlier versions |
| Campaigns | `/campaigns` | What needs your yes, or what is running | Offers, results, archived |
| New campaign | `/campaigns?view=new` | What do you want more of? | |
| One campaign | `/campaigns/<id>` | Depends on where it is, see below | Its other pages, always at the foot |
| Creative Studio | `/content-creative` | Which pictures an ad may use | Each picture's permission and controls, every size at once, AI, posts |
| Posts | `/content-creative?view=plan` | What goes out in the next 7 days | The month, every post, where they go |
| Results | `/results` | Which ad brings the most jobs | Each ad's two columns, sources, ad accounts |
| Ad accounts | `/results?view=connections` | The one thing to do next to set Meta up | Six capabilities, each on its own; Google; files |
| Lead forms | `/results?view=forms` | What each form is for | A test, what arrived, what is stuck, earlier leads |
| Meta campaigns | `/results?view=campaigns-meta` | Which campaigns are followed | One campaign from cost to collected money, and its people |
| Tell Meta what worked | `/results?view=feedback` | Whether anything is sent | What, the exact agreement, each event |

## One campaign

It opens on the page its state calls for. `?stage=` opens any of them, and every address from before still works.

| State | Opens on | `?stage=` |
| --- | --- | --- |
| Draft | The ad as a sentence; pressing a part opens its step | `start` |
| Waiting for approval | "Happy with this ad?" | `review` |
| Approved | Copying each part into the ad platform, in order | `launch` |
| Launched, ended | What Marketing recommends, and seen, clicked, asked, booked | `results` |

The seven stages are four steps: What (`goal`, `audience`), Offer (`offer`), Where (`channel`, `tracking`), The ad (`creative`). Where comes before
The ad because what an ad needs depends on where it runs. `limit` is the Owner's spending limit, `versions` every version.

## Rules these pages keep

- **An ad with no picture shows a drawing and says "No picture yet".** The sample on an empty home says it is an example. Drawings
  (`public/art/rooms`) are never shown as the company's work. AI pictures say so wherever they appear.
- **Reported and matched stay apart.** Every bar, card and column says which it is. Spend that nobody reported is "Not known", never $0. Home shows
  spend and earnings side by side and never one taken from the other, and only to Owners and Managers.
- **A launched ad's picture is in full color only when the ad platform says the ad is on.** "Launched by you" is a person's record.
- **A best ad is named only when it is clearly ahead** by jobs booked in the company's records.
- **Approving says it launches and spends nothing.** Allowing spending is a separate page: the Owner reads the exact terms and holds the button.
  The server refuses terms that changed since. Stop advertising is on Home whenever anything can spend.
- **Yes to several posts covers only posts drawn in full on the page**, and none with something to fix.

## Backend

Reads only: `marketing.overview` (`ahead`, `campaigns[].ad`), `marketing.campaigns` (`ad`), `marketing.campaign` (`ad`, `approvedAd`),
`marketingResults.results` (`ad`), `marketingResults.totals` (new), `marketingContent.plan` (`picture`). The ad's face is
`convex/lib/marketing/face.ts`: the first picture that is this company's, not archived and past its file check. The spending limit now offers
the emergency stop the server already had (`stopAtCostPerLeadCents`, `stopAfterSpendCents`).

## Checks

- `node tests/visual/marketing-agent.mjs [dir]`: presses through these pages in a real browser.
- `node tests/visual/meta-ads.mjs [dir]`: the same for setting up Meta (`04-meta-ads.md`).
- `node tests/visual/app.mjs <dir> marketing-`: draws each page in both themes, at phone and desktop sizes.
- `src/components/app/marketing/marketing.test.tsx`, `convex/marketing*.test.ts`.
