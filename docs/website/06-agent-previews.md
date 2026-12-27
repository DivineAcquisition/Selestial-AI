# The agent pages' previews (December 26)

Each public agent page opens as before, then shows the agent at work and one big screen for each thing it handles. The Owner
picked four designs and all four are used. Words: `src/lib/marketing/agent-previews.ts`. Pieces: `src/components/marketing/agent-preview/`.

| Kind | Agents | What a visitor does |
|---|---|---|
| Drag through time (`drag-time.tsx`) | Dispatch, Prospector, Quality | Drags a slider over four moments; a map or a house follows |
| Two sides (`two-sides.tsx`) | Sales, Retention, Marketing | Picks a moment; the customer's phone and the agent's work both change |
| Both ways (`both-ways.tsx`) | Care, Recruiter | Pulls a handle between the same evening with and without the agent |
| Big screens (`big-screens.tsx`) | Everyone | One screen per capability, in the page's own order |

**Rules**

- An example shows only what the agent does today, and what waits for the owner says so. `agent-preview.test.tsx` checks the examples against the permission catalog and the service templates.
- The capability words in `agent-pages.ts` stay the full account; they sit under the big screens, one press away.
- No agent portrait larger than a name tag here: the work is the picture.
- Every slider is a native range input. Every moment's words are in the page's HTML.
- An unreleased agent keeps plain cards (`Planned` in `agent-page.tsx`).
