import { describe, expect, it } from "vitest";

import { bookingTerms } from "../../../convex/lib/booking/agreement";
import { SCHEDULES } from "../../../convex/lib/services/spec";
import { CADENCE_LABELS } from "./clients";

describe("every schedule a service can have has words", () => {
  it.each(SCHEDULES)("%s has a label on the Clients screens", (schedule) => {
    expect(CADENCE_LABELS[schedule]).toBeTruthy();
  });

  it.each(SCHEDULES)("an agreement for a booking on %s never says it is one time", (schedule) => {
    expect(bookingTerms({ companyName: "Alpha Cleaning", timezone: "America/New_York", schedule }).frequency).not.toBe("One time");
  });

  it("a single booking's agreement says one time", () => {
    expect(bookingTerms({ companyName: "Alpha Cleaning", timezone: "America/New_York" }).frequency).toBe("One time");
  });
});
