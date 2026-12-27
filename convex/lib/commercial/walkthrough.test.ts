import { describe, expect, it } from "vitest";

import { checkSuggestions, saysNumber, withoutCodes, type RawSuggestion } from "./walkthrough";

const NOTES = "Two floors, about 9,500 sq ft to clean. Manager says a dozen bins. Later: 14 bins by the dock.\nClient buys the paper.";
const notes = (key: string, value: string, quote: string): RawSuggestion => ({ key, value, source: "notes", quote, photo: null });
const photo = (key: string, value: string, n = 1): RawSuggestion => ({ key, value, source: "photo", quote: null, photo: n });
const keys = (raw: RawSuggestion[], photos = 2) => checkSuggestions(raw, NOTES, photos).kept.map((row) => [row.key, row.value]);

describe("what AI may suggest from a walkthrough", () => {
  it("keeps what the notes say, word for word", () => {
    expect(keys([notes("cleanableArea", "9500", "about 9,500 sq ft to clean"), notes("consumables", "The client does", "Client buys the paper")])).toEqual([["cleanableArea", 9_500], ["consumables", "The client does"]]);
  });

  it("drops a quote that isn't there, a number the quote doesn't say, and questions it wasn't asked", () => {
    const raw = [notes("cleanableArea", "9500", "9,500 square feet total"), notes("cleanableArea", "12000", "about 9,500 sq ft to clean"), notes("wage", "20", "a dozen bins"), notes("consumables", "Somebody", "Client buys the paper"), notes("offices", "-2", "Two floors")];
    expect(checkSuggestions(raw, NOTES, 0)).toEqual({ kept: [], dropped: 5 });
  });

  it("never takes a size from a photo, and counts from photos only what can be seen", () => {
    expect(keys([photo("cleanableArea", "4000"), photo("grossArea", "8000"), photo("offices", "6"), photo("fixtures", "5"), photo("trash", "3", 9), photo("fixtures", "2.5")])).toEqual([["fixtures", 5]]);
  });

  it("shows both answers when the notes disagree", () => {
    const { kept } = checkSuggestions([notes("trash", "12", "a dozen bins"), notes("trash", "14", "14 bins by the dock"), notes("trash", "14", "14 bins by the dock")], NOTES, 0);
    expect(kept.map((row) => [row.value, row.conflict])).toEqual([[12, true], [14, true]]);
  });

  it("reads numbers the way people write them", () => {
    expect([saysNumber("9.5k feet", 9_500), saysNumber("eight stalls", 8), saysNumber("18 stalls", 8), saysNumber("1,200", 200)]).toEqual([true, true, false, false]);
  });

  it("takes door and alarm codes out", () => {
    const clean = withoutCodes("Door code is 4411#. Alarm: 90 21 7, lockbox 5520. 12 restrooms, suite 400.");
    expect(clean).not.toMatch(/4411|90 21|5520/);
    expect(clean).toMatch(/12 restrooms, suite 400/);
  });
});
