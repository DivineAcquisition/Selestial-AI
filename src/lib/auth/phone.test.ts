import { describe, expect, it } from "vitest";

import { phoneProblemOf } from "./errors";
import { asksPhone, onlyPhoneLeft, phoneRequired, phoneToSend, phoneToShow } from "./phone";

describe("the mobile number on sign-up", () => {
  it("takes a US number however it is written", () => {
    for (const typed of ["5125550123", "(512) 555-0123", "512.555.0123", " 1 512 555 0123 ", "+1 (512) 555-0123"]) expect(phoneToSend(typed), typed).toBe("+15125550123");
  });

  it("takes another country's number only with its code", () => {
    expect(phoneToSend("+44 20 7946 0958")).toBe("+442079460958");
    expect(phoneToSend("442079460958")).toBeNull();
  });

  it("refuses what can't be a number, and never drops an extension quietly", () => {
    for (const typed of ["", "555-0123", "0125550123", "512 055 0123", "+1 512 555", "512 555 0123 ext 4", "call me"]) expect(phoneToSend(typed), typed).toBeNull();
  });

  it("shows a US number the way people write it", () => {
    expect(phoneToShow("+15125550123")).toBe("(512) 555-0123");
    expect(phoneToShow("+442079460958")).toBe("+442079460958");
  });

  it("asks for the phone last: only when nothing else is missing or unconfirmed", () => {
    expect(onlyPhoneLeft({ missingFields: ["phone_number"], unverifiedFields: [] })).toBe(true);
    expect(onlyPhoneLeft({ missingFields: [], unverifiedFields: ["phone_number"] })).toBe(true);
    expect(onlyPhoneLeft({ missingFields: ["phone_number"], unverifiedFields: ["email_address"] })).toBe(false);
    expect(onlyPhoneLeft({ missingFields: ["phone_number", "legal_accepted"] })).toBe(false);
    expect(onlyPhoneLeft({ missingFields: [], unverifiedFields: [] })).toBe(false);
    expect(onlyPhoneLeft(null)).toBe(false);
  });

  it("follows the sign-in service's own setting", () => {
    expect(phoneRequired({ attributes: { phone_number: { enabled: true, required: true } } })).toBe(true);
    expect(phoneRequired({ attributes: { phone_number: { enabled: true, required: false } } })).toBe(false);
    expect(phoneRequired(null)).toBe(false);
    expect(asksPhone({ requiredFields: ["email_address", "phone_number"] })).toBe(true);
    expect(asksPhone({ requiredFields: ["email_address"] })).toBe(false);
  });

  it("says what is wrong with the number, not with the email", () => {
    expect(phoneProblemOf({ errors: [{ code: "form_identifier_exists" }] })).toMatchObject({ field: "phone", kind: "exists" });
    expect(phoneProblemOf({ errors: [{ code: "form_code_incorrect" }] }).message).toContain("newest text");
    expect(phoneProblemOf({ status: 429 }).kind).toBe("rate");
  });
});
