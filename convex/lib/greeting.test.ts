import { describe, expect, it } from "vitest";

import { greetingName, knownFirstName } from "./greeting";

describe("the name to greet by", () => {
  it("uses a real first name, however the record writes it", () => {
    for (const [name, first] of [["Dana Lee", "Dana"], ["  maria   lopez ", "maria"], ["Lopez, Maria", "Maria"], ["José Núñez", "José"], ["Mary-Ann O’Neil", "Mary-Ann"], ["Dana & Mark", "Dana"], ["李 雷", "李"], ["Na Li", "Na"], ["Guest Porter", "Guest"]]) expect(knownFirstName(name), name).toBe(first);
  });

  it("never greets a number, an address, a placeholder, a title or a company", () => {
    for (const name of ["", undefined, null, "+1 (555) 010-7070", "5550107070", "dana@example.com", "Unknown", "Unknown Caller", "New Lead", "Lead 1042", "N/A", "Customer 12", "Cleaner 3", "applicant", "Website visitor", "no name", "{first_name}", "[Name]", "Mr. Smith", "D", "Oak Street Dental LLC", "http://x.test"]) {
      expect(knownFirstName(name), String(name)).toBeNull();
      expect(greetingName(name)).toBe("there");
    }
  });

  it("greets the person a business's record names, or the business whole, never its first word", () => {
    for (const [name, greet] of [["Hill Country Stays (Kai Moreno)", "Kai"], ["Zilker Guesthouse (Omar Haddad)", "Omar"], ["Bluebird Bakery", "Bluebird Bakery"], ["Oak Hill Dental", "Oak Hill Dental"], ["Cedar & Oak Coworking", "Cedar & Oak Coworking"], ["Riverside Law Group", "Riverside Law Group"], ["Northloop Pilates", "Northloop Pilates"]]) expect(greetingName(name), name).toBe(greet);
    // Surnames that are also words for places stay people.
    for (const [name, first] of [["Maria Church", "Maria"], ["Tom Banks", "Tom"], ["Jordan Bell", "Jordan"], ["Theo & June Bergstrom", "Theo"], ["Sam Parks", "Sam"], ["Grace Law", "Grace"], ["Will House", "Will"]]) expect(greetingName(name), name).toBe(first);
  });
});
