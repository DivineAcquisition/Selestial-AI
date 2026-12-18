/** Recording mode's presets and frame guide (src/components/app/presenter/recording.tsx). */
import { describe, expect, it } from "vitest";

import { SCENES } from "../../../../convex/lib/presenter/scenes";
import { FRAMES, fitFrame, HIDEABLE, PRESET_ORDER, PRESETS, SCALES } from "./recording";

describe("recording presets", () => {
  it("cover every preset a scene can ask for, with known parts, sizes and frames only", () => {
    expect(new Set(PRESET_ORDER)).toEqual(new Set(Object.keys(PRESETS)));
    for (const scene of Object.values(SCENES)) expect(PRESETS[scene.preset]).toBeDefined();
    const parts = new Set(HIDEABLE.map((row) => row.key));
    for (const preset of Object.values(PRESETS)) {
      for (const part of preset.look.hide) expect(parts.has(part)).toBe(true);
      expect(SCALES).toContain(preset.look.scale);
      if (preset.look.frame) expect(FRAMES.some((row) => row.key === preset.look.frame)).toBe(true);
    }
    // Clean capture hides everything around the page; the mobile preset is the phone view.
    expect(new Set(PRESETS.clean.look.hide)).toEqual(parts);
    expect(PRESETS.mobile.look.stage).toBe("mobile");
  });

  it("offers each output size the editors use", () => {
    expect(FRAMES.map((row) => row.key)).toEqual(["1920x1080", "1080x1920", "1080x1350", "1080x1080", "2560x1440", "3840x2160"]);
  });
});

describe("the frame guide", () => {
  it("fits the output's shape inside the window, centred", () => {
    expect(fitFrame({ w: 1440, h: 900 }, { w: 1920, h: 1080 })).toEqual({ w: 1440, h: 810, x: 0, y: 45 });
    expect(fitFrame({ w: 1440, h: 900 }, { w: 1080, h: 1920 })).toEqual({ w: 506, h: 900, x: 467, y: 0 });
    expect(fitFrame({ w: 1000, h: 1000 }, { w: 1080, h: 1080 })).toEqual({ w: 1000, h: 1000, x: 0, y: 0 });
  });
});
