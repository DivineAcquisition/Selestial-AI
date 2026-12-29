# Live Jobs detail: design review

Three working options for what opens when a dispatcher selects a job on Dispatch › Live Jobs: **A** a booking sheet, **B** a
docked inspector, **C** an expandable timeline. It is a review, not the product: nothing under `src` imports it, no route
serves it, and once one option is chosen this folder goes.

```sh
node tests/visual/live-review/bundle.mjs /tmp/live-jobs-review.html          # one offline file, then open it in a browser
node tests/visual/live-review/check.mjs /tmp/live-jobs-review.html /tmp/shots # presses everything, and takes the pictures
```

- **Real:** the app frame, cards, filters, map code, shared-address chooser, arrival actions, the four detail sections, `Sheet`,
  buttons, type and theme. `bundle.mjs` reads them from `src` and adds an export line in the bundle only.
- **Stood in for:** Convex, Next.js, Google Maps and the full visit record (`mocks/`). The town, people, times and photos are
  invented (`data.ts`). An action says what it would have done; nothing is saved or sent, and the page makes no request.
- **Frames:** `?frame=a|b|c` opens one option alone. Add `&job=`, `&view=board`, `&role=office`, `&dark=1`, `&expanded=1` or `&updated=1`.
