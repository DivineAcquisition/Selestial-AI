import { expect, it } from "vitest";

import { inParts } from "./in-parts";

const upTo = (count: number) => Array.from({ length: count }, (_, i) => i);

it("sends every item once, in order, never more at a time than the server takes", async () => {
  const parts: number[][] = [];
  const answers = await inParts(upTo(240), 100, async (part) => (parts.push(part), part.length));
  expect(parts.map((part) => part.length)).toEqual([100, 100, 40]);
  expect(parts.flat()).toEqual(upTo(240));
  expect(answers).toEqual([100, 100, 40]);
  expect(await inParts([], 100, async () => 1)).toEqual([]);
});

it("stops at a part that fails, and says why", async () => {
  let sent = 0;
  const send = async () => {
    sent += 1;
    if (sent === 2) throw new Error("No connection");
  };
  await expect(inParts(upTo(300), 100, send)).rejects.toThrow("No connection");
  expect(sent).toBe(2);
});
