import { describe, expect, it } from "vitest";
import { APPLICANTS, CLEANERS, CLIENTS, COMPANY, SERVICES, serviceOf, windowsOf } from "./dataset";

/** Juniper must hang together: every regular visit fits its cleaner, its hours and its area. */
describe("the Juniper dataset", () => {
  it("has the size the demo promises", () => {
    expect(CLIENTS).toHaveLength(30);
    expect(CLEANERS).toHaveLength(8);
    expect(APPLICANTS).toHaveLength(12);
    expect(new Set(CLIENTS.map((row) => row.kind))).toEqual(new Set(["home", "commercial", "short_term_rental"]));
  });

  it("uses only fictional contact details", () => {
    for (const row of [...CLIENTS, ...CLEANERS, ...APPLICANTS]) expect(row.phone).toMatch(/^\+1(512|737|254)55501\d\d$/);
    for (const row of CLIENTS) expect(row.email).toMatch(/@([a-z-]+\.)?example\.com$/);
    const phones = [...CLIENTS, ...CLEANERS].map((row) => row.phone);
    expect(new Set(phones).size).toBe(phones.length);
  });

  it("gives every client a visit their usual cleaner can take, inside business hours and the service area", () => {
    for (const client of CLIENTS) {
      const cleaner = CLEANERS[client.usual];
      const service = serviceOf(client);
      expect(COMPANY.serviceAreas, client.name).toContain(client.postalCode);
      expect(cleaner.areas, `${client.name} / ${cleaner.name}`).toContain(client.postalCode);
      for (const skill of service.skills) expect(cleaner.skills, `${client.name} needs ${skill}`).toContain(skill);
      const window = windowsOf(cleaner).find((row) => row.weekday === client.weekday);
      expect(window, `${cleaner.name} works on ${client.name}'s day`).toBeDefined();
      expect(client.startMinute).toBeGreaterThanOrEqual(window!.startMinute);
      expect(client.startMinute + service.minutes, client.name).toBeLessThanOrEqual(window!.endMinute);
      const hours = COMPANY.hours.find((row) => row.weekday === client.weekday)!;
      expect(hours, client.name).toBeDefined();
      expect(client.startMinute + service.minutes, client.name).toBeLessThanOrEqual(hours.endMinute);
    }
    expect(SERVICES.map((row) => row.key)).toEqual(["standard", "deep", "office", "turnover"]);
  });
});
