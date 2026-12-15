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
