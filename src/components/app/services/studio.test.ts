import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useQuery: () => undefined }));
const { withJob } = await import("./studio");

describe("example jobs side by side in Pricing Studio", () => {
  it("gives each job added its own number, after a comparison, a removal or two presses at once", () => {
    // "Live vs draft" leaves jobs 1 and 2. The next one added was number 2 as well, and the two cards were mixed up.
    let jobs = withJob([{ key: 1, label: "Live v1" }, { key: 2, label: "Draft" }], { label: "Job C" });
    expect(jobs.map((job) => job.key)).toEqual([1, 2, 3]);
    jobs = withJob(jobs.filter((job) => job.key !== 2), { label: "Job C" });
    jobs = withJob(jobs, { label: "Job D" });
    expect(new Set(jobs.map((job) => job.key)).size).toBe(4);
    expect(withJob(jobs, { label: "One too many" })).toHaveLength(4);
  });
});
