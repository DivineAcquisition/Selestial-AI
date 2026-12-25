# Content Studio

Content Studio (`src/components/app/presenter/presenter.tsx`) replaced the presenter console. It floats beside the real
product, collapses to a button, docks left or right, and is shown only to a person the backend admits on the demo.
Its tabs follow that person's role (`../environments/03-access.md`); each button calls a function the backend checks.

| Tab | Who | What it does |
| --- | --- | --- |
| Scenes | everyone | Scene cards and multi-agent stories; Prepare, Advance, Play/Pause, Restart, Replay, Open start page |
| Companies | Founder, Video editor | The demo company presets. Only Juniper is built (below) |
| Activity | everyone | Every scene step and message, newest first |
| Recording | Founder, Video editor | Recording mode settings |
| Outbox | everyone | The simulated outbox; Reply as; one person's thread both ways |
| Readiness | everyone | The existing readiness checks |
| Reset | everyone | Rebuild your own Juniper |
| Access | Founder | `../environments/03-access.md` |
| Health | Founder | `../environments/00-overview.md` |

## Scenes and stories

Each scenario has a scene card (`convex/lib/presenter/scenes.ts`): department, outcome, length, start page, what the
camera follows, the recording preset that suits it, the Owner decisions in it, and optional narration. A scene runs the
scenario engine's own steps; nothing is skipped or added. **Play** advances on a timer and stops at the end and at
every Owner decision.

Stories chain scenes in order:

- From inquiry to recurring customer: Sales › Dispatch › Quality › Care › Retention.
- From applicant to completed visit: Recruiter › Dispatch › Quality.
- Recovering an operational problem: Care › Dispatch › Quality › Retention.
- **Owner delegation: not available.** Company Chat on the demo does not plan and hand work to several agents from one
  instruction, so it is not shown.

Each scene of a story starts its own fictional people; the story shows departments handing work on, not one customer's
continuous history. Its card says so.

No Prospector scene exists: Prospector needs outside providers that the demo never reaches.

## Reply as

`presenter.simulateReply` texts the demo company as one of the presenter's own fictional clients, cleaners or applicants
(`presenter.participants`), through the same webhook door a real text uses. A number outside the presenter's current
company is refused. Nothing reaches a phone.

## Recording mode

`src/components/app/presenter/recording.tsx`. It prepares the screen for a screen recorder; it does not record, edit or
upload video. While on, the studio is hidden and, by the person's settings:

- **Presets**: Full workspace, Focus, Agent, Conversation, Mobile preview, Clean capture, Tutorial, Presentation.
- **Hide**: demo strip, sidebar (the page widens), notification bell, agent chat button, Ask button, account menu.
- **Frame guide**: 1920×1080, 1080×1920, 1080×1350, 1080×1080, 2560×1440, 3840×2160; it dims outside the shape and
  reports the captured pixel size.
- **Interface size** 90–150%, **cursor emphasis**, **click marks**, **reduced motion**, **phone-sized preview**
  (390×844, the page in a same-site frame).
- **Shift+Alt+P** toggles it; with the strip hidden, a corner control (bottom left, on hover or focus) ends it.

All of this is display only: hiding something changes nothing the backend allows.

## Not built yet

- Company presets beyond Juniper (Startup, Multi-location) and a custom company builder with deterministic seeds.
- A side-by-side split of the product and a participant's phone (the Outbox's per-person thread is the nearest).
