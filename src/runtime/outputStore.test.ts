import { expect, it, vi } from "vitest";
import {
  clearOutput,
  getSnapshot,
  setRunResult,
  setSelectedLine,
  subscribe,
} from "./outputStore";

it("publishes output atomically and clears old errors and selection", () => {
  clearOutput("previous error");
  setSelectedLine(3);
  const listener = vi.fn();
  const unsubscribe = subscribe(listener);
  setRunResult({ gcode: "G1", stdout: "ok" });
  unsubscribe();
  expect(listener).toHaveBeenCalledOnce();
  expect(getSnapshot()).toEqual({
    gcode: "G1",
    stdout: "ok",
    selectedLine: null,
    error: null,
  });
});
