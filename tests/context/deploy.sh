#!/usr/bin/env bash
# Puts this code on a throwaway backend on this machine, with the scale run's helpers added to a copy of it.
set -euo pipefail
case "${CONVEX_SELF_HOSTED_URL:-}" in http://127.0.0.1:*) ;; *) echo "A throwaway backend on this machine only." >&2; exit 1 ;; esac
if [ -n "${CONVEX_DEPLOY_KEY:-}${CONVEX_PROD_DEPLOY_KEY:-}" ]; then echo "Refusing: a real deploy key is set." >&2; exit 1; fi
root=$(cd "$(dirname "$0")/../.." && pwd)
copy=$(mktemp -d)
trap 'rm -rf "$copy"' EXIT
cp -r "$root/convex" "$root/billing" "$root/package.json" "$root/convex.json" "$root/tsconfig.json" "$copy/"
ln -s "$root/node_modules" "$copy/node_modules"
sed 's#"../../convex/#"./#' "$root/tests/context/contextSandbox.ts" > "$copy/convex/contextSandbox.ts"
# No clockwork: a sweep would find that these made-up connections have no credential and end them part way through the run.
printf 'import { cronJobs } from "convex/server";\n\nexport default cronJobs();\n' > "$copy/convex/crons.ts"
cd "$copy" && npx convex deploy --yes --typecheck disable --codegen disable
