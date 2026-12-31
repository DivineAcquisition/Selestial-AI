#!/usr/bin/env bash
# Puts this code on a throwaway backend on this machine, with the contention test's helpers added to a copy of it.
# CEILING_LIMIT_MICROS, when set, replaces the operating limit in that copy only (to try the brief's own $50 numbers).
set -euo pipefail
case "${CONVEX_SELF_HOSTED_URL:-}" in http://127.0.0.1:*) ;; *) echo "A throwaway backend on this machine only." >&2; exit 1 ;; esac
if [ -n "${CONVEX_DEPLOY_KEY:-}${CONVEX_PROD_DEPLOY_KEY:-}" ]; then echo "Refusing: a real deploy key is set." >&2; exit 1; fi
root=$(cd "$(dirname "$0")/../.." && pwd)
copy=$(mktemp -d)
trap 'rm -rf "$copy"' EXIT
cp -r "$root/convex" "$root/billing" "$root/package.json" "$root/convex.json" "$root/tsconfig.json" "$copy/"
ln -s "$root/node_modules" "$copy/node_modules"
sed 's#"../../convex/#"./#' "$root/tests/ceiling/ceilingSandbox.ts" > "$copy/convex/ceilingSandbox.ts"
if [ -n "${CEILING_LIMIT_MICROS:-}" ]; then
  sed -i "s/^export const OPERATING_LIMIT_MICROS = .*/export const OPERATING_LIMIT_MICROS = ${CEILING_LIMIT_MICROS};/" "$copy/convex/lib/aiBudget/policy.ts"
fi
cd "$copy" && npx convex deploy --yes --typecheck disable --codegen disable
