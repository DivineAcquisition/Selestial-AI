/**
 * Which side of a one-setting test a record was pinned to (docs/workflows/15-one-setting-tests.md): the test, and
 * "a" (what is live) or "b" (the change under test). On its own so every pin validator, the schema and the screens
 * can share it without loading anything else.
 */
import { v } from "convex/values";

export const testTagValidator = v.object({ id: v.id("workflowTests"), arm: v.union(v.literal("a"), v.literal("b")) });
export type TestTag = typeof testTagValidator.type;
export type Arm = TestTag["arm"];
