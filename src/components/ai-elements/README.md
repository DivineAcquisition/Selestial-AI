# AI Elements (workflow pieces)

These files started as Vercel's [AI Elements](https://elements.ai-sdk.dev) workflow components (`canvas`, `node`,
`edge`, `controls`), taken from its registry on 12 December 2026. They are Apache-2.0: see [LICENSE](LICENSE).
They are our code now, so change them here rather than pulling them again. A fresh `npx ai-elements add` would
overwrite these changes.

What we changed from the originals:

- **Top to bottom.** Steps connect top to bottom (handles at the top and bottom), not left to right.
- **Our styles.** They load React Flow's `base.css` instead of its full theme, and use our tokens and `Card`.
- **Page-friendly canvas.** Scrolling the page scrolls the page; the canvas zooms with its controls, a pinch or
  Ctrl and the wheel. Nothing can be deleted with a key.
- **Outcome edges.** `Edge.Outcome` is new: it follows the route the layout computed and labels the outcome
  ("Accepted", "No answer"). `Edge.Animated` stops moving for people who ask for reduced motion.
- **Not taken.** `connection` and `toolbar` are for editing by dragging, and `panel` for boxes over the canvas;
  they are added when needed. The open step sits beside the map instead, so it never hides a step.

React Flow itself (`@xyflow/react`) is MIT. Its attribution link stays on.
