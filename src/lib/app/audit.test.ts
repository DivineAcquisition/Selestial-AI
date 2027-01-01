import { expect, it } from "vitest";

import { auditCsv } from "./audit";

it("writes both clocks, and nothing a spreadsheet would run", () => {
  const csv = auditCsv([{ id: "a", at: Date.UTC(2027, 0, 5, 2, 30), who: '=HYPERLINK("x")', via: "chat", area: "Clients", what: "updated Lee, Pat" }], "America/New_York");
  expect(csv.split("\r\n")).toEqual(["Time (America/New_York),Time (UTC),Who,What they did,Part of the business,Where", `2027-01-04 21:30:00,2027-01-05T02:30:00.000Z,"'=HYPERLINK(""x"")","updated Lee, Pat",Clients,Company Chat`, ""]);
});
