# One Chat for the whole team (December 27, 2026)

Every conversation with Selestial AI and with each agent happens at `/app/chat`. Before this there were three places: the
Chat page, a side panel, and agent chat with its own panel and page. An agent's own page also held conversations.

The two engines did not change and were not merged. `convex/chat.ts` runs conversations with Selestial AI, `convex/agentChat.ts`
runs conversations with an agent. They differ in who may use them, what they may do, their files and their retention. Chat
reads them side by side and sends to whichever one a conversation belongs to.

## Addresses

Built in one place, `convex/lib/chat/links.ts` (`chatLink`), used by the server for links in results and by every screen.

| Address | What it is |
|---|---|
| `/app/chat` | A new conversation. `to` names the recipient, `about` the records, `from` the page to go back to. |
| `/app/chat/<id>` | One conversation with Selestial AI. Unchanged. |
| `/app/chat/agent/<id>` | One private conversation with an agent |
| `/app/chat/updates/<agent>` | What an agent posted on its own, for the people who may use it |
| `/app/chat?view=history&with=<agent>` | The list, open on a phone, narrowed to one recipient |

| Earlier address | Goes to |
|---|---|
| `/app/chats` | the list |
| `/app/agents/chat?agent=` | a new conversation addressed to that agent |
| `/app/agents/chat?thread=` | that conversation, or that agent's updates |
| `/app/agents/chat?draft=` | the words move to the message box and leave the address |
| `/app/agents/<agent>?thread=` | the same conversation in Chat, with the way back to the agent's page |

The server sends the first four on before anything is drawn (`src/lib/app/chat/moved.ts`, asked by `src/proxy.ts`). An agent's page sends its own on once
it has opened, since the same address is also that agent's page.

Opening any address sends nothing, starts nothing and makes no record. Words a person typed are never in an address.

## The list (`convex/chatHistory.ts`)

`list` merges two tables without copying either. Every row has one place in one total order (last activity, then Selestial AI
before agents, then newer first), and a cursor is a place in that order. A page on screen is read again to the edge it had,
so a conversation that moves to the top never drops a row between pages (`convex/lib/chat/history.ts`).

Each read starts from the signed-in member's own index. An agent the person may not use is left out of lists, pins, search
and counts. `search` looks at titles and agent names in the whole history; for Selestial AI it also looks at the start of
what the person asked, as it did before. It never searches what was said to an agent, and the box doesn't claim to.

`updates` is separate on purpose: those are the team's. The screen says who reads them and how many. Each person has their own
read mark. An answer starts a private conversation.

## Schema, all optional and additive

| Table | Added |
|---|---|
| `agentThreads` | `pinnedAt`, `titleSource`, `fromConversationId`; index `by_company_member_pinned`; search index `search_title` |
| `agentThreadMessages` | `contextRefs`, `via` |

A pin and a name live on the conversation itself. It has one owner, so they are private to that member and company. There is
no backfill. `fromConversationId` is known only for work handed over from now on.

## Sending

- One message box, one recipient, named beside it. Someone else in an existing conversation is a new conversation.
- Unsent words and files are kept by conversation, in memory, for one person in one company (`src/lib/app/chat/drafts.ts`).
  Before anything is sent, words follow a change of recipient. Files stay with the recipient they were uploaded for.
- A message keeps its key until it is sent or changed, wherever the person goes, so trying again finds the first one.
- Records attached to a message are checked again by the server and named from the record (`convex/lib/chat/context.ts`).
  Hiring records need the Recruiting area, which the earlier check for Selestial AI didn't ask for.

## First questions (`convex/lib/chat/openers.ts`)

A new chat suggests up to four questions, and every one is written by the server from the company's records as they are now:
the quote that has waited six days, the visit nobody has, the invoice that is late. There is no stock list, so two companies
never see the same ones, and a question goes away when its record is settled.

- Selestial AI takes the most pressing question from each part of the business, starting with the page the person came from
  (`src/lib/app/chat/topic.ts`). An agent is asked only about its own work.
- Only what this person may open is read or named: approvals for Owners and Managers, money owed for the Owner, hiring for
  people with Recruiting, and never a hint of a restricted Quality case.
- With nothing on, a question names the company's own service, or asks the agent how it would begin.
- Nothing is shown while they load. Choosing one fills the message box and sends nothing.

## What stays outside Chat

- **Inbox**: customers and cleaners. None of it is read here.
- **Editors with an assistant for the thing on screen**: a service, a workflow, a campaign, hiring setup. They work on that
  draft only. Their conversations are in Chat's list as Selestial AI's.
- **An agent's page**: its decisions, records, operations and controls. Its box opens Chat.

An application or an estimate an agent is preparing opens beside the conversation in Chat. The separate "work preview" with a
step count and a draggable divider is gone: the steps are in the conversation.

## Looks

`src/app/chat.css` and `src/components/app/chat/hub/`. The team arc and the ribbon are identity and never move. While Chat is open the app's sidebar folds to its strip; unfolding it moves the list behind a button, so two lists are
never side by side.

## Motion (December 30, 2026)

Until this date nothing in a conversation moved. The Owner asked for a faster, livelier Chat, so now:

| What | How |
|---|---|
| A reply being written | The server still saves words about three times a second. The page lets each save out letter by letter, faster the further behind it is, and finishes at once when the reply is whole (`src/lib/app/chat/typing.ts`). Half-written Markdown never shows its marks. |
| A message, step or card that arrives | Steps in once, in 260 ms. What was there when the conversation opened does not (`src/components/motion/arrive.tsx`). |
| Work that is really running | A light round its face and over its words, for exactly as long as the record says it runs. |
| Following a reply | The page glides to its end. Scrolling up stops it at once. |

Settings › Motion decides how much: Calm keeps short fades only, Reduced (or the device's own setting) keeps nothing. This is
how the reply is shown, not how soon the model starts to answer.

## Nothing internal is shown, and nothing is a dead end (December 30, 2026)

The Owner's direction: a chat never shows a field, an id, JSON or code, and nothing in it stops someone from getting a job done.

**Shown.** The prompts say it (`convex/lib/chat/prompt.ts`, `convex/agents/runtime/prompt.ts`), and `convex/lib/chat/plain.ts`
makes it so whatever a model writes: every reply, step, notice and error passes through it on the way out of the server, in old
conversations too, and while a reply is still being written. The record keeps the original words. What a tool was given and what
it returned is no longer sent to a chat at all; staff and Agent activity still have it. **The exact text a person approves is
never changed**, so what they approve is what is sent.

**Carried on** (`convex/lib/chat/start.ts`):

| Before | Now |
|---|---|
| After Approve, the answer had ended; the person had to ask again | The rest goes on by itself. A decline ends it. If the thing had changed, the new preview is put up |
| An answer stopped after 8 steps or 4 minutes | 24 steps or 7 minutes, then the next run goes on, twice at most (`MAX_CARRIED`) |
| A step refused once answered with the same refusal, even after what was missing was added | It is tried again, up to 4 times for one message |
| No message could be sent while an answer was being written | It is kept, and answered next |
| An answer cut off at its length limit, or a step that broke, ended it | It goes on where it stopped; a broken step is undone and another way is found |
| A chosen model that isn't available gave no answer | The usual model answers, and says so |
| Marketing's chat refused anything else | It does whatever Chat does, where the plan has Company Chat |

Every answer uses the company's credits, and one that goes on is an answer of its own (the Owner's decision of December 30,
2026): held before the model is asked, charged once it is given, and released if it fails or is stopped. Without the credits
nothing more is done, and the chat says so and keeps what was done.

**What still stops something, on purpose:** the Owner's say over what is theirs, consent and STOP, quiet hours, ad spend, the
plan and its credits, and the "Stop all agents" switch. Recruiter's free setup chat stays with hiring.

## Checks

```
npx vitest run convex/chatHistory.test.ts convex/chatCarriesOn.test.ts convex/lib/chat src/lib/app/chat
npx vitest run --config tests/journey/vitest.config.ts tests/journey/chat.journey.ts
JOURNEY_SHOTS=<dir>    keeps the pictures; JOURNEY_WIDTHS=390,1440 narrows them
```

The journey runs the real screens over the real server functions, with scripted models and no outside network. It is not the
Next.js app signed in through Clerk, a screen reader or a physical phone.

## Turning it off

Revert the change. The added fields and indexes are optional, and earlier code ignores them, so they can stay. Links written
to `/app/chat/agent/<id>` while it was on would then not open; the conversations are still at `/app/agents/chat?thread=<id>`.
