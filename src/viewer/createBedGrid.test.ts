import { expect, it } from "vitest";
import { createBedGrid } from "./createBedGrid";

it.each([[180, 180], [235, 152.5], [1000, 1000]])(
  "covers a %d by %d mm bed from the origin at 10 mm intervals",
  (width, depth) => {
    const grid = createBedGrid(width, depth);
    const positions = grid.geometry.getAttribute("position");
    for (const [axis, length] of [[0, width], [1, depth]]) {
      const coordinates = new Set<number>();
      for (let i = 0; i < positions.count; i++) {
        coordinates.add(positions.getComponent(i, axis));
        expect(positions.getZ(i)).toBe(0);
      }
      const expected = new Set([length]);
      for (let n = 0; n < length; n += 10) expected.add(n);
      expect(coordinates).toEqual(expected);
    }
    grid.dispose();
  },
);
