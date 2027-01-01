import * as THREE from "three";
import type { PrintSettings } from "../runtime/protocol";
import { writeRiskColor } from "./riskColor";

// Two semicircles joined by flat contact surfaces between layers.
function beadProfile(settings: PrintSettings) {
  const halfWidth =
    (settings.nozzleDiameter * settings.extrusionMultiplier) / 2;
  const halfHeight = settings.layerHeight / 2;
  const radius = Math.min(halfWidth, halfHeight);
  const flat = halfWidth - radius;
  const points = [];
  for (const sign of [1, -1]) {
    for (let i = 0; i < (flat ? 7 : 6); i++) {
      const angle = Math.PI * (i / 6 - 0.5);
      const x = sign * Math.cos(angle);
      const y = sign * Math.sin(angle);
      points.push({
        x: sign * flat + radius * x,
        y: halfHeight * y,
        nx: x * halfHeight,
        ny: y * radius,
      });
    }
  }
  return points;
}

export function createPlasticGeometry(
  positions: Float32Array,
  settings: PrintSettings,
  risks?: Float32Array,
) {
  const profile = beadProfile(settings);
  const sides = profile.length;
  const count = positions.length / 6;
  // Share a cross section at each bend. Travel gaps need separate end caps.
  function startsRun(i: number) {
    const p = i * 6;
    return (
      i === 0 ||
      positions[p] !== positions[p - 3] ||
      positions[p + 1] !== positions[p - 2] ||
      positions[p + 2] !== positions[p - 1]
    );
  }
  let runs = 0;
  for (let i = 0; i < count; i++) if (startsRun(i)) runs++;
  const vertices = new Float32Array((count + runs) * sides * 3);
  const normals = new Float32Array(vertices.length);
  const colors = risks ? new Float32Array(vertices.length) : undefined;
  const indices = new Uint32Array(6 * (count * sides + runs * (sides - 2)));
  const offsets = new Uint32Array(count + 1);
  const side = new THREE.Vector3(0, 1, 0);
  const up = new THREE.Vector3();
  const normal = new THREE.Vector3();
  let vertex = 0;
  let index = 0;

  function ring(
    center: THREE.Vector3,
    tangent: THREE.Vector3,
    scale = 1,
    risk = 0,
  ) {
    if (Math.hypot(tangent.x, tangent.y) > 1e-6)
      side.set(-tangent.y, tangent.x, 0).normalize();
    up.crossVectors(tangent, side).normalize();
    const base = vertex;
    for (const { x, y, nx, ny } of profile) {
      const p = vertex++ * 3;
      vertices[p] = center.x + side.x * x * scale + up.x * y;
      vertices[p + 1] = center.y + side.y * x * scale + up.y * y;
      vertices[p + 2] = center.z - settings.layerHeight / 2 + up.z * y;
      normal
        .copy(side)
        .multiplyScalar(nx)
        .addScaledVector(up, ny)
        .normalize()
        .toArray(normals, p);
      if (colors) writeRiskColor(risk, colors, p);
    }
    return base;
  }

  function cap(base: number, start: boolean) {
    for (let j = 1; j < sides - 1; j++) {
      indices[index++] = base;
      indices[index++] = base + j + Number(start);
      indices[index++] = base + j + Number(!start);
    }
  }

  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  const direction = new THREE.Vector3(),
    next = new THREE.Vector3();
  let from = 0;
  for (let i = 0; i < count; i++) {
    a.fromArray(positions, i * 6);
    b.fromArray(positions, i * 6 + 3);
    direction.subVectors(b, a).normalize();
    const currentRisk = risks?.[i] ?? 0;
    if (startsRun(i)) {
      from = ring(a, direction, 1, currentRisk);
      cap(from, true);
    }
    const end = i + 1 === count || startsRun(i + 1);
    let to;
    if (end) {
      to = ring(b, direction, 1, currentRisk);
    } else {
      next
        .fromArray(positions, i * 6 + 9)
        .sub(b)
        .normalize()
        .add(direction);
      // Limit the miter length at sharp reversals.
      const scale = 2 / Math.max(1, next.length());
      const bendRisk = risks ? (currentRisk + (risks[i + 1] ?? currentRisk)) * 0.5 : 0;
      to = ring(
        b,
        next.lengthSq() < 1e-8 ? direction : next.normalize(),
        scale,
        bendRisk,
      );
    }
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      indices[index++] = from + j;
      indices[index++] = from + k;
      indices[index++] = to + j;
      indices[index++] = to + j;
      indices[index++] = from + k;
      indices[index++] = to + k;
    }
    if (end) cap(to, false);
    offsets[i + 1] = index;
    from = to;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  if (colors) {
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return { geometry, offsets };
}
