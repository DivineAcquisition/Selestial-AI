import { describe, expect, it } from "vitest";

import { parseProgressBody } from "./progress-payload";

describe("demo video progress payload", () => {
  it("reads a well-formed body", () => {
    expect(parseProgressBody(JSON.stringify({ cid: "abcd1234", intervals: [{ start: 0, end: 12 }] }))).toEqual({
      cid: "abcd1234",
      intervals: [{ start: 0, end: 12 }],
    });
  });

  it("refuses extra fields, bad ids and oversized bodies", () => {
    expect(parseProgressBody(JSON.stringify({ cid: "abcd1234", intervals: [{ start: 0, end: 12 }], tags: ["demo-video-100"] }))).toBeNull();
    expect(parseProgressBody(JSON.stringify({ cid: "{{contact.id}}", intervals: [{ start: 0, end: 12 }] }))).toBeNull();
    expect(parseProgressBody("not json")).toBeNull();
    expect(parseProgressBody("x".repeat(9000))).toBeNull();
  });
});
