# Agent work, accessibility and QA

## Showing agent work

- **Attribution.** Anything an agent wrote is named (`Care agent`, `Dispatch proposes`) and drawn in lavender, apart
  from a person's own words (Deep Plum) and from incoming messages (neutral).
- **Approval.** A proposal says what the agent saw, what approving authorizes (a lavender band), and what happens if
  nobody decides. Approve is the one filled button; Skip and alternatives are quieter.
- **Real state only.** Typing indicators appear only for teammates' real presence; "working" badges come from the
  agents' real task state; counts and metrics come from queries. Nothing is animated to look busy, and no reasoning,
  prompt or confidence score is shown that the backend does not provide.
- **Ask the agent.** `AskAbout` is the `ai` button: it opens the chat with the context filled in; nothing is sent until
  the person sends it.

## Accessibility (WCAG 2.2 AA)

Measured in `tests/visual/app.mjs` and `tests/visual/inbox-checks.mjs` (Chromium on Linux, development fixtures):

- Text contrast: body 15.8:1 on canvas; `fg-secondary` 6.7-7.3:1; `fg-tertiary` ≥ 4.9:1 on white and secondary;
  status words ≥ 4.87:1 on their soft fills; bubbles 13.9-16.6:1; the time inside each bubble ≥ 4.5:1.
- Non-text contrast: field edges 3.2:1 on white, 3.1:1 on canvas.
- Focus: every control keeps a visible solid ring (2px, offset); halos are additions.
- Targets: controls are at least 28px (compact) and 32px elsewhere; coarse pointers get a 44px hit area on buttons.
- Motion: every token duration is 0 under reduced motion; the Inbox has no transitions then.
- Zoom: the Inbox at 200% (720 CSS px) does not scroll sideways.

## QA checklist

1. `npx tsc --noEmit` and `npx eslint .` (0 errors).
2. `npx vitest run`.
3. `PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium node tests/interaction/run.mjs`.
4. `node tests/visual/app.mjs <dir>` (211 screens, 5 sizes, both themes) and `node tests/visual/app.mjs <dir>
   inbox-checks` (pane boundaries at 48/68/84rem, type, contrast, zoom, phone flows). `VISUAL_SIZES=all` adds the
   twelve-viewport sweep.
5. `env -u VERCEL_ENV -u CONVEX_DEPLOY_KEY npm run build` (builds without deploying).
6. Look at the captures: one filled action per view, lavender only for selection and agents, no pills, no orange frames.

What these checks cannot show: macOS font smoothing (captures are Chromium on Linux), Safari and Firefox rendering,
and anything from live messaging, billing or provider systems (only development fixtures were used).
