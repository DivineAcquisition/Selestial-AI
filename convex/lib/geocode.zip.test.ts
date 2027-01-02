import { describe, expect, it } from "vitest";

import { locateZip, parseZip } from "./geocode";

describe("where a ZIP code is", () => {
  it("reads the Census map service's own answer, and nothing else", () => {
    // As answered for 21230 on December 29, 2026.
    expect(parseZip({ features: [{ attributes: { ZCTA5: "21230", INTPTLAT: "+39.2681230", INTPTLON: "-076.6267164" } }] })).toEqual({ lat: 39.268123, lng: -76.6267164 });
    for (const body of [null, {}, { features: [] }, { features: [{ attributes: { INTPTLAT: "x", INTPTLON: "y" } }] }, { error: { code: 400 } }]) expect(parseZip(body)).toBeNull();
  });

  it("sends five digits only, and says null when it can't tell", async () => {
    const asked: string[] = [];
    const answer = (async (url: string) => { asked.push(new URL(url).searchParams.get("where")!); return new Response("{}", { status: 503 }); }) as unknown as typeof fetch;
    expect(await locateZip("21230-1234", answer)).toBeNull();
    expect(await locateZip("K1A 0B1' OR 1=1", answer)).toBeNull();
    expect(asked).toEqual(["ZCTA5='21230'"]);
    expect(await locateZip("21230", (async () => { throw new TypeError("down"); }) as unknown as typeof fetch)).toBeNull();
  });
});
