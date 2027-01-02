# Selestial design system

The signed-in workspace's look, written down once. It is implemented in `src/app/globals.css` (tokens, the operator
scope, the type utilities) and the shared components in `src/components/ui/`. Public pages never carry the
`data-app-text` mark. Selestial's own (the main site, docs, partners, sign-in) take Violet Glass through
`data-site-glass`; booking pages, forms and portals in a customer's brand don't, so they are unchanged.

| File | What it covers |
|---|---|
| [01-foundations.md](01-foundations.md) | Principles, colour roles, typography, spacing and density, radius, elevation, motion |
| [02-components-and-layout.md](02-components-and-layout.md) | Buttons, fields, menus, chips and badges, cards and panels, page headers, the shell, the Inbox |
| [03-agentic-accessibility-qa.md](03-agentic-accessibility-qa.md) | How agent work is shown, accessibility rules and measurements, the QA checklist |
| [04-violet-glass.md](04-violet-glass.md) | The workspace's material (December 24): where the glass is, its tokens, contrast, and how to turn it off. Where it differs from 01 and 02 (corners, trays, badges, the main action), it wins inside the shell |
| [05-workforce.md](05-workforce.md) | How the AI team is shown: what a screen may say, routes and their data, coverage, gaps, and how to turn it off |
| [06-threads.md](06-threads.md) | The agents' lines: Selestial's own drawings, what each one shows, and the rules for a new one |
| [11-white-glass.md](11-white-glass.md) | **The one look of the app, since January 1, 2027.** Its four rules, the one part to use for each thing, and the areas that keep their own way of working. It wins over every file above |
| [12-agent-pages.md](12-agent-pages.md) | The one Home and the one Playbook every agent has: what is on them, and in which order |
| [progress.md](progress.md) | The working record of the December 15 transformation: stages, decisions, checks |
