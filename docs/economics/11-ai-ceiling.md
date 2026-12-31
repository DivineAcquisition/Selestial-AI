# 11 · The monthly AI limit

**No company can be authorized for more than $50.00 of AI provider cost in a calendar month (UTC). In practice the limit is
$45.00, and $10.00 on Recruiter.** Nothing a company buys, changes or restarts raises it, and no staff page can. Built December 30, 2026.
The Owner approved it for production, with calendar months, on December 31, 2026.

Code: `convex/lib/aiBudget/` (tariffs, bounds, policy, ledger, settle, paid, backfill), `convex/aiBudget.ts` (functions, crons, staff).

## How a paid call is allowed

1. **The most it can cost is worked out first.** `bounds.ts` reads the exact request: every field it knows, or it refuses.
   Input is counted as no more tokens than it has bytes, a picture as the most a picture can be, a PDF by the provider's own
   free count (plus 10% and 1,000) or the whole context. Output is the whole `max_tokens`. Models the provider may fall back
   to are added. A number that isn't known is never zero: the call is refused.
2. **One transaction sets that amount aside.** `ledger.reserve` checks who pays, the emergency stops, the month and the limit,
   and lets the call go only if `settled + open + unresolved + adjustments + this call ≤ limit`. Convex runs such
   transactions one after another for a company, so two calls can't both take the last cent. Every amount is a whole number of
   millionths of a dollar, rounded up.
3. **The call is sent once.** Each HTTP attempt has its own permission: an SDK retry, the OpenRouter stand-in and a second
   model each ask again. Pictures, clips and research can never be sent twice for one piece of work.
4. **What it cost is written down once.** If the provider says, that is counted and the rest comes back. If nobody knows (a
   lost answer, a 500, a stream that broke), everything it could still cost stays set aside until staff enter the real figure.
   Only an answer that proves nothing was billed (a refusal such as 400, 401, 404 or 429, or an overload: 503, 529) gives the room back.

If the ledger can't be asked, the answer is no.

## What counts against one company's month

Every agent, chat, member, workspace, channel, retry, background job and paid credit. Someone's second and third workspaces
share the first one's room (`companies.budgetRootId`). Trials, upgrades, cancellations, restarts and renewals don't open a new
month. Company deletion keeps the record. A call that could run past midnight on the last day is counted in both months.

The month in which the limit is switched on isn't empty: what each company had already spent in it is added first, from
the older records. If one of those calls has no known cost, that company's AI waits until staff say what to count.

### UTC month or billing cycle

The Owner chose UTC calendar months on December 31, 2026: one boundary for everyone, and it matches providers' invoices. The difference is
real. A company that renews on the 15th could spend $45 from the 15th to the 31st and $45 from the 1st to the 14th: $90 inside
one billing cycle, never more than $45 in a calendar month. `rolling: true` on a limit adds a second gate, no more than
the limit in any 30 days. It is built, tested and off.

## Work Selestial pays for itself

These don't belong to a customer. Each has its own monthly limit, in code: Growth replies $25, prospect briefs $10, demo
research $10, provider checks $1, evaluations and pilots $10. Together $56 a month at most.

## Every path that can cost money

| Work | Provider and model | Counted in | State |
| --- | --- | --- | --- |
| Company Chat, thinking and drafting | Claude Sonnet, Opus, Haiku 5.5 direct or through OpenRouter | tokens | Bounded |
| Company Chat on other makers' models | GPT-6.1 Sol, Gemini 3.8 Flash, Grok 4.7, DeepSeek V4.1, Kimi K3.1 through OpenRouter | tokens | Bounded, words only. A message with a picture or a PDF is answered by Claude Sonnet and says so |
| Agent runs (all eight agents), agents asking agents, daily looks | the runtime's Claude or OpenRouter model | tokens | Bounded, each turn on its own |
| Sales, Dispatch, Care, Recruiter, Commercial, Quality, Retention, Marketing, Workflows, Inbox, Setup, Services drafts, Finance receipts | Claude | tokens, pictures, PDFs | Bounded |
| Company Knowledge: documents, drafts, test answers | Claude | tokens, PDFs | Bounded |
| Knowledge, Chat and agent memory search | OpenAI embeddings | tokens | Bounded |
| Recordings: knowledge, walkthrough dictation | ElevenLabs Scribe | seconds, measured from the file by the server | Bounded |
| Narration in ads | ElevenLabs | characters | Bounded |
| Premium pictures and clips | Higgsfield | the provider's own quote | Bounded. Off in production already |
| Support assistant, support email | Claude | tokens | Bounded, charged to the company |
| Growth, prospect briefs, demo research, provider checks, evaluations | Claude, OpenAI, OpenRouter | tokens | Bounded, Selestial's own limits |
| Pictures: make, edit, quick | OpenAI | output tokens at the highest quality there is; source pictures | Bounded: $0.21 set aside for a square one, $0.05 real |
| Clips and animations | Google Gemini video, 720p | the seconds asked for, and every word it could write | Bounded: $1.01 set aside for 6 seconds, about $0.42 expected. Counted when the clip is finished |
| Watching a video | Google Gemini | the model's whole context and twice its longest answer | Bounded: $2.56 set aside, cents expected |
| Services price research, demo research | Claude with web search | ten rounds of the whole context, and each search | Bounded: about $25 set aside for a few minutes on Sonnet, $6 on Haiku |
| Public research and weekly watches | Claude with web search, in Grok's place | the same | Bounded |
| **Watching posts on X** | Grok | every post it reads, with no limit it keeps to | **Off** |

An **Off** path is refused before anything is sent, uses no credits, and tells the person it isn't available. It comes back with
one reviewed change to `tariffs.ts`: a price read from the provider's own page, and a limit the provider itself enforces.

**Why Grok's search is off.** On December 31, 2026 it was asked for at most four turns, one search at a time. It made seven searches.
So nothing it accepts limits what one request costs. Its questions go to Claude's web search instead, which stops at the number of
searches it is given. Claude's search reads the web, not X. Grok 4.7 in Company Chat isn't affected.

**A search needs room.** Setting aside its worst case takes $26 of the month on the usual model, so with less than $36 left a company's
searches run on the smaller model, and with less than about $7 they don't start. If a search's answer is lost, what was set aside stays so
until staff enter the real cost (Platform economics).

### What stops a new path from going around it

- The ledger's permission is the only way to mark a request. The backend's own `fetch` refuses any request that bills at a known
  AI host without it (`lib/presenter/identity.ts`), whoever wrote the code.
- `convex/aiBudgetBypass.test.ts` fails when a provider's address or SDK appears outside its adapter, when a function calls a
  provider without a payer, and when an adapter can be used without asking. It runs in CI with the other tests.
- Every day the older usage record is compared with the ledger. If something was paid for outside it, the difference is
  counted against the company and staff are told.

## What happens near the limit

| Used | What changes |
| --- | --- |
| Any | Work nobody asked for (daily looks, provider checks) keeps to its own share: 20% of the limit on the 1st, rising to 85% on the last day |
| 85% | Staff are told, with the day it runs out. The Owner sees "Most of this month's AI work is used" on Plan & usage. Credit packs aren't sold, by hand or automatically |
| 95% | Staff are told it is urgent |
| 100% | New AI work doesn't start. No credits are held for it. Agents' automatic work goes back to the workflows that follow rules, which answer, book, offer and remind without a model. What a person typed is kept |

The Owner reads: "This company has used its AI work for the month, so this wasn't started and no credits were used. It opens
again on January 1. More credits don't change this limit. Everything that doesn't use AI keeps working."

Nothing is saved up and sent later. Work that didn't start is looked at afresh when room opens, so an old reminder or offer is
never sent late. No page tells a company what its AI costs Selestial.

## Staff: Platform economics

Staff › Platform economics (admins) shows each company's month, what is open, when it runs out, its dearest and repeated work,
and calls whose cost isn't known. From there an admin can stop AI everywhere or for one company, start it again, lower a limit
and enter a real cost. Each asks for a reason and is kept. Notices also open one incident in Operations (`ai_ceiling`), once for
each company, month and condition, and close by themselves when the condition is gone.

If a provider ever bills more than was allowed, the whole cost is counted, that model stops for every company, and staff are
told. Only a person starts it again.

## What is and isn't guaranteed

**Shown** on a real Convex backend on one machine, with made-up companies and a stand-in provider that keeps its own bill, and in
unit tests with failures injected at every step: no company's allowed exposure passed its limit, no permission was used twice,
and the ledger never held less than the stand-in provider billed. Figures are in [14-evidence.md](14-evidence.md).

**Not shown, and can't be from here:**

- That real providers bill what their pages say. A provider that bills for tokens it didn't report, bills a call it answered with
  429, or changes a price without notice can still cost more than was authorized. The daily comparison, the invoice check and
  the 120-day limit on every price are how that is found, afterwards.
- Every price was read from the provider's own page on December 30 and 31, 2026. What was also seen on a real request: a picture and a
  picture edit (OpenAI billed exactly what the page says). Clips, video reading and Claude's search weren't, for the reasons in
  [14-evidence.md](14-evidence.md).
- Google doubled Gemini 3.8 Flash on January 1, 2027. The later price is used from the start.
- OpenRouter's 5.5% fee has an $0.80 minimum, so it is only 5.5% when credit is bought $15 or more at a time.
- Anything that uses a provider key outside this backend. **Set a hard monthly limit in each provider's own console** as the
  last wall: Anthropic, OpenRouter, OpenAI, ElevenLabs, xAI, Google and Higgsfield. Keep each key only in Convex.
- Who a business is. The same person's workspaces share one limit. Someone who signs up with another login, or comes back after
  their company was deleted, counts as a new company until staff link the two.
- A call already running when the limit is lowered finishes and is counted.

## Reading a month

`settled` is what providers said. `open` is calls running now. `unresolved` is calls whose cost nobody knows, at the most they
could have cost. Enter a provider's invoice in Platform economics: a difference over $1 plus 2% opens an incident and
changes nothing by itself.
