# Threads (December 25)

Selestial's own drawings. Every agent is one line in its portrait's colour (`THREAD` in `src/components/art/threads.tsx`),
and each picture made of those lines shows something that really happens.

**The rules**

- A line shows an event or a relationship from the page's own content or records. If nothing happened, nothing is drawn.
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
| Home, in the morning | `NightArc` | What agents did from 6 PM to 7 AM (`overview.night`): the latest event of up to four agents. Shown from 4 AM to noon on the company's clock. After a quiet night the ordinary header stays. |
| A client's Overview | `ClientYearCard` | Completed visits in the last 12 months (`clients.year`), and breaks against that client's own rhythm. Needs three visits. Retention is named only when its return offer was sent during the break. |
