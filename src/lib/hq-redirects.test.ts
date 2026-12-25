import { describe, expect, it } from "vitest";

import config from "../../next.config";
import { roleOfPath } from "./hosts";

/** The admin console's old sales addresses (bookmarks, links in emails already sent) and where each one opens now. */
describe("old sales addresses", () => {
  it("lead to the same page in HQ, and are never remembered by a browser", async () => {
    const rules = await config.redirects!();
    const to = Object.fromEntries(rules.map((rule) => [rule.source, rule.destination]));
    expect(to).toEqual({
      "/staff/growth/:path*": "/sales/:path*",
      "/staff/acquisition/settings": "/sales/settings/booking",
      "/staff/acquisition": "/sales",
      "/staff/tracking": "/sales/tracking",
    });
    for (const rule of rules) {
      expect("permanent" in rule && rule.permanent).toBe(false);
      expect(roleOfPath(rule.destination)).toBe("hq");
      expect(roleOfPath(rule.source)).toBe("admin");
    }
  });
});
