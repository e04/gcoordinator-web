import * as THREE from "three";

// sRGB stops: green (safe) -> yellow (caution) -> red (high drop risk).
const GREEN = [0x22 / 255, 0xc5 / 255, 0x5e / 255] as const;
const YELLOW = [0xfa / 255, 0xcc / 255, 0x15 / 255] as const;
const RED = [0xef / 255, 0x44 / 255, 0x44 / 255] as const;

const scratch = new THREE.Color();

export function writeRiskColor(
  risk: number,
  out: Float32Array,
  offset: number,
) {
  const clamped = Number.isFinite(risk) ? Math.min(1, Math.max(0, risk)) : 0;
  let r: number;
  let g: number;
  let b: number;
  if (clamped <= 0.5) {
    const t = clamped * 2;
    r = GREEN[0] + (YELLOW[0] - GREEN[0]) * t;
    g = GREEN[1] + (YELLOW[1] - GREEN[1]) * t;
    b = GREEN[2] + (YELLOW[2] - GREEN[2]) * t;
  } else {
    const t = (clamped - 0.5) * 2;
    r = YELLOW[0] + (RED[0] - YELLOW[0]) * t;
    g = YELLOW[1] + (RED[1] - YELLOW[1]) * t;
    b = YELLOW[2] + (RED[2] - YELLOW[2]) * t;
  }
  scratch.setRGB(r, g, b, THREE.SRGBColorSpace);
  out[offset] = scratch.r;
  out[offset + 1] = scratch.g;
  out[offset + 2] = scratch.b;
}

export function buildLineRiskColors(
  positions: Float32Array,
  risks: Float32Array,
): Float32Array {
  const count = positions.length / 6;
  const colors = new Float32Array(positions.length);

  function connected(prev: number, next: number) {
    const a = prev * 6 + 3;
    const b = next * 6;
    return (
      positions[a] === positions[b] &&
      positions[a + 1] === positions[b + 1] &&
      positions[a + 2] === positions[b + 2]
    );
  }

  for (let i = 0; i < count; i++) {
    const current = risks[i] ?? 0;
    const startRisk =
      i > 0 && connected(i - 1, i)
        ? ((risks[i - 1] ?? current) + current) * 0.5
        : current;
    const endRisk =
      i + 1 < count && connected(i, i + 1)
        ? (current + (risks[i + 1] ?? current)) * 0.5
        : current;
    writeRiskColor(startRisk, colors, i * 6);
    writeRiskColor(endRisk, colors, i * 6 + 3);
  }
  return colors;
}
