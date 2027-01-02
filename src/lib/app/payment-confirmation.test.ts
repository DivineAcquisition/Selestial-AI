import { describe, expect, it, vi } from "vitest";
import { declineWords, paymentConfirmation } from "./payment-confirmation";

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

  it("passes on a fault, never a card that was declined", async () => {
    const fault = vi.fn();
    const check = vi.fn(async () => null);
    await paymentConfirmation(vi.fn(), fault)(async () => ({ error: { type: "card_error", message: "Declined." } }), check);
    expect(fault).not.toHaveBeenCalled();
    const broken = new Error("no connection");
    await paymentConfirmation(vi.fn(), fault)(async () => { throw broken; }, check);
    await paymentConfirmation(vi.fn(), fault)(async () => ({ error: { type: "api_error", message: "private" } }), check);
    expect(fault.mock.calls.map(([error]) => (error as Error).message)).toEqual(["no connection", "api_error"]);
  });

  it.each([
    ["card_error", "Your card has insufficient funds.", "Your card has insufficient funds."],
    ["validation_error", "Your card number is incomplete.", "Check the highlighted payment details and try again."],
  ])("allows corrections after a known %s", async (type, message, shown) => {
    const update = vi.fn();
    const submit = paymentConfirmation(update);
    const confirm = vi.fn().mockResolvedValueOnce({ error: { type, message } }).mockResolvedValueOnce({});
    const check = vi.fn(async () => null);
    await submit(confirm, check);
    expect(update).toHaveBeenLastCalledWith({ busy: false, checkOnly: false, problem: shown });
    expect(check).not.toHaveBeenCalled();
    await submit(confirm, check);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("shows Stripe's decline wording, and the plain line when there is none or it carries diagnostics", () => {
    expect(declineWords("Your card was declined.")).toBe("Your card was declined.");
    expect(declineWords("Your card's security code is incorrect.")).toBe("Your card's security code is incorrect.");
    for (const bad of [undefined, "", "   ", "sk_live_abc failed", "See https://stripe.com/docs/error-codes", "x".repeat(400), "TypeError: private"]) {
      expect(declineWords(bad)).toBe("The card wasn’t accepted. Check the details or use another card.");
    }
  });
});
