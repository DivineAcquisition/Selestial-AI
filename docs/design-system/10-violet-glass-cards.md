# Violet glass cards

> Replaced by [White Glass](11-white-glass.md) on January 1, 2027. What is below holds only for the screens that haven't changed over yet.

The owner's rule, December 29, 2026: no orange or green cards; purple, or glass. The owner chose "A, clear glass" for Approvals, Sales and
the Pipeline. The pieces are in `src/components/app/glass.ts`.

- **One sheet for every kind.** Light glass with violet light in its corner. A card is told apart by what is on it, not by its color.
- **The figure is violet** (`FIGURE`): the price, the time or the day the card is about. Everything else is ink.
- **Initials** (`FACES`) and a business's square (`SQUARES`) stay in the violet family.
- **What needs a person** is said in words, in violet. **Red** is kept for what is late, refused or failed.
- **Stages** are the one place color carries meaning. Their colors run from blue through violet to rose (docs/sales/03-pipelines.md).

Approvals moved to White Glass (11-white-glass.md) on January 1, 2027. On the Sales home's tickets (`sales/look.tsx`, `paint="glass"`) and the Pipeline (`sales/stage-columns.tsx`).
`Mark`, the initials Sales draws, is also used by Retention and Marketing, so those initials are violet too.
A badge about an agent is that agent's own color, from its portrait (`agentTint`, agent-panel.tsx): the menu's "1 for you" and "Working", open or
collapsed, on the agent and on its tabs, and the deadline on an agent's decision on Home. It is stronger when it waits on a person. What belongs to no
one agent is violet: "3 to decide", Home's "3 things need you" and a step waiting on you. So is the dot on a portrait that means "needs your
decision": in the agent's color, Recruiter's would look like the green dot for open work. An urgent badge is red whoever it is about.

## Plain white glass

The owner's correction, December 29, 2026, for Agreements, and Clients, the Dispatch Board and Schedule since December 30: the violet light in the corner of every box was too much. There, every box is plain white glass
with no tint and no glow, and **one box on a screen, two at most, wears a thin violet outline**: the one to press next. The paper is plain white too. The headline is
26px on a phone and 32px on a computer. The pieces are in `src/components/app/agreements/look.tsx` (`WHITE`, `TRACE`, `Choice`, `Line`, `Side`, `Parts`) and
`paper.tsx`. Violet is for the figure, the main button and what needs a person; red for what never arrived, was refused or ran out. Approvals, Sales and the Pipeline
keep clear glass. What Clients adds (a day off a wall calendar, a face for each cleaner who said yes, the doors to a record's parts) is in
`src/components/app/clients/look.tsx`.
