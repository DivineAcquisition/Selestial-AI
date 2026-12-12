import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";

import { cleanBody } from "./draft";

describe("cleanBody", () => {
  test("keeps an object body and drops anything else", () => {
    expect(cleanBody({ notes: "Gate code 1234" })).toEqual({ notes: "Gate code 1234" });
    expect(cleanBody(null)).toEqual({});
    expect(cleanBody(["a"])).toEqual({});
  });

  test("a body too large to save is refused in words the screen shows", () => {
    let caught: unknown = null;
    try {
      cleanBody({ notes: "x".repeat(70_000) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConvexError);
    expect((caught as ConvexError<{ code: string; message: string }>).data).toEqual({ code: "invalid", message: "This draft is too large to save. Remove some sites or notes." });
  });
});
