/** @vitest-environment edge-runtime */
/** Taxpayer numbers: nothing is collected without a key, and the key can be replaced without losing what it sealed. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { sealTin, taxKeyConfigured, unsealTin } from "./tax";

const KEY_A = btoa("a".repeat(32));
const KEY_B = btoa("b".repeat(32));
afterEach(() => vi.unstubAllEnvs());

describe("the taxpayer-number key", () => {
  it("seals nothing without a usable key, so collection stays closed", async () => {
    for (const value of ["", "not base64!", btoa("short")]) {
      vi.stubEnv("TAX_ID_KEY", value);
      expect(await taxKeyConfigured()).toBe(false);
      expect(await sealTin("123456789", "worker-1")).toBeNull();
    }
  });

  it("opens only for the worker it was sealed for", async () => {
    vi.stubEnv("TAX_ID_KEY", KEY_A);
    const sealed = (await sealTin("123456789", "worker-1"))!;
    expect(sealed).not.toContain("123456789");
    expect(await unsealTin(sealed, "worker-1")).toBe("123456789");
    expect(await unsealTin(sealed, "worker-2")).toBeNull();
  });

  it("while it is replaced, the previous key opens older numbers and never seals or enables collection", async () => {
    vi.stubEnv("TAX_ID_KEY", KEY_A);
    const old = (await sealTin("123456789", "worker-1"))!;
    vi.stubEnv("TAX_ID_KEY", KEY_B);
    expect(await unsealTin(old, "worker-1")).toBeNull();
    vi.stubEnv("TAX_ID_KEY_PREVIOUS", KEY_A);
    expect(await unsealTin(old, "worker-1")).toBe("123456789");
    const fresh = (await sealTin("987654321", "worker-1"))!;
    vi.stubEnv("TAX_ID_KEY_PREVIOUS", "");
    expect(await unsealTin(fresh, "worker-1")).toBe("987654321");
    vi.stubEnv("TAX_ID_KEY", "");
    vi.stubEnv("TAX_ID_KEY_PREVIOUS", KEY_A);
    expect(await taxKeyConfigured()).toBe(false);
  });
});
