/**
 * One look (docs/design-system/11-white-glass.md). These files are still drawn with an older one: the dark violet panel or the
 * clear violet sheet. The list only gets shorter: a file that changes over is taken off it, and no file is added.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const OLDER = /\b(VioletPanel|onViolet|onVioletQuiet)\b|import \{[^}]*\b(GLASS|PLATE)\b[^}]*\} from "@\/components\/app\/glass"/;
const STILL = [
  "src/components/app/agentic/timeline.tsx",
  "src/components/app/approvals/desk.tsx",
  "src/components/app/cleaners/person.tsx",
  "src/components/app/cleaners/shelves.tsx",
  "src/components/app/marketing/builder.tsx",
  "src/components/app/marketing/campaign-results.tsx",
  "src/components/app/marketing/execution.tsx",
  "src/components/app/marketing/home.tsx",
  "src/components/app/marketing/launch-ads/live.tsx",
  "src/components/app/marketing/meta-campaigns.tsx",
  "src/components/app/marketing/meta-card.tsx",
  "src/components/app/marketing/results.tsx",
  "src/components/app/one-answer.tsx",
  "src/components/app/prospector/activity.tsx",
  "src/components/app/prospector/campaign.tsx",
  "src/components/app/prospector/onboarding.tsx",
  "src/components/app/sales/internal-booking-screen.tsx",
  "src/components/app/sales/look.tsx",
  "src/components/app/sales/pipeline-screen.tsx",
  "src/components/app/sales/scope-calendar.tsx",
  "src/components/app/screens/care/setup.tsx",
  "src/components/app/screens/dispatch/playbook.tsx",
  "src/components/app/screens/quality/playbook.tsx",
  "src/components/app/screens/retention/playbook.tsx",
  "src/components/app/screens/sales-agent/drawer.tsx",
  "src/components/app/screens/sales-agent/home.tsx",
  "src/components/app/screens/sales-agent/playbook.tsx",
];

it("no new screen is drawn with an older look, and one that changed over is off the list", () => {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src/components", "src/app"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
  expect(files.length).toBeGreaterThan(500);
  expect(files.filter((file) => OLDER.test(readFileSync(file, "utf8"))).sort()).toEqual([...STILL].sort());
});
