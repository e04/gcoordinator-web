import { expect, it } from "vitest";
import { parseGCode } from "./parser";

it("keeps source line numbers across travel, retraction, and a relative Z hop", () => {
  const path = parseGCode(`M83
G0 X3 Y4
G1 X5 E.2
G91
G1 E-1
G0 Z1
G0 X2 Y-1
G0 Z-1
G1 E1
G90
M83
G1 Y6 E.2`);
  expect([...path.lines]).toEqual([2, 11]);
  expect([...path.positions]).toEqual([3, 4, 0, 5, 4, 0, 7, 3, 0, 7, 6, 0]);
});

it("ignores lookalike commands, comments and stationary extrusion", () => {
  const path = parseGCode(
    "G10 X8 E5\nG11 X2\nG1 E3\nG01X4 (Y5) ; E8\ng1y.5e4 ;Z9",
  );
  expect([...path.positions]).toEqual([4, 0, 0, 4, 0.5, 0]);
  expect([...path.lines]).toEqual([4]);
});

it("tracks absolute extrusion, retractions and resets", () => {
  const path = parseGCode(
    "M82\nG1 X1 E2\nG1 X2 E2\nG1 X3 E1\nG92 E0\nG1 X4 E.5",
  );
  expect([...path.lines]).toEqual([1, 5]);
});

it("handles relative coordinates and zero extrusion", () => {
  const path = parseGCode("G91\nG1 X1 E0\nG1 X1 E-1\nG1 X1 E1");
  expect([...path.positions]).toEqual([2, 0, 0, 3, 0, 0]);
});

it("returns empty buffers for empty input", () => {
  expect(parseGCode("").positions).toHaveLength(0);
});

it("keeps physical XYZ across G92, relative motion and extrusion resets", () => {
  const path = parseGCode(
    "G0 X100 Y50 Z3\nG92 X0 Y10 Z0 E5\nG1 X10 E6\nG91\nG1 Y2 E1\nG90\nG92 E0\nG1 Y11 Z1 E1",
  );
  expect([...path.lines]).toEqual([2, 4, 7]);
  expect([...path.positions]).toEqual([
    100, 50, 3, 110, 50, 3, 110, 50, 3, 110, 52, 3, 110, 52, 3, 110, 51, 4,
  ]);
});

it("uses file lines for spaced, compact and numbered commands", () => {
  const path = parseGCode(
    "; 日本語\r\nN10 g 00 X 4 Y +.5\r\nn20g01x 10 (X8) e 1*7\nG1 X2.3.4 E2\nG999 X5\nG1 X12 E2",
  );
  expect([...path.lines]).toEqual([2, 5]);
  expect([...path.warningLines]).toEqual([3, 4]);
  expect([...path.positions]).toEqual([
    4, 0.5, 0, 10, 0.5, 0, 10, 0.5, 0, 12, 0.5, 0,
  ]);
});

it.each(["G2 X10 I5", "G2 X10 R5", "G3 X10 J0 I5", "G3 X10 R5"])(
  "interpolates %s, including Z and the next move",
  (arc) => {
    const path = parseGCode(`M83\n${arc} Z2 E1\nG1 X12 E1`);
    expect(path.lines.length).toBeGreaterThan(10);
    expect(path.lines.slice(0, -1).every((line) => line === 1)).toBe(true);
    const y = path.positions.filter((_, i) => i % 3 === 1);
    expect(arc.startsWith("G2") ? Math.max(...y) : Math.min(...y)).toBe(
      arc.startsWith("G2") ? 5 : -5,
    );
    expect([...path.positions.slice(-9)]).toEqual([
      10, 0, 2, 10, 0, 2, 12, 0, 2,
    ]);
  },
);

it("handles full circles, negative radii and non-printing arcs", () => {
  const circle = parseGCode("G0 X5\nG3 I-5 E1");
  expect([...circle.positions.slice(-3)]).toEqual([5, 0, 0]);
  expect(Math.min(...circle.positions)).toBe(-5);
  const long = parseGCode("G3 X4 R-5 E1");
  expect(long.lines.length).toBeGreaterThan(
    parseGCode("G3 X4 R5 E1").lines.length,
  );
  const path = parseGCode("G2 X10 R5\nG3 X30 R1 E3\nG1 X12 E1");
  expect([...path.warningLines]).toEqual([1]);
  expect([...path.positions]).toEqual([10, 0, 0, 12, 0, 0]);
});

it("does not project arcs from unsupported planes onto XY", () => {
  const path = parseGCode("G18\nG2 X10 R5 E1\nG17\nG2 X10 R5 E1");
  expect([...path.warningLines]).toEqual([0, 1]);
  expect([...new Set(path.lines)]).toEqual([3]);
});

it("computes drop/overhang risk per extruding segment", () => {
  const settings = {
    nozzleDiameter: 1.0,
    layerHeight: 0.5,
    extrusionMultiplier: 1.0,
  };
  const path = parseGCode(
    [
      "M83",
      "G0 X0 Y0 Z0.5",
      "G1 X20 Y0 Z0.5 E1", // layer 1 on bed -> safe
      "G0 X0 Y0 Z1.0",
      "G1 X20 Y0 Z1.0 E1", // directly above layer 1 -> safe
      "G0 X0 Y0.85 Z1.5",
      "G1 X20 Y0.85 Z1.5 E1", // moderate overhang -> caution (~0.5)
      "G0 X0 Y3.0 Z2.0",
      "G1 X20 Y3.0 Z2.0 E1", // completely unsupported -> high risk (1.0)
    ].join("\n"),
    true,
    settings,
  );
  expect(path.risks).toHaveLength(4);
  expect(path.risks[0]).toBe(0);
  expect(path.risks[1]).toBe(0);
  expect(path.risks[2]).toBeGreaterThan(0.4);
  expect(path.risks[2]).toBeLessThan(0.6);
  expect(path.risks[3]).toBe(1);
});
