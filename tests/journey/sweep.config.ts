/**
 * Every page, and every button (./every-page.sweep.ts, ./every-button.sweep.ts): a look over the whole app that takes from ten
 * minutes to half an hour and needs a person to read what it found, so it is run by hand and not with the journeys.
 *
 *   npx vitest run --config tests/journey/sweep.config.ts tests/journey/every-page.sweep.ts
 */
import { defineConfig } from "vitest/config";

import journeys from "./vitest.config";

export default defineConfig({ ...journeys, test: { ...journeys.test, include: ["tests/journey/**/*.sweep.ts"] } });
