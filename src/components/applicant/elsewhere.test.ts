import { describe, expect, it } from "vitest";

import { changedElsewhere } from "./elsewhere";

const none = new Set<string>();

describe("changed in another window", () => {
  it("isn't said of the page's own save, however the server tidied it or ordered it", () => {
    const typed = new Set(["phone", "name", "days"]);
    expect(changedElsewhere({}, { days: ["mon"], name: "Jordan Sample", phone: "+14105550142" }, typed)).toBe(false);
    expect(changedElsewhere({ name: "Jordan", city: "Baltimore" }, { city: "Baltimore", name: "Jordan" }, none)).toBe(false);
  });
  it("is said of an answer that was added, changed or emptied somewhere else", () => {
    expect(changedElsewhere({}, { city: "Baltimore" }, new Set(["name"]))).toBe(true);
    expect(changedElsewhere({ city: "Baltimore" }, { city: "Towson" }, none)).toBe(true);
    expect(changedElsewhere({ smsConsent: true }, {}, new Set(["name"]))).toBe(true);
  });
});
