# Two homepage sections you can try (December 26)

**See it with your name on it** (`#what-they-see`, `src/components/marketing/seen-street.tsx`, words `SEEN` in `screens.ts`).
The visitor types their company's name and picks a color; three phones and the van change.

- The phones are the product's own screens as stills, and follow one clean through the same fictional records as the rest of the page.
- Color goes only where a company can set one today: the booking form. Cleaner and quote pages carry the name, not a color. If those pages take a company's color one day, this section can too.
- The typed name lives in the component. Nothing sends, stores or measures it, and `tests/e2e/home.mjs` checks that.
- A narrow page shows one phone at a time. Every other page they get is one press away, under "See every page they get".

**How much should it do without you?** (`#control`, `rules-dial.tsx`, words `CONTROL.slider`).
One slider over the app's four permission levels, by their real names, and one customer's text answered four ways.

- It is a native range input: finger, mouse and arrow keys all work, and the level is read out.
- It rests where a new company starts for that action. A test ties the action, its start and the $35 to the permission catalog and the Standard clean template.
- Not everything starts on Ask me first: four Client Care actions start allowed. The words here and in the FAQ say so; keep them in step with `convex/lib/permissionCatalog.ts`.
