import type { BufferGeometry } from "three";

// Material slots: base color before selection, yellow on selection, gray after.
export function updateSelection(
  geometry: BufferGeometry,
  lines: Uint32Array,
  selected: number | null,
  offsets?: Uint32Array,
) {
  let left = 0,
    right = lines.length;
  const target = selected ?? Infinity;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (lines[mid] < target) left = mid + 1;
    else right = mid;
  }

  const start = (i: number) => (offsets ? offsets[i] : i * 2);
  geometry.clearGroups();
  if (left) geometry.addGroup(0, start(left), 0);
  if (lines[left] === target) {
    const first = left;
    while (lines[left] === target) left++;
    geometry.addGroup(start(first), start(left) - start(first), 1);
  }
  if (left < lines.length)
    geometry.addGroup(start(left), start(lines.length) - start(left), 2);
}
