import { describe, expect, it } from "vitest";

import { contactTags, hasBookingTag, increasedFieldPayload, matchDemoVideoFields, numericFieldValue, readContactPayload, tagsToAdd } from "./model";

describe("demo video GoHighLevel mapping", () => {
  it("matches the two contact fields by name", () => {
    const matched = matchDemoVideoFields([
      { id: "f1", name: "Demo Video Seconds Watched" },
      { id: "f2", name: "Demo Video Max Percent" },
    ]);
    expect(matched).toEqual({ ids: { seconds: "f1", percent: "f2" }, missing: [] });
    expect(matchDemoVideoFields([]).missing).toEqual(["Demo Video Seconds Watched", "Demo Video Max Percent"]);
  });

  it("requires a booking tag and only adds missing milestone tags", () => {
    expect(hasBookingTag(["selestial-saas", "demo-booked"])).toBe(true);
    expect(hasBookingTag(["demo-attended"])).toBe(true);
    expect(hasBookingTag(["selestial-saas"])).toBe(false);
    expect(tagsToAdd(50, ["demo-booked"])).toEqual(["demo-video-25", "demo-video-50"]);
    expect(tagsToAdd(50, ["demo-video-25", "demo-video-50"])).toEqual([]);
    expect(tagsToAdd(80, ["demo-video-25"])).toEqual(["demo-video-50", "demo-video-75"]);
  });

  it("reads a contact payload and never writes a lower field value", () => {
    const contact = readContactPayload({ contact: { id: "abcd1234", locationId: "lD4QK8YDVqL9cLDI2xKI", tags: ["demo-booked"], customFields: [{ id: "f1", value: "40" }] } });
    expect(contact?.id).toBe("abcd1234");
    expect(contactTags(contact!)).toEqual(["demo-booked"]);
    expect(numericFieldValue(contact!.customFields, "f1")).toBe(40);
    expect(
      increasedFieldPayload({
        seconds: 30,
        percent: 10,
        ids: { seconds: "f1", percent: "f2" },
        existingSeconds: 40,
        existingPercent: 20,
      }),
    ).toEqual([]);
    expect(
      increasedFieldPayload({
        seconds: 50,
        percent: 22,
        ids: { seconds: "f1", percent: "f2" },
        existingSeconds: 40,
        existingPercent: 20,
      }),
    ).toEqual([
      { id: "f1", field_value: "50", fieldValue: "50" },
      { id: "f2", field_value: "22", fieldValue: "22" },
    ]);
  });
});
