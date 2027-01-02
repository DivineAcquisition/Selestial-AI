# Short video: what to make, who it's for and which shape

Written December 22, 2026. Covers TikTok, Instagram, and Facebook and Instagram ads.

## The position

**The office work gets handled while you're living your life, and the decisions stay yours.**

Films stay in the brand's look: light canvas, ink and violet headlines, white cards, the agents' portraits, one violet panel and the
product's real screens. A film needs a
place, a story and a camera that travels: the owner found a headline over a card in a box, scene after scene, too generic. Show the
owner a short moving sample before rendering a new idea; still frames hide that.

Each film sells one outcome, never the product. They follow one shape, so the set reads as a series:

1. The problem, in the first 3 seconds.
2. An instruction to the owner: "Keep driving." "Watch the game."
3. One agent doing one job, start to finish.
4. The decision that stays with the owner.
5. The payoff in the owner's real life.
6. "What would you hand off first?"

## The slate

| Outcome | Film | Opens with | Audience | State |
| --- | --- | --- | --- | --- |
| The whole platform, as a service | **Your office, as a service** (`videos/as-a-service`) | "You don't need another app." | None | **Rejected by the owner, December 23, 2026: off brand. Don't run it** |
| The whole platform, as a service | **Hand it over** (`videos/hand-it-over`) | "Don't manage it. Hand it over." | Cold | Made, 9:16 and 4:5 |
| One text becomes a regular client: what Selestial does, step by step | **One text** (`videos/one-text`) | "A new customer just texted you." | Cold and warm | Made, 60 seconds, 9:16 and 4:5 |
| The office runs without you in it | **The office** (`videos/the-office`) | "You clean all day. Then the office starts." | Cold, and the page itself | Made, 60 seconds, 9:16 and 4:5 |
| Hiring without the chasing | **Watch the game** (`videos/watch-the-game`) | "You need another cleaner." | Cold | Made, 9:16 and 4:5 |
| Quotes answered while you're out | **Keep driving** (pull request 384) | "A new customer wants a price." | Cold | Made, 9:16. Needs an ad cut, see below |
| Call-outs covered | **Don't touch your phone** (pull request 384) | "Your cleaner just called out." | Cold | Made, 9:16. Needs an ad cut, see below |
| The whole office handed over | **Hand it off** (pull request 384) | "Your phone runs you." | Cold, then warm | Made, 9:16. Needs a 4:5 |
| Control: the main objection | *Ask me first* | "AI texting my customers? Not without asking." | Warm | **Make next** |
| Past customers come back | *Take the day off* | "Sam stopped booking." | Cold | Make after that. The return offer waits for the owner, so the film must show the owner approving it |
| Client changes handled | *Stay in bed* | "Can we move Friday?" | Cold | Later |
| The whole office, as one number | **Only two need you** (`videos/feed-ads/only-two`) | "14 things need you today." | Cold | Made January 2, 2027, 9:16 and 4:5 |
| Every objection, answered with the free trial | **You looked** (`videos/feed-ads/you-looked`) | "You looked at Selestial. You didn't start." | Visited, didn't start | Made January 2, 2027, 9:16 and 4:5. Ends on the free trial |
| Proof | **Will Cole** (pull request 384) | The approved result, with its disclosure | Watched, didn't book | Made, 9:16. Needs a 4:5 |
| What the call is | **What happens on the call** (pull request 384) | "Thinking about booking a call?" | Saw the calendar | Made, 9:16. Needs a 4:5 |

"Ask me first" comes next because every film above raises that question and none answers it in full. Its story is the product's own
control: Off, Ask me first, Act and notify me, Act automatically.

## Shapes

| Shape | Pixels | Use it for | Keep words inside |
| --- | --- | --- | --- |
| 9:16 | 1080 × 1920 | TikTok, Reels and Stories, organic and paid | y 268 to 1248, 60 px from each side |
| 4:5 | 1080 × 1350 | Facebook and Instagram feed ads | 60 px from every edge |

- Set both files on **one** ad (Ads Manager, asset customization by placement) so results aren't split between two ads.
- The 9:16 limits are the top 14%, bottom 35% and sides 6% that ad guides give for Meta. Meta's own page couldn't be read when this
  was written, so check the preview in Ads Manager. TikTok's in-feed ads cover more on the lower right (about 180 px) and publish
  their own overlay templates.
- **Keep driving** and **Don't touch your phone** were laid out for organic posts. Their captions, and the $185 price in Keep driving,
  sit in the bottom 35%, where Meta's ad text and button go. Post them as they are; don't pay for them until they have an ad cut.
- `node stills.mjs --safe` in a film's folder shades the covered areas.

## Running them

- Start with the three single-outcome films against the same cold audience, one ad each. The winner says which problem owners will pay
  to hand off, and that should lead the page as well.
- Judge by booked calls (`Schedule`, `docs/marketing/meta-conversions.md`), not by views. Early on, use the share who watch past
  3 seconds to judge the opening line only.
- Every film ends on "Book a call", so send ads to `access.selestial.io`. The hiring page, `access.selestial.io/recruiter`, starts
  people online with no call: sending Watch the game there needs a different last scene.
- Tag each ad so bookings can be traced to a film: `utm_content=watch-the-game`.
