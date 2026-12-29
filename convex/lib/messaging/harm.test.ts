import { describe, expect, it } from "vitest";

import { readByRule } from "../clientCare/read";
import { readText } from "../retention/continuity";
import { harmIn } from "./harm";

const read = (text: string) => readByRule(text, Date.UTC(2026, 11, 1, 16), "America/Chicago");

describe("damage, loss and harm in everyday words", () => {
  it.each([
    "Your crew scratched the counter",
    "They dented the fridge",
    "The cleaner cracked my sink",
    "Your cleaner chipped the tile",
    "She ruined my table",
    "My rug is stained with bleach",
    "The cleaner spilled bleach on the carpet",
    "There\u2019s a scratch on my floor from the vacuum",
    "My lamp is in pieces",
    "My necklace is missing after the clean",
    "I can't find my wedding ring since you came",
    "They let the dog out",
    "The cleaner fell on the stairs",
    "You guys lost my key",
    "Our couch got ripped",
    "Hey your guys knocked over a vase",
    "The ladies ripped our curtain",
    "Someone scratched my car during the clean",
  ])("is a serious concern for a person: \"%s\"", (text) => {
    expect(harmIn(text)).not.toBeNull();
    expect(readText(text).serious).toBe(true);
    const { intents, serious } = read(text);
    expect(serious).not.toBeNull();
    expect(intents.map((intent) => intent.category)).toContain("complaint");
    expect(intents.map((intent) => intent.category)).not.toContain("preference");
  });

  it.each([
    "Can you get a wine stain out of the rug?",
    "The tile in my shower is already cracked, please be careful",
    "They never scratched anything, great job",
    "Can you let the dog out when you get there?",
    "Please don't use bleach on the counters",
    "Could you remove the scratches on our table?",
    "My dog scratched the door last year",
    "My invoice is missing",
    "I lost my key, can you use the lockbox",
    "Please dust the watch case and the ring dish",
    "You guys ripped through that clean, amazing",
    "My phone number is missing on the invoice",
    "He took the day off so I'm home",
    "The kids spilled juice, can you mop?",
  ])("raises no alarm for \"%s\"", (text) => {
    expect(harmIn(text)).toBeNull();
    expect(read(text).serious).toBeNull();
  });
});
