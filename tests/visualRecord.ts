/**
 * Marketing's visual check: with MARKETING_SNAPSHOT_DIR set, a backend test writes what a screen's query answered
 * (from the test backend, with fake providers) so src/components/app/marketing/marketing.test.tsx can render the
 * real screen from it for a screenshot. Without the variable this does nothing.
 */
import { writeFileSync } from "node:fs";

export function recordView(name: string, value: unknown) {
  const dir = process.env.MARKETING_SNAPSHOT_DIR;
  if (dir) writeFileSync(`${dir}/${name}.json`, JSON.stringify(value, null, 2));
}
