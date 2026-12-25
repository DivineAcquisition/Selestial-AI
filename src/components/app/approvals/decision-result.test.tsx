import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { approvedResult, DecisionResults, refusedResult } from "@/components/app/approvals/decision-result";

const decision = { id: "approval_1", title: "Choose a replacement cleaner", agentName: "Dispatch" };

describe("what came of a decision", () => {
  it("does not call an approval done before the server says it was carried out", () => {
    expect(approvedResult(decision, null)).toMatchObject({ tone: "pending" });
    expect(approvedResult(decision, null).words).toMatch(/go-ahead/);
    expect(approvedResult(decision, { ok: true, detail: "Offered the visit to Ana Silva." })).toMatchObject({ tone: "done", words: "Offered the visit to Ana Silva." });
  });

  it("says an approval that could not be carried out", () => {
    const result = approvedResult(decision, { ok: false, detail: "Ana Silva is no longer free." });
    expect(result.tone).toBe("failed");
    expect(result.words).toBe("Approved, but it was not carried out: Ana Silva is no longer free.");
  });

  it("explains a stale decision, and passes other refusals on as written", () => {
    expect(refusedResult(decision, "This was already approved.").words).toMatch(/already approved before your decision, so yours changed nothing/);
    expect(refusedResult(decision, "Only the Owner can approve this.").words).toBe("Only the Owner can approve this.");
  });

  it("leaves a refusal to its own card while that card is still there", () => {
    const results = [refusedResult(decision, "This was already expired.")];
    const html = (shown: string[]) => renderToStaticMarkup(<DecisionResults results={results} shown={new Set(shown)} onDismiss={() => undefined} />);
    expect(html(["approval_1"])).not.toContain("data-decision-result=");
    expect(html([])).toContain('data-decision-result="failed"');
  });
});
