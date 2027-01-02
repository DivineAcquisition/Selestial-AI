import { describe, expect, it } from "vitest";

import { prefer720p } from "./tracked-video";

describe("demo video source choice", () => {
  it("uses 720p on a narrow screen, Save-Data, or a slow connection", () => {
    expect(prefer720p({ width: 390 })).toBe(true);
    expect(prefer720p({ width: 1280, saveData: true })).toBe(true);
    expect(prefer720p({ width: 1280, effectiveType: "3g" })).toBe(true);
    expect(prefer720p({ width: 1280, effectiveType: "4g" })).toBe(false);
  });
});
