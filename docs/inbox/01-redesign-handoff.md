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
| `src/components/app/screens/inbox/thread.tsx` | Compact header (who answers, channel and provider, record kind); bubbles at 15/22 with distinct human, automated, incoming and note treatments; record cards led by day/time or amount with state beside it and a mark per kind; the draft card's pending state, cost and edit lock; one scroll controller with "Jump to latest". |
| `src/components/app/screens/inbox/composer.tsx` | Reply and Internal note keep separate unsent words per conversation; a note can only be added as a note; a draft being edited that is decided elsewhere holds "Send my version"; 16px field on phones, 15px on a desk; stronger field edge and focus ring. |
| `src/components/app/screens/inbox/details.tsx` | Quiet profile and thin-rule sections; per-kind record sections; unknown numbers and numbers on several records say so and list the actual records. |
| `src/components/app/screens/email-inbox.tsx` | Email on the same frame: `?thread=` drives the open conversation (pushed on a phone, so Back returns), subject-led message stack, details pane (addresses, links, owner reason, files with their checks), reply composer at the bottom, read only when on screen. |
| `src/components/app/settings/managed-email-ui.test.tsx`, `src/components/app/screens/inbox/inbox-screen.test.tsx` | Updated and extended for the above. |
| `tests/visual/inbox-fixture.ts` (new), `tests/visual/inbox-checks.mjs` (new), `tests/visual/app.mjs`, `tests/visual/app-entry.tsx` | The Inbox in the operator visual harness, with made-up records, and its browser checks (`inbox-checks`). |
| `tests/interaction/mocks/convex-react.tsx`, `tests/interaction/mocks/next-navigation.ts` | The harness stand-ins: a query can answer per arguments (one thread per conversation), and the address re-renders on pushState, replaceState and Back, as Next.js does. |
| `docs/inbox/00-architecture.md` | Layout, rows, bubbles, drafts and composer as they now are. |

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

## What the design asks for that the data doesn't supply

- **Insert a visit time into a reply**: the record card has the visit's words (`card.title`) but not a structured
  time, time zone and linked visit id, so no shortcut was added. It would need `cardFor` to return them.
- **Cleaner details**: the thread query returns a cleaner's name, email and link only; their open offers and
  assignments aren't in it, so the details pane links to the record instead of listing them.
- **Lead details**: no quote, booking or Sales reply state is returned for a lead; only the kind (and no page link).
- **Applicant stage on texts**: only email returns an application stage; a text conversation with an applicant
  links to Recruiter by name.
- **Who owns an email conversation by name**: the email thread query has no owner name; the screen uses the name
  from the list when the conversation is in it, else "a teammate".
- **Times in the details pane** (next and last visit) are shown in the browser's time zone, while card titles come
  from the server in the company's. This was already so; an operator travelling would see the two differ.
- **Recipients**: neither Texts nor Email lets a person choose recipients today, so "selected recipients survive
  navigation" has nothing to keep; unsent words per conversation are kept instead.

## Not verified against live services

- Real Telnyx, Quo, HighLevel and email delivery, read and presence timing; everything here ran on made-up records.
- iOS Safari and Android Chrome with the on-screen keyboard open: the frame uses `100dvh`, which does not shrink for
  the keyboard on iOS. The composer drops its hints below 32rem of height so the messages keep room, but a real
  device should be tried.
- The design's standalone prototype (`Selestial-Inbox.html`) wasn't in this workspace; the layout follows the
  written brief.
