# Live chat with Owners (Crisp)

An Owner writes to a person at Selestial from inside the app; Selestial answers in Crisp, on the web or a phone. The
Owner chose Crisp on December 24, 2026, for the first companies' support and feedback. Feedback forms are
[Tally](https://tally.so) links pasted into the chat.

**Off until `NEXT_PUBLIC_CRISP_WEBSITE_ID` is set.** Nothing about Crisp loads before that.

## What an Owner sees

- A chat button beside the agent chat button, and "Chat with our team" first in the Help & Support panel. A number shows
  unread replies.
- A panel beside the page (full screen on a phone). Closing it keeps the conversation running.
- Only Owners, only inside the opened workspace. Managers, Office, support sessions, setup screens, the locked-account
  screen, the demo and the sandbox have no live chat. Help & Support is still there for them.

## How it works

| Piece | Where |
|---|---|
| Who is writing, and their private conversation key | `convex/liveChat.ts` `identity` (Owner only; none in a support session) |
| The page Crisp runs in | `/chat-frame`: `src/lib/live-chat/frame.ts`, `src/app/chat-frame/route.ts` |
| Button, panel, provider | `src/components/app/live-chat/live-chat.tsx`, mounted in `src/components/app/gate.tsx` |

**Why a page of its own.** Crisp's script reports the address and title of the page it runs in, and some workspace titles
hold a client's name. Inside `/chat-frame` that page is all it reports. The frame is on Selestial's own address (Crisp
needs storage), so this limits what Crisp collects as it normally works; it is not a wall against Crisp's code itself.

**What Crisp receives:** the Owner's name and email, the company's name and Selestial's id for it, what is written or
attached in the chat, and what any website sees (browser, IP address). No client, cleaner, visit or message.

**One person's conversation stays theirs.** The key is an HMAC of the company and member under `ACTION_LINK_SECRET`:
it restores the conversation on any device and can't be guessed. Changing that secret starts new conversations. Signing
out clears Crisp's storage, and so does another person or company opening the app in the same browser.

**A name and email in Crisp are not proof of who someone is.** Crisp marks an email as verified only on its paid Mini
plan, which this doesn't use. Never change an account, send a sign-in link or share a company's details because a chat
asked; use a support session or the email on the account.

## Turning it on

1. Create the Crisp workspace. In Crisp › Settings, copy the **Website ID**.
2. Add Crisp to the providers in Staff › Trust (below). The Privacy Notice and Cookies page already name it.
3. Vercel › `selestial-ai` › Environment Variables › Production: `NEXT_PUBLIC_CRISP_WEBSITE_ID`. Redeploy.
   Convex must already hold `ACTION_LINK_SECRET` (it signs every link).
4. Sign in as an Owner, write a message, answer it from Crisp, and check the reply and the unread number arrive.
5. In Crisp, turn off anything that starts by itself (bots, triggers) and co-browsing, if the plan has them.

To turn it off, remove the variable and redeploy.

## What the public documents say

The Owner approved the wording on December 25, 2026, with no outside legal review: `privacy-2026-12-25` (what we keep, and
that Crisp IM SAS provides the chat) and `cookies-2026-12-25` (the `crisp-client` cookie, listed as Essential). Both are
in force when this is deployed, and account holders are told once in the app. If live chat is dropped, publish new
versions without it.

Staff › Trust › providers is a record, not code, so an admin adds: **Crisp IM SAS** · Live chat with account Owners ·
the Owner's name, email address, company name, messages and files sent in the chat, browser and IP address · in use.
The Privacy Notice sends readers to that list.

## Checks

- `convex/liveChat.test.ts`: whose key it is, and who is refused.
- `src/lib/live-chat/live-chat.test.ts`: when it is on, and which messages are accepted.
- `node tests/visual/live-chat.mjs <dir>`: the button, panel and `/chat-frame` in a real browser, with a stand-in for
  Crisp's script.

**Checked against Crisp itself (December 25, 2026):** the `/chat-frame` page, with Selestial's own Website ID and a made-up
person, loaded, opened, closed and reopened, took the name and email, and sent Crisp nothing from the page around it. No
message was sent, so sending, replying, the unread number and the conversation coming back on another device are first
tested in step 4.
