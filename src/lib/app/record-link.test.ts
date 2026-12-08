import { describe, expect, it } from "vitest";

import { isRecordId, openIdFrom, recordHref, RECORD_LISTS, withOpen } from "./record-link";

const ID = "k57a2b3c4d5e6f7g8h9j0k1m2n3p4q5r";

describe("shareable record links", () => {
  it("reads ?open= first, then the page's older name, and only a real record id", () => {
    expect(openIdFrom(new URLSearchParams(`open=${ID}`), "case")).toBe(ID);
    expect(openIdFrom(new URLSearchParams(`case=${ID}`), "case")).toBe(ID);
    expect(openIdFrom(new URLSearchParams(`open=${ID}&case=other12345`), "case")).toBe(ID);
    expect(openIdFrom(new URLSearchParams("open=short"), "case")).toBeNull();
    expect(openIdFrom(new URLSearchParams(`case=${ID}`))).toBeNull();
    // The shared detail sheet's values (job:, approval:, task:) are never claimed by a list.
    expect(openIdFrom(new URLSearchParams(`open=job:${ID}`), "job")).toBeNull();
    expect(isRecordId("../etc")).toBe(false);
    expect(isRecordId(`${ID}<script>`)).toBe(false);
  });

  it("opens and closes in the address, keeping everything else and dropping the older name", () => {
    expect(withOpen("q=marcus&status=open", ID)).toBe(`q=marcus&status=open&open=${ID}`);
    expect(withOpen(`case=${ID}&stage=open`, ID, { legacy: "case" })).toBe(`stage=open&open=${ID}`);
    expect(withOpen(`q=x&open=${ID}`, null)).toBe("q=x");
    // Closing never removes the shared sheet's own value.
    expect(withOpen(`open=job:${ID}`, null)).toBe(`open=job%3A${ID}`);
    // A panel's own section goes with the record it was open on.
    expect(withOpen(`open=${ID}&section=pay`, "other0000000000", { panelKeys: ["section"] })).toBe("open=other0000000000");
    expect(withOpen(`open=${ID}&section=pay`, ID, { panelKeys: ["section"] })).toBe(`open=${ID}&section=pay`);
    expect(withOpen(`open=${ID}&tab=billing`, null, { panelKeys: ["tab"] })).toBe("");
  });

  it("gives each record kind one address on its list page", () => {
    expect(recordHref("qualityCase", ID)).toBe(`/app/agents/quality/cases?open=${ID}`);
    expect(recordHref("careRequest", ID)).toBe(`/app/agents/customer-care/requests?open=${ID}`);
    expect(recordHref("opportunity", ID)).toBe(`/app/agents/sales/pipeline?open=${ID}`);
    expect(recordHref("job", ID)).toBe(`/app/agents/dispatch/dispatch-board?open=${ID}`);
    expect(recordHref("client", ID)).toBe(`/app/clients?open=${ID}`);
    expect(recordHref("cleaner", ID)).toBe(`/app/cleaners?open=${ID}`);
    expect(new Set(Object.values(RECORD_LISTS)).size).toBe(Object.keys(RECORD_LISTS).length);
  });
});
