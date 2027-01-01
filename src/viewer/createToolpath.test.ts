import { expect, it } from "vitest";
import { createToolpath } from "./createToolpath";

it("changes only draw groups, including first line, travel and deselection", () => {
  const path = createToolpath("M83\nG1 X1 E1\nG0 Y2\nG1 X3 E1");
  const geometry = path.mesh.geometry;
  const position = geometry.getAttribute("position");
  const groups = () =>
    geometry.groups.map((g) => [g.start, g.count, g.materialIndex]);
  path.select(1);
  expect(groups()).toEqual([
    [0, 2, 1],
    [2, 2, 2],
  ]);
  path.select(2);
  expect(groups()).toEqual([
    [0, 2, 0],
    [2, 2, 2],
  ]);
  path.select(3);
  expect(groups()).toEqual([
    [0, 2, 0],
    [2, 2, 1],
  ]);
  path.select(null);
  expect(groups()).toEqual([[0, 4, 0]]);
  expect(path.mesh.geometry.getAttribute("position")).toBe(position);
  path.dispose();
});

const settings = {
  nozzleDiameter: 0.8,
  layerHeight: 0.5,
  extrusionMultiplier: 1.5,
};

it("places the bead below nozzle Z with the configured width and height", () => {
  const path = createToolpath("G0 Z0.5\nG1 X10 E1", settings);
  const geometry = path.mesh.geometry;
  geometry.computeBoundingBox();
  expect(geometry.boundingBox?.max.y).toBeCloseTo(0.6);
  expect(geometry.boundingBox?.min.y).toBeCloseTo(-0.6);
  expect(geometry.boundingBox?.min.z).toBeCloseTo(0);
  expect(geometry.boundingBox?.max.z).toBeCloseTo(0.5);
  path.dispose();
});

it("separates travel gaps and selects only the requested bead segment", () => {
  const path = createToolpath(
    "M83\nG1 X1 E1\nG1 X2 E1\nG0 X20\nG1 X21 E1",
    settings,
  );
  const geometry = path.mesh.geometry;
  path.select(2);
  const index = geometry.getIndex()!;
  const xs = geometry.groups.map(({ start, count }) => {
    const values = Array.from(index.array.slice(start, start + count), (i) =>
      geometry.getAttribute("position").getX(i),
    );
    return [Math.min(...values), Math.max(...values)];
  });
  expect(xs).toEqual([
    [0, 1],
    [1, 2],
    [20, 21],
  ]);
  path.select(null);
  expect(geometry.groups).toEqual([
    { start: 0, count: index.count, materialIndex: 0 },
  ]);
  path.dispose();
});

it.each([undefined, settings])(
  "highlights the whole arc on one source line",
  (options) => {
    const path = createToolpath("G0 X1\nG2 X11 I5 E1", options);
    path.select(1);
    const geometry = path.mesh.geometry;
    const count =
      geometry.index?.count ?? geometry.getAttribute("position").count;
    expect(count).toBeGreaterThan(2);
    expect(geometry.groups).toEqual([{ start: 0, count, materialIndex: 1 }]);
    path.dispose();
  },
);

it.each([undefined, settings])(
  "applies green-to-red vertex colors only when an analysis mode is enabled",
  (options) => {
    const gcode = [
      "M83",
      "G0 X0 Y0 Z0.2",
      "G1 F600 X20 Y0 Z0.2 E1",
      "G0 X0 Y5 Z0.7",
      "G1 F600 X20 Y5 Z0.7 E1",
    ].join("\n");

    const plain = createToolpath(gcode, options, undefined, "none");
    expect(plain.mesh.geometry.getAttribute("color")).toBeUndefined();
    plain.dispose();

    const colored = createToolpath(gcode, options, undefined, "overhang");
    const color = colored.mesh.geometry.getAttribute("color");
    expect(color).toBeDefined();
    expect(color.count).toBe(
      colored.mesh.geometry.getAttribute("position").count,
    );
    // First segment is on the bed (green: G > R), last segment is unsupported (red: R > G).
    expect(color.getY(0)).toBeGreaterThan(color.getX(0));
    const last = color.count - 1;
    expect(color.getX(last)).toBeGreaterThan(color.getY(last));
    colored.dispose();
  },
);

it("overlays colliding travel moves in collision mode only", () => {
  const gcode = [
    "M83",
    "G0 X10 Y0 Z0.5",
    "G1 F300 X10 Y20 Z0.5 E2",
    "G0 X10 Y0 Z1.0",
    "G1 F300 X10 Y20 Z1.0 E2",
    "G0 X0 Y10 Z0.5",
    "G0 X20 Y10 Z0.5",
    "G1 F300 X25 Y10 Z0.5 E1",
  ].join("\n");

  const overhangPath = createToolpath(gcode, settings, undefined, "overhang");
  expect(overhangPath.mesh.children).toHaveLength(0);
  overhangPath.dispose();

  const collisionPath = createToolpath(gcode, settings, undefined, "collision");
  expect(collisionPath.mesh.children).toHaveLength(1);
  collisionPath.dispose();
  expect(collisionPath.mesh.children).toHaveLength(0);
});
