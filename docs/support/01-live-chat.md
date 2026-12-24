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
2. Update the Privacy Notice and the Cookies page (below) and add Crisp to the providers in Staff › Trust.
3. Vercel › `selestial-ai` › Environment Variables › Production: `NEXT_PUBLIC_CRISP_WEBSITE_ID`. Redeploy.
   Convex must already hold `ACTION_LINK_SECRET` (it signs every link).
4. Sign in as an Owner, write a message, answer it from Crisp, and check the reply and the unread number arrive.
5. In Crisp, turn off anything that starts by itself (bots, triggers) and co-browsing, if the plan has them.

To turn it off, remove the variable and redeploy.

## Wording to approve before step 3

The Privacy Notice in force doesn't mention live chat. A document version is never edited, so this is a new version of
each, published only with the Owner's approval (`convex/lib/trust/documents.ts`).

- **Privacy, "What we collect":** "When you use live chat in the app, we keep your name, email address, company name and
  what you write or attach, so we can answer you."
- **Privacy, "Who we share it with":** "Crisp IM SAS, which provides our live chat, receives those details and your
  browser and IP address. It is not given your customers', cleaners' or applicants' records."
- **Cookies, the list:** "Live chat · Crisp · Essential · `crisp-client` cookie and storage, on the app pages, up to 6
  months · Keeps your conversation with our team." Only Owners using the signed-in app get it.

Whether "Essential" is the right category is a legal question; it has not been reviewed.

The same notice still says no AI model provider is connected (docs/learning/00-architecture.md lists the code paths that
use one). If one is, correct that in the same version.

## Checks

- `convex/liveChat.test.ts`: whose key it is, and who is refused.
- `src/lib/live-chat/live-chat.test.ts`: when it is on, and which messages are accepted.
- `node tests/visual/live-chat.mjs <dir>`: the button, panel and `/chat-frame` in a real browser, with a stand-in for
  Crisp's script.

**Not checked:** Crisp's real service. No Website ID existed when this was built, so step 4 is the first real test.
