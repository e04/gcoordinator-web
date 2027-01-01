import { expect, it } from "vitest";
import { DEFAULT_EXAMPLE, EXAMPLE_OPTIONS } from "./examples";

it("includes the default example once and keeps options unique", () => {
  expect(EXAMPLE_OPTIONS).toContain(DEFAULT_EXAMPLE);
  expect(new Set(EXAMPLE_OPTIONS).size).toBe(EXAMPLE_OPTIONS.length);
});
