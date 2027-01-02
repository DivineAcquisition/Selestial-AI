import { admit, backoff, classify, label, LIMITS, merged, type Op, summary } from "./rules";

const base = { owner: "u1", company: "c1", assignment: "a1" };
let n = 0;
function op(payload: Op["payload"], state: Op["state"] = "waiting"): Op {
  n += 1;
  return { id: `op-${n}`, ...base, payload, state, attempts: 0, lastError: null, createdAt: n, updatedAt: n };
}
const tick = (itemId: string, state: "done" | "pending" = "done") => ({ kind: "checklist" as const, itemId, state, expected: "pending" as const });
const photo = (bytes = 1000) => ({ kind: "photo" as const, photoKind: "after" as const, file: "file:///x.jpg", mime: "image/jpeg", bytes });

describe("offline queue rules", () => {
  it("replaces an older waiting tick on the same item and keeps what the phone first saw", () => {
    const first = op(tick("i1"));
    const result = admit([first], { ...base, payload: tick("i1", "pending") });
    expect(result).toEqual({ ok: true, replaces: first.id });
    expect(merged(first, { kind: "checklist", itemId: "i1", state: "pending", expected: "done" })).toMatchObject({ expected: "pending" });
  });

  it("never replaces a tick that is already on its way or confirmed", () => {
    expect(admit([op(tick("i1"), "sending")], { ...base, payload: tick("i1") })).toEqual({ ok: true, replaces: null });
    expect(admit([op(tick("i1"), "received")], { ...base, payload: tick("i1") })).toEqual({ ok: true, replaces: null });
  });

  it("bounds photos by count, size and total space", () => {
    expect(admit([], { ...base, payload: photo(LIMITS.photoBytes + 1) })).toMatchObject({ ok: false });
    const many = Array.from({ length: LIMITS.photos }, () => op(photo()));
    expect(admit(many, { ...base, payload: photo() })).toMatchObject({ ok: false });
    const big = Array.from({ length: 14 }, () => op(photo(LIMITS.photoBytes)));
    expect(admit(big, { ...base, payload: photo(LIMITS.photoBytes) })).toMatchObject({ ok: false });
    // Received photos no longer count.
    expect(admit(many.map((o) => ({ ...o, state: "received" as const })), { ...base, payload: photo() })).toEqual({ ok: true, replaces: null });
  });

  it("retries on connection trouble, and hands conflicts and refusals to the person", () => {
    expect(classify(new TypeError("Network request failed")).outcome).toBe("retry");
    expect(classify({ data: { code: "invalid", message: "Lena already marked “Sink” done. Your screen is up to date now; check it and try again." } }).outcome).toBe("conflict");
    expect(classify({ data: { code: "not_found", message: "Not found." } }).outcome).toBe("lost_access");
    expect(classify({ data: { code: "invalid", message: "You have already submitted this job." } })).toEqual({ outcome: "failed", message: "You have already submitted this job." });
  });

  it("says Received only for a confirmed op", () => {
    expect(label({ state: "waiting", lastError: null })).toBe("Waiting to send");
    expect(label({ state: "received", lastError: null })).toBe("Received");
    expect(summary([op(tick("a")), op(tick("b"), "conflict"), op(tick("c"), "received")])).toEqual({ waiting: 1, attention: 1 });
  });

  it("backs off and caps the wait", () => {
    expect(backoff(0)).toBe(5_000);
    expect(backoff(2)).toBe(45_000);
    expect(backoff(20)).toBe(600_000);
  });
});
