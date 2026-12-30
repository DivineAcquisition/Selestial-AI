# Threads (December 25)

Selestial's own drawings. Every agent is one line in its portrait's colour (`THREAD` in `src/components/art/threads.tsx`),
and each picture made of those lines shows something that really happens.

**The rules**

- A drawing never disappears because there is little to show. It has a quiet form, and says so in words; it is left out only for someone who may not see what it draws.
- A line shows an event or a relationship from the page's own content or records. If nothing happened, no line says it did.
- Colour is never the only signal: a face, a name or a time is always beside the line.
- The SVGs are hidden from a screen reader, and real text beside them says the same thing.
- A line that draws itself does so once, only when motion is allowed, and ends as a plain line (`src/app/threads.css`).

| Where | Component | What it draws |
|---|---|---|
| Company setup, first screen | `TeamThreads` | Each chosen agent's line runs from its row into the mark. The rows are measured. On a small screen the list stands alone. |
| Someone who isn't the Owner opening setup | `Signature` | The eight lines as one, along the foot of the page. |
| An agent's public page | `AgentLoop`, `AgentJourney` | Four moments of the agent's worked example (`scene` in `lib/marketing/agent-pages.ts`), then its line round its portrait. |
| `/agents` | `EightSignatures` | Each agent draws what it is for; together they are one line. |
| Homepage, "One text. Three jobs." | `OneText` | One client message with three requests. A test reads it with the product's reader (`clientCare/read.ts`), so it can't show a split Care doesn't make. |
| Home's header, all day | `TeamArc` | On a morning after the agents worked, what they did from 6 PM to 7 AM (`overview.night`). Later, the last thing each did today, up to four. Before anything has happened, the team, with nothing claimed. |
| A client's page | `YearLine` in `clients/year-line.tsx` | Completed visits in the last 12 months (`clients.year`), and breaks against that client's own rhythm, which needs three visits to know, with the next visit as an open ring. A dotted line before there are visits to join. Retention is named only when its return offer was sent during the break. |
| Setup, "What's your website?" | `Lines` in `setup/website.tsx` | A line from the address to each fact its pages stated. Dotted while the site is still being read. |
| Setup, "What do you clean?" | `KindDrawing` | Six kinds of cleaning as one line each. |
| Setup, each question | `Signature` with `drawn` | The agent's own line, drawn as far as its questions are answered. |
| Setup, "Here's what they'll make" | `SelectionPreview` | One sheet an agent, on one line, marked ready or with what's open. |
| Setup, after the build | `SettingUp`, `TeamBloom` | The mark fills as each agent really finishes; then the team at the ends of their lines. |
| Home, "Needs you" | `DecisionFocus`, `HoldRing` | One decision at a time. The ring closes with the held press. What a yes authorizes is always in view. |
| Home, "Up next" | `TodayRing` | The day's visits in order. A visit nobody has accepted is a gap in the ring. A day with no visits is a dotted ring and the way to add one. |
| A visit's detail | `LiveRun` | Dispatch's steps while it works, moving only while something is really being waited for; then its whole line over what happened. |
| A new chat | `TeamArc` (`chat/hub/identity.tsx`) | Each agent the person can write to, on its own line to the mark. Membership only. On a narrow screen, the team by name. |
| An open conversation | `Identity` | A ribbon from Selestial's violet to the agent's colour, behind its portrait: who this is with, never progress. |
| Performance | `MoneyBand` | One period's quotes: quoted, said yes, paid (`performance.quoteFlow`). With none, the band's outline. |
| Homepage, "Where could you use a hand?" | `TeamRows` | Three kinds of work, each drawn by the agents who do it. |
| Homepage, security | `PromiseDrawing` | One line through a key, a house, a trail of steps and a quiet bell. Each sentence is the published, verified claim; a claim that isn't published isn't drawn. |
| Homepage, questions | `QuestionLine` | A line that turns into a question mark. |
| Homepage, last section | `HandOff` | Each job on the washing line, and its agent's line running down to the button. |
| Top of the site footer | `AgentLines` | The eight lines, side by side. The street stays last. |
| Plan cards | `OfficeIcon`, agents ringed in their line's colour | What the plan includes, from the catalog (`lib/pricing/included.ts`). |
| Signing in | `TeamGathers`, `YourLine`, `NewKey`, `JoinIn`, `LooseEnd` | The team gathering at the mark; how far along a person is; a new password; an invitation; a link that ends nowhere. |
| Connecting an assistant | `TwoLogos` | Its logo and Selestial's, by name. The line between them is dotted, then half drawn; the last half is the approval, which happens after the page. |
