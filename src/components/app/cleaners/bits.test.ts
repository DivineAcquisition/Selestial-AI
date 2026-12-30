import { expect, it } from "vitest";

import { steadyIndex } from "./bits";

it("gives every name a colour, the same one each time, and doesn't give a list one colour", () => {
  const names = ["Ana Ruiz", "Bea Thompson", "Jo Park", "Lena Voss", "Mia Kerr", "Rosa Mendez", "Chris Lee", "Dee Morgan", "Pulse Gym", "First Mutual", "Northwind HQ", "Harbor Clinic"];
  const at = names.map((name) => steadyIndex(name, 6));
  expect(at.every((index) => Number.isInteger(index) && index >= 0 && index < 6)).toBe(true);
  expect(at).toEqual(names.map((name) => steadyIndex(name, 6)));
  expect(new Set(at).size).toBeGreaterThanOrEqual(4);
});
