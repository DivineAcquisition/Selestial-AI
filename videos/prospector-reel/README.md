# The Prospector agent reel

A 67-second vertical reel: the owner explains how cleaning companies can win commercial accounts, and the graphics show what Prospector does.
The last ten seconds are added after he stops: three steps to start with, and what replies look like. How it is made: [`../speaker/`](../speaker/README.md).

## The screens

`capture/app.mjs` takes the app's own screens from the visual harness, and `capture/site.mjs` takes the map from the live Prospector page.
`art/` is a copy of `public/art/buildings/`. Run both again after the interface changes.

## Rules it follows

- "Example company, sample data" (on the map, "Example, with made-up names") stays on screen with every sample record.
- New buildings and people looking for a cleaner are what its watches find (docs/prospector/07-watches.md): "Just opened" and "Out for bid" are the
  Spotted screen's own rows. Watches are off until the Owner turns one on, and a person decides about each find.
- 24 to 100 emails a day is his range. The app counts new businesses, so the reel says "First emails and follow-ups together".
- The end card has no trial offer: sending waits on Google's approval (docs/prospector/).

## The second cut

`plan.json` takes out the pauses, and `../speaker/smooth.py` hides the joins. `film.js`, `words.js` and `score.py` keep the first cut's times, and
`retime.js` says where each now falls, so the graphics still land on his words.
