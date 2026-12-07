import { describe, expect, it } from "vitest";

import { parseReferral, referralFromCookieHeader, serializeReferral, withToken } from "./referral";

const a = "a".repeat(36);
const b = "b".repeat(36);

describe("referral cookie", () => {
  it("keeps valid tokens, newest last, at most five", () => {
    expect(parseReferral(`${a}.junk.${b}`)).toEqual([a, b]);
    const many = Array.from({ length: 7 }, (_, i) => String(i).repeat(36));
    expect(parseReferral(many.join("."))).toHaveLength(5);
    expect(withToken([a, b], a)).toEqual([b, a]);
    expect(withToken([a], "<script>")).toEqual([a]);
    expect(serializeReferral([a, b])).toBe(`${a}.${b}`);
  });
  it("reads the cookie header", () => {
    expect(referralFromCookieHeader(`x=1; selestial_ref=${a}; y=2`)).toEqual([a]);
    expect(referralFromCookieHeader(null)).toEqual([]);
  });
});
