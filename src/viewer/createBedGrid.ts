import * as THREE from "three";

export function createBedGrid(width: number, depth: number) {
  // Bound the line count even for unusually large user-supplied dimensions.
  const step = 10 * Math.ceil(Math.max(1, width, depth) / 10000);
  const vertices: number[] = [];
  for (let x = 0; x < width; x += step) {
    vertices.push(x, 0, 0, x, depth, 0);
  }
  for (let y = 0; y < depth; y += step) {
    vertices.push(0, y, 0, width, y, 0);
  }
  // Include the far edges even when the last cell is narrower than the pitch.
  vertices.push(width, 0, 0, width, depth, 0, 0, depth, 0, width, depth, 0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  const material = new THREE.LineBasicMaterial({ color: 0x393d40 });
  const grid = new THREE.LineSegments(geometry, material);
  return Object.assign(grid, {
    dispose() {
      grid.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  });
}
