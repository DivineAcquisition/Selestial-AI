# Prospector: watches

Four things Prospector looks for on its own, with Grok's web and X search. The owner asked for all four on December 27,
2026 (decision 18). Phone agents are planned, and are not part of this.

| Watch | What it looks for | What a person can do with it |
| --- | --- | --- |
| Just opened | Businesses that opened, or announced an opening date, in the last 45 days | Add to Accounts, read the source, dismiss |
| Out for bid | Public cleaning contracts still taking bids, within about 60 miles | Open the bid, dismiss |
| Growing | Local businesses that announced a new location, a bigger office or a lease in the last 60 days | Add to Accounts, read the source, dismiss |
| Asking on X | Posts from the last 8 days asking for a cleaner | Open the post, dismiss |

They live in **Accounts › Spotted** (`spotted.tsx`, `/app/agents/prospector/accounts?view=spotted`), a view of the one list of
businesses, not a page of their own.

## Rules (`convex/lib/prospector/watches.ts`)

- **Off until the Owner turns one on.** The switch says what each look costs before it is pressed. A manager can turn one off.
- **Every seven days**, and once when it is turned on. Turning one off and on again inside its week doesn't look again.
- **One look is one research brief** at the price card's rate, whether or not it finds anything. It is a Prospector receipt, so
  Prospector's monthly limit covers it. A look that fails, or is refused by a limit, costs nothing and is tried again the next day.
- **Off with Prospector.** Nothing looks while Prospector is paused, unconfirmed, outside the plan, or has "Research" set to Off in
  Agent Controls.
- **Only what the search itself returned.** A finding whose page isn't one of the request's own citations isn't kept. A bid past
  its closing date isn't kept, and leaves the list when it closes.
- **Once each.** A business is recognized by its name, a bid or a post by its link. One that was added or dismissed doesn't return.
- **A person decides.** Adding a business puts it in Accounts as one a person added: the same fit checks, verification and
  approvals follow. What was spotted is kept on it with its source, and is never quoted in an email. Nothing is sent, bid on or
  replied to from a watch.
- **People on X.** The post is kept by its link (without the author's handle) and what was asked for, in Spotted and in the search record behind it.
  The person's name and handle are not kept. The link still leads to the post.

Sent to Grok: the question, the company's town, the kinds of business in the strategy. Never a customer, a contact or the company's
name.

**Since December 31, 2026 the three web watches use Claude's web search, and watching X is off.** Grok made more searches than it was
allowed, so what one look costs can't be limited (`docs/economics/11-ai-ceiling.md`). The questions, the rules for what is kept and the credits
are the same. An X watch that is on stays on, says why it isn't looking, and charges nothing.

## What real requests showed (December 27, 2026, Austin, TX, with Grok)

| Watch | Took | Cost Selestial | Found |
| --- | --- | --- | --- |
| Just opened | 53 s | $0.17 | 7, all cited |
| Growing | 160 s | $0.23 | 7, all cited |
| Out for bid | 19 s | $0.11 | None open. It found this year's closed ones and left them out. |
| Asking on X | 19 s | $0.12 | None. Local posts asking for a cleaner are few. |

These changed the shared research code (`lib/research/grok.ts`): the 60-second limit would have cut off real answers, so it is five
minutes; two turns was too few, so it is five; reasoning effort is low; and an X search counts as a search.

## Rollout

New tables start empty and new fields are optional: no migration. Nothing looks, and nothing is charged, until an Owner turns a watch
on. `GROK_RESEARCH=off` stops every look at once.

## Checks

- `convex/prospectorWatches.test.ts`: the rules above, with a stand-in for Grok.
- `src/components/app/prospector/prospector.test.tsx`: what each role sees.
- `tests/visual/app.mjs <dir> prospector-spotted`: the pictures.
