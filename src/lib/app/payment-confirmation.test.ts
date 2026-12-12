import { describe, expect, it, vi } from "vitest";
import { paymentConfirmation } from "./payment-confirmation";

describe("card and payment submissions", () => {
  it("ignores rapid submits, then asks only for status even after a failed status check", async () => {
    const update = vi.fn();
    const submit = paymentConfirmation(update);
    const confirm = vi.fn(async () => ({}));
    const check = vi.fn().mockRejectedValueOnce(new Error("internal")).mockResolvedValueOnce({ ok: true });
    await Promise.all([submit(confirm, check), submit(confirm, check)]);
    expect(check).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith({ busy: false, checkOnly: true, problem: expect.stringContaining("Check the status") });
    await submit(confirm, check);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith({ busy: false, checkOnly: true, problem: null });
  });

  it("does not resubmit when the SDK rejects or a status check is rate limited", async () => {
    const update = vi.fn();
    const submit = paymentConfirmation(update);
    const confirm = vi.fn().mockRejectedValue(new Error("secret"));
    const check = vi.fn(async () => ({ ok: false }));
    await submit(confirm, check);
    expect(update).toHaveBeenLastCalledWith({ busy: false, checkOnly: true, problem: expect.stringContaining("Check the status") });
    await submit(confirm, check);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith({ busy: false, checkOnly: true, problem: expect.stringContaining("unavailable") });
  });

  it.each(["card_error", "validation_error"])("allows corrections after a known %s", async (type) => {
    const update = vi.fn();
    const submit = paymentConfirmation(update);
    const confirm = vi.fn().mockResolvedValueOnce({ error: { type, message: "provider diagnostics" } }).mockResolvedValueOnce({});
    const check = vi.fn(async () => null);
    await submit(confirm, check);
    expect(update).toHaveBeenLastCalledWith({ busy: false, checkOnly: false, problem: expect.not.stringContaining("provider") });
    expect(check).not.toHaveBeenCalled();
    await submit(confirm, check);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
