# Inbox redesign: handoff

What changed in the Inbox screens (Texts and Email), how it was checked, and what the design asks for that the
data doesn't supply yet. The backend, the messaging providers and stored records are untouched: no file under
`convex/` changed, and nothing here was deployed.

## Changed files

| File | What changed |
|---|---|
| `src/components/app/screens/inbox/frame.tsx` (new) | `InboxFrame`, the frame Texts and Email share: list, conversation, details, sized from `@container/main` (one pane below 48rem, two to 68rem, three from 68rem; tracks fixed after that). Owns the list's scroller so Back returns to the same place. `useShown`: whether a pane is really on screen. |
| `src/components/app/screens/inbox.tsx` | Texts on the frame; compact heading with the verified "N conversations need you"; queue and search above the list; opening pushes `?c=` once so Back pops it; read marking and presence only while the conversation is on screen; drafts settled on this screen leave the thread at once. |
| `src/components/app/screens/inbox/list.tsx` | `QueueMenu` (all nine views, counts, keyboard menu) replaces the views rail and chips; rows with 38px avatars, 14px name, 12px time, 13px preview and one leading reason (`rowReason`), with the rest in the row's spoken description. |
| `src/components/app/screens/inbox/thread.tsx` | Compact header (who answers, channel and provider, record kind); bubbles at 14/20 (third pass; 15/22 before) with distinct human, automated, incoming and note treatments; record cards led by day/time or amount with state beside it and a mark per kind; the draft card's pending state, cost and edit lock; one scroll controller with "Jump to latest". |
| `src/components/app/screens/inbox/composer.tsx` | Reply and Internal note keep separate unsent words per conversation; a note can only be added as a note; a draft being edited that is decided elsewhere holds "Send my version"; 16px field on phones, 14px on a desk; stronger field edge and focus ring. |
| `src/components/app/screens/inbox/details.tsx` | Quiet profile and thin-rule sections; per-kind record sections; unknown numbers and numbers on several records say so and list the actual records. |
| `src/components/app/screens/email-inbox.tsx` | Email on the same frame: `?thread=` drives the open conversation (pushed on a phone, so Back returns), subject-led message stack, details pane (addresses, links, owner reason, files with their checks), reply composer at the bottom, read only when on screen. |
| `src/components/app/settings/managed-email-ui.test.tsx`, `src/components/app/screens/inbox/inbox-screen.test.tsx` | Updated and extended for the above. |
| `tests/visual/inbox-fixture.ts` (new), `tests/visual/inbox-checks.mjs` (new), `tests/visual/app.mjs`, `tests/visual/app-entry.tsx` | The Inbox in the operator visual harness, with made-up records, and its browser checks (`inbox-checks`). |
| `tests/interaction/mocks/convex-react.tsx`, `tests/interaction/mocks/next-navigation.ts` | The harness stand-ins: a query can answer per arguments (one thread per conversation), and the address re-renders on pushState, replaceState and Back, as Next.js does. |
| `docs/inbox/00-architecture.md` | Layout, rows, bubbles, drafts and composer as they now are. |
| `convex/lib/inbox/records.ts` (new), `convex/lib/inbox/records.test.ts` (new) | Record facts for the details column and the composer, in words on the company's clock: visit, quote, booking, offers, applicant stage. |
| `convex/inbox.ts`, `convex/inbox.test.ts` | `thread` returns those facts per record (`contextOf`) and the company's `timezone`. |
| `convex/managedEmail.ts`, `convex/lib/email/managedSend.ts`, `convex/managedEmail.test.ts` | Email thread returns `ownerName`, `timezone` and `recipients`. `reply` takes an optional `to`, checked against `recipients` on the server. |

## Checks

- `npm run typecheck`, and `eslint` on every changed file: clean.
- `vitest`: the Inbox screen tests, the managed-email UI test, `convex/inbox.test.ts`, `convex/inboxes.test.ts`,
  `convex/managedEmail.test.ts` and `convex/lib/inbox`. All pass. The first test in `convex/inbox.test.ts` can pass
  the 5-second default on a cold run (it did once here, and passed on a re-run with more time); its code is unchanged.
- `node tests/visual/app.mjs <dir> inbox inbox-checks`: screenshots of seven Inbox states in both themes at 1440,
  1366, 1024, 390 and 320, and the browser checks below, against made-up records only (no provider is called).

The browser checks cover: the panes shown just below and above 48, 68 and 84rem of page width, at 320, 390, 430,
1280, 1440, 1920 and 2560, with and without the chat panel open; no sideways overflow in any pane with long names and
links; the page itself not scrolling at normal heights; no jump in the conversation's width across 84rem; a short
landscape phone; the queue menu by keyboard (all nine views), J/K, /, R, N, and none of them while typing or with the
menu open; a reply sent once under a double Ctrl+Enter; a note never sent as a text and its words never moved into
the reply; unsent words kept per conversation across J/K; the Friday case (visit card, Edit first locks Approve,
"Send my version" pressed twice sends one edited reply and no approval); a draft decided elsewhere while being
edited; approve from the card; a phone with no conversation open marking nothing read and announcing no presence;
opening one marking only it read; Back restoring the list's scroll position and withdrawing presence; email's
`?thread=` on click, deep link and Back; following new texts, a late photo and a growing composer only at the
bottom, and "Jump to latest" while scrolled up; failed send and Send again; a blocked Quo number; handoff to Quo;
a photo still being fetched; lost access; empty, filtered-empty and no-match states; computed type sizes, weights,
tracking, tabular numerals, the loaded Inter Variable face, text contrast on every bubble kind, and the focused
field edge in both themes; 200% zoom; reduced motion.

## The look, third pass: closer to a messaging app

Made to match two messaging-app references the user supplied. Every change is scoped to the Inbox frame:

- **Heading.** Moved into the list pane: "Inbox", a Texts / Email switch, the verified count and Ask AI. The page-title band is gone, so the frame is the page.
- **Type.**
  - Weights are 400 / 500 / 600 instead of the app's 440 / 540 / 620. They're set by re-defining the weight variables on `[data-inbox-frame]`; nothing global changes.
  - Messages, drafts and notes are 14/20 (previously 15/22). The composer is 14px on a desk and 16px on a phone.
  - The heading is 18px semibold.
- **Edges and fills.**
  - Panel edges are `#e8eaf0` and control edges `#e1e4eb`.
  - Supporting text is `#646b7a`.
  - The search box is a filled field with no outline at rest.
  - The selected row is a quiet grey, with no purple bar.
- **One accent.**
  - Your replies are the solid brand colour with white text, and agent texts a pale tint of it.
  - The draft card has a plain edge, with its body in the agent tint.
  - The "New" line is grey.
  - "Take over" is an outline button. Approve and Send stay the only filled buttons.
- **Time inside the bubble.** Each bubble shows its time and delivery inside. A failed delivery says so outside the bubble, with its reason.
- **Details.** A record's day and time sit on separate lines, with the service or state beneath.

Checks: text and time contrast inside every bubble kind is at least 4.5:1 in both themes (time inside your reply: 5.1:1; incoming: 4.9:1). The browser checks assert the new sizes and weights.

## Record data added in the second pass

Each item the first pass listed as missing is now supplied by the backend. Every time comes from a record's own fields, in words on the company's clock (`companies.timezone`). Nothing is read out of a text or an email to make a price, a time or a route.

| What | How |
|---|---|
| **Insert a visit's time into a reply** | `inbox.thread` returns each client's next visit with `words` ("Friday, December 18, between 9:00 AM and 11:00 AM"), made from the job's `startsAt` and `endsAt` (`convex/lib/inbox/records.ts`, `visitWords`). The composer's calendar button puts those words in at the caret. It appears only when replying, and only on a conversation with a client who has a visit booked. It sends nothing. |
| **Cleaner details** | Next accepted visit, plus open job offers: how many, the soonest, and when to answer it by. Read from `assignments` by cleaner, status and start. |
| **Lead details** | A client whose `relationship` is `prospect` reads as a Lead, with "Open lead". Every client shows their latest Sales quote (price, a different first-visit price, state, and the good-until date while it can still be accepted) and their latest booking (slot and state). |
| **Applicant stage on texts** | The latest application's stage, in the Applicants page's words (`STAGE_WORDS`), and the date they applied. A redacted application shows no stage. |
| **Who owns an email conversation** | `managedEmail.thread` returns `ownerName`: the teammate's name, "Agents" or "Needs you". |
| **Times in the details column** | Visits, quotes, bookings and offers come back as words on the company's clock. Email message times use `managedEmail.thread`'s `timezone`. Someone reading from Tokyo sees the same times as the office (a browser check covers this). |
| **Choosing who a reply goes to** | `managedEmail.thread` returns `recipients`: the address they wrote from and, when different, the address on the linked application, client or cleaner. `managedEmail.reply` takes an optional `to`. It must be one of those, or it is refused before anything is queued. The email goes to that one address through the same `checkSend` policy, billing and `sendIntents` record as before. With no `to`, the reply goes to the conversation's address, exactly as before. |

### Still not supplied

- **Cc and several recipients.** The send path (`queueThreadEmail` → `messages.to` → `messaging.deliver`) carries one address per email, and inbound email doesn't keep Cc addresses. A reply goes to exactly one known address; adding Cc would change the send policy, billing and provider call.
- **Lead or applicant in the list row.** The overview's row still reads "Client" for a prospect. Only the thread query reads `relationship`.
- **Texts.** A text goes to the conversation's number only. A number is one person, so there is nothing to choose.
- **Snooze and message times** in a text thread stay in the reader's own clock. They are about when *you* will see it again, not about a visit.

## Not verified against live services

- Real Telnyx, Quo, HighLevel and email delivery, read and presence timing; everything here ran on made-up records.
- iOS Safari and Android Chrome with the on-screen keyboard open: the frame uses `100dvh`, which does not shrink for
  the keyboard on iOS. The composer drops its hints below 32rem of height so the messages keep room, but a real
  device should be tried.
- The design's standalone prototype (`Selestial-Inbox.html`) wasn't in this workspace; the layout follows the
  written brief.

## Fourth pass: the design system (December 15)

The workspace-wide design system (docs/design-system/) replaced the third pass's Inbox-only token overrides. What
changed in the Inbox, and why:

- **Type.** The Inbox takes the workspace weights (450 / 550 / 620) instead of its own 400 / 500 / 600. Messages,
  notes, drafts and email bodies are the body size, `type-body` 15/22 at 440, because they are read rather than
  scanned; the desk composer matches at 15/22 (16px on a phone, so iOS doesn't zoom).
- **Bubbles.** A person's reply is solid Deep Plum (#211a35) with white text (16.6:1; its time #c9c4d6, 9.8:1). An
  agent's or Selestial's own text stays Soft Lavender with the sender named above it. Incoming is Surface secondary.
- **Rows.** The open conversation is Soft Lavender (the one selected colour); hover is neutral. A row is at least the
  density's Inbox row (72px comfortable, 64px compact).
- **Columns.** `clamp(17.5rem, 25cqi, 21rem)` for the list and `clamp(16.25rem, 23cqi, 20rem)` for details, measured
  on the page's own container, so the side tracks follow the room within bounds and nothing jumps at 48 or 68rem.
- **Checks.** `tests/visual/inbox-checks.mjs` now expects 15/22 at 440 in every bubble, the 18px list heading at
  620, a 15px desk composer and a 256px sidebar. Measured: 0 problems (development fixtures only; no live provider).
