# 12 · An agent's Home and its Playbook

Every agent has the same Home and the same Playbook (the owner's ask, January 1, 2027). Someone who has learned one has learned
all eight. An agent brings its own facts, never its own layout. Both are drawn in [White Glass](11-white-glass.md).

## Home · `/app/agents/<agent>`

`AgentHome` in `src/components/app/agent-home/frame.tsx`, always in this order:

1. **Who, and what waits on you.** Its face, name and how it stands, then one sentence: "3 visits are waiting on you." When
   nothing waits, the good news instead. One button of its own, and More.
2. **One notice at most.** What stops it, and the press that fixes it.
3. **Where its work is.** Three to five counts from the records. A stop waiting on you is outlined. Before there is
   anything to count: two or three ways to begin, never a row of zeros.
4. **The two things to see to first.** The first wears the violet outline and the filled button. "4 more need you" follows.
5. **The box that writes to it**, and what people often ask.
6. **Four presses.** Two of its own, then "What it did" and "How it works", in the same place for everyone.

**One exception, where it is switched on.** Prospector can open on Discover, its list of local businesses, instead of this Home (the owner's
choice, January 2, 2027; [the five views](../prospector/08-five-views.md)). Its Playbook is the same as everyone's.

Everything else an agent knows is on its fuller page, at Operations (`?view=operations`), and in More.

| Agent | The line | File |
|---|---|---|
| Sales | Just asked, Finding out, Quote out, To book, Booked | `agent-home/sales.tsx` |
| Marketing | Being written, Your yes, Ready, Launched, Jobs booked | `agent-home/marketing.tsx` |
| Prospector | To email, To call, To visit, Wrote back | `agent-home/prospector.tsx` |
| Dispatch | Today's visits, from uncovered to done | `agent-home/dispatch.tsx` |
| Recruiter | Applied, Your call, Offered, Getting ready, Working | `screens/recruiter/home.tsx` |
| Quality | Its cases, from found to closed | `agent-home/quality.tsx` |
| Care | Requests, from new to answered | `agent-home/care.tsx` |
| Retention | First visits, Putting right, Renewals, Ask back | `agent-home/retention.tsx` |

Marketing alone has a box above the line, the week's open days, because filling them is what it is for.

## Playbook · `/app/agents/<agent>/playbook`

`PlaybookSections` in `src/components/app/agentic/sections.tsx`, always in this order:

1. **The way back, whose it is, and "How Sales works."** An open part puts its own name there, and the same round press goes
   back to the Playbook.
2. **One line of status**, only when something stops it or has to be confirmed.
3. **What it does, step by step.** One white box. Filled violet is a step that comes to you; white is what it does by itself.
   Press a step to read or change it. Where an agent has several lines, they are chosen beside the line's name.
4. **A press for each part people change most**, then "More settings". Each says what it is set to now. What needs a person
   is said there in violet.
5. **"What it does, and what comes to you"**, folded, with the way to Agent Controls.

Pausing is in More on the agent's fuller page and in Agent Controls, the same for all of them, and not in a Playbook.

## Kept true by

`tests/journey/agent-pages.journey.ts` opens all sixteen pages on the real backend, on a computer and a phone, and checks the
order above.
