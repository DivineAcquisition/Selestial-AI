import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { HQ_PREFIXES, roleOfPath } from "@/lib/hosts";

import { activeHqItem, ADMIN_LINK, HQ_HOME, HQ_NAV, HQ_NAV_ITEMS, navFor } from "./nav";
import { STAFF_NAV_ITEMS } from "../staff/nav";
import { ROLE_CAPABILITIES } from "../../../convex/lib/support/catalog";

const pages = path.resolve(__dirname, "../../app/(product)");
const viewer = (role: "admin" | "growth") => ({ role, capabilities: ROLE_CAPABILITIES[role] });

describe("HQ's navigation", () => {
  it("leads only to pages that exist, on HQ's own host", () => {
    for (const item of HQ_NAV_ITEMS) {
      expect(existsSync(path.join(pages, item.href, "page.tsx")), item.href).toBe(true);
      expect(roleOfPath(item.href), item.href).toBe("hq");
    }
    expect(HQ_PREFIXES.some((prefix) => HQ_HOME === prefix)).toBe(true);
    expect(roleOfPath(ADMIN_LINK.href)).toBe("admin");
  });

  it("holds the sales work alone: the admin console has none of it, as a link or a page", () => {
    for (const item of STAFF_NAV_ITEMS) expect(roleOfPath(item.href), item.href).toBe("admin");
    for (const gone of ["growth", "acquisition", "tracking"]) expect(existsSync(path.join(pages, "staff", gone)), gone).toBe(false);
  });

  it("marks the page that is open, and its parent for a page of its own", () => {
    expect(activeHqItem("/sales")?.label).toBe("Overview");
    expect(activeHqItem("/sales/contacts/abc/scope")?.label).toBe("Contacts");
    expect(activeHqItem("/sales/settings")?.label).toBe("Sales settings");
    expect(activeHqItem("/sales/settings/booking")?.label).toBe("Booking connections");
    expect(activeHqItem("/sales/unknown")).toBeNull();
    expect(activeHqItem("/releases/abc")?.label).toBe("Release notes");
    expect(activeHqItem("/releases/settings")?.label).toBe("News settings");
  });

  it("draws for the Growth role what it can open, and everything for an admin", () => {
    const labels = (role: "admin" | "growth") => navFor(viewer(role)).flatMap((group) => group.items.map((item) => item.label));
    expect(labels("admin")).toHaveLength(HQ_NAV.flatMap((group) => group.items).length);
    expect(labels("growth")).toEqual(expect.arrayContaining(["Overview", "Booked calls", "Contacts", "Inbox"]));
    for (const hidden of ["Ad tracking", "Revenue", "Partners", "Release notes", "News settings"]) expect(labels("growth")).not.toContain(hidden);
  });
});
