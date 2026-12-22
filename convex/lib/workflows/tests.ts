/**
 * One-setting tests at the moment a record is pinned (docs/workflows/15-one-setting-tests.md). While the Owner runs a
 * test on a workflow, each new record (a lost place, a quote, an applicant, a complaint, a former customer) is
 * assigned to "a" (what is live) or "b" (live with one setting changed) by a stable hash of the test and the record,
 * so the same record always lands on the same side, and the side is pinned with the rule. A record is pinned once,
 * so it is in one test, on one side, for good. Nothing here decides whether a workflow runs: callers ask that first
 * (Workflows on, not paused, a revision live), and only then is a test applied.
 *
 * Pure, and safe to load in the browser.
 */
import type { Doc } from "../../_generated/dataModel";
import type { WorkflowKey } from "./schema";
import type { Arm, TestTag } from "./testTag";

/**
 * FNV-1a, 32 bits, then MurmurHash3's finalizer: stable across deployments and runtimes, which Math.random and object
 * order are not. The finalizer matters: FNV-1a's lowest bit is only the parity of the characters, so on its own it
 * would split every test's records the same way.
 */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The side a record is on in a test: half and half, the same answer every time. */
export function armFor(testId: string, recordKey: string): Arm {
  return hash(`${testId}:${recordKey}`) % 2 === 0 ? "a" : "b";
}

type Company = Pick<Doc<"companies">, "workflowTests">;

/** The test running on this workflow against this revision, if there is one. */
export function runningTest(company: Company, key: WorkflowKey, revision: number) {
  return (company.workflowTests ?? []).find((row) => row.key === key && row.revision === revision) ?? null;
}

/**
 * The rule a new record follows: the live one for "a", the changed one for "b", each tagged with the test. With no
 * test, no record key, or a test against another revision, the live rule unchanged.
 */
export function applyTest<R extends { revision: number }>(company: Company, key: WorkflowKey, live: R, recordKey: string | undefined): R & { test?: TestTag } {
  if (!recordKey) return live;
  const entry = runningTest(company, key, live.revision);
  if (!entry) return live;
  const arm = armFor(entry.testId, recordKey);
  const test = { id: entry.testId, arm };
  if (arm === "a") return { ...live, test };
  return { ...(JSON.parse(entry.rule) as Omit<R, "revision">), revision: live.revision, test } as R & { test: TestTag };
}
