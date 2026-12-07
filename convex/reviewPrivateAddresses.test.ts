/**
 * Platform review (P3-095): the check that stops website reads (Company Knowledge, setup, webhooks) from reaching
 * private addresses reads an IPv4-mapped or IPv4-compatible IPv6 address written in hex the same as the dotted form.
 */
import { describe, expect, it } from "vitest";

import { isPrivateAddress } from "./lib/setup/website";

describe("Private addresses written in IPv6 hex", () => {
  // P3-095. Before the repair: only the dotted form (::ffff:127.0.0.1) was read as IPv4; the hex form of the same
  // loopback, private or metadata address (::ffff:7f00:1, ::ffff:a9fe:a9fe) passed as public.
  it("refuses loopback, private and metadata addresses in IPv4-mapped and IPv4-compatible hex", () => {
    for (const ip of ["::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:a00:1", "::ffff:c0a8:101", "0:0:0:0:0:ffff:7f00:1", "::7f00:1"]) expect(isPrivateAddress(ip), ip).toBe(true);
  });

  it("still allows a public address, whichever way it is written", () => {
    for (const ip of ["::ffff:5db8:d822", "::ffff:93.184.216.34", "2606:4700::6810:85e5"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
});
