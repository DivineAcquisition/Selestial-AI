# Agentic visual experience: work preview and agent progress

Drawn by `node tests/interaction/run.mjs <directory>` over the workspace fixture (real components, invented data,
no backend or sign-in). `before-*` is `codex/agent-workspaces` (#342) as it stood; `after-*` is this branch.

- `*-recruiter-split-1366`: Recruiter's application draft beside the conversation. After: the frame names the
  output, links to its record, the handle between the two resizes, and the toggle says what it does.
- `*-recruiter-brief-1366`: the briefing. After: decision initials use one tone, amber only when urgent.
- `*-recruiter-tablet-768`: the same split on a tablet, preview only, with "Show conversation".
- `after-progress-running-1440`: Sales preparing an estimate. The preview opened once a step prepared something;
  the conversation keeps one line. Two steps returned, one running, one asked for.
- `after-progress-approval-1440`: the run waits on an approval. The preview says so; the decision stays in the
  conversation's hold-to-approve card.
- `after-progress-done-1440`, `after-progress-dark-1440`: the run finished, in light and dark.
- `after-progress-phone-390`: the progress on a phone.
- `after-estimate-quoted-1440`: Sales's estimate beside the conversation: the quote the agent saved, not sent,
  and the draft it priced.
- `after-estimate-changed-1440`: the owner added a cleaner. The live price moved to $300; the quote still reads
  $240 until a new one is saved.
- `after-estimate-dark-1440`: after "Save quote at $300" and "Ask Sales to send it" (the composer holds the
  request; nothing was sent), in dark.
- `after-estimate-phone-390`: the estimate on a phone.
