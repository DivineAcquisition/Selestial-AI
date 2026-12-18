# Releases: what goes where

| Change | Production | Sandbox | Demo |
| --- | --- | --- | --- |
| Merged to `main` | Through the release gate, as today | Deploy by hand when you want it | Only when promoted |
| Unreleased branch | Never | Deploy that branch by hand | Never |
| Demo-only fixes | — | — | Through `main`, then promoted |

## Promoting the demo (by hand)

The demo shows what customers can buy. It moves only when a Founder promotes it:

1. Pick a commit on `main` that is live in production.
2. Point `release/demo` at it: `git push origin <commit>:release/demo` (or a pull request into `release/demo`).
3. The "Demo backend" workflow deploys the demo backend from that commit with the demo's own key
   (`.github/workflows/demo-backend.yml`). Check that its run passed.
4. The `selestial-demo` project builds `release/demo`. Check Readiness and Health, and play each scene once.
5. Reset any presenter workspaces whose dataset is out of date (Access › Reset workspace).

Never point `release/demo` at a commit that is not in production: the demo must not advertise unreleased work.

## Feature flags

There is no general flag service. An agent's release state is its `built` flag in `convex/lib/departments.ts`, read by
the billing catalog (`agentReleased`), the navigation and the public pages. The internal environments' flags are their
backend settings (`00-overview.md`). Nothing in the browser can turn a feature on.
