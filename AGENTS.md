<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Protected main branch and pull requests

- `main` is protected for everyone. Never push directly to `main`, and never force-push or delete it.
- Always work on a new branch started from the latest `main`, commit there, and push that branch.
- Open a pull request with `gh pr create --base main`, then run `gh pr merge --auto --merge` to enable auto-merge with a merge commit. GitHub merges it once **Pull request readiness** and **Vercel – selestial-ai** pass. Don't enable auto-merge until the change is ready.
- If CI or Vercel fails, fix the problem and push to the same branch.
- Merged head branches are deleted automatically on GitHub. After merging, switch to an up-to-date `main` before starting new work.
