# The Prospector agent reel

A 69-second vertical reel: the owner explains how cleaning companies can win commercial accounts, and the graphics show what Prospector does.
The last ten seconds are added after he stops: three steps to start with, and what replies look like. How it is made: [`../speaker/`](../speaker/README.md).

## The screens

`capture/app.mjs` takes the app's own screens from the visual harness, and `capture/site.mjs` takes the map from the live Prospector page.
`art/` is a copy of `public/art/buildings/`. Run both again after the interface changes.

## Rules it follows

- "Example company, sample data" (on the map, "Example, with made-up names") stays on screen with every sample record.
- Prospector does not yet track buildings going up, or know who is actively looking for a cleaner. The owner says both are on the way, so those two scenes
  are drawings, not screens, and say "Coming soon to Prospector". Replace them with real screens, and take the words off, when it does.
- 24 to 100 emails a day is his range. The app counts new businesses, so the reel says "First emails and follow-ups together".
- The end card has no trial offer: sending waits on Google's approval (docs/prospector/).
