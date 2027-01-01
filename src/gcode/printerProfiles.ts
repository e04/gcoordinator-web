import type { BedSize, PrintSettings } from "../runtime/protocol";
import { readJob } from "./parser";

interface Printer {
  id: string;
  name: string;
  family: "bambu" | "ender" | "mk3" | "mk4";
  size: [number, number, number];
  maxNozzle: number;
  maxBed: number;
  cutterZone?: boolean;
  heatedChamber?: boolean;
  leftAuxFan?: boolean;
}

export interface ExportOptions {
  primeLine?: boolean;
  antiStringing?: boolean;
  printSettings?: PrintSettings;
  bedSize?: BedSize;
}

// Conservative preset limits, assuming stock hardware and a single loaded spool.
export const printers: Printer[] = [
  {
    id: "a1-mini",
    name: "Bambu Lab A1 mini",
    family: "bambu",
    size: [180, 180, 180],
    maxNozzle: 300,
    maxBed: 80,
  },
  {
    id: "a1",
    name: "Bambu Lab A1",
    family: "bambu",
    size: [256, 256, 256],
    maxNozzle: 300,
    maxBed: 100,
  },
  {
    id: "p1p",
    name: "Bambu Lab P1P",
    family: "bambu",
    size: [256, 256, 250],
    maxNozzle: 300,
    maxBed: 100,
    cutterZone: true,
  },
  {
    id: "p1s",
    name: "Bambu Lab P1S",
    family: "bambu",
    size: [256, 256, 250],
    maxNozzle: 300,
    maxBed: 100,
    cutterZone: true,
  },
  {
    id: "p2s",
    name: "Bambu Lab P2S",
    family: "bambu",
    size: [256, 256, 256],
    maxNozzle: 300,
    maxBed: 100,
    leftAuxFan: true,
  },
  {
    id: "x1",
    name: "Bambu Lab X1",
    family: "bambu",
    size: [256, 256, 250],
    maxNozzle: 300,
    maxBed: 110,
    cutterZone: true,
  },
  {
    id: "x1c",
    name: "Bambu Lab X1 Carbon",
    family: "bambu",
    size: [256, 256, 250],
    maxNozzle: 300,
    maxBed: 110,
    cutterZone: true,
  },
  {
    id: "x1e",
    name: "Bambu Lab X1E",
    family: "bambu",
    size: [256, 256, 250],
    maxNozzle: 320,
    maxBed: 110,
    cutterZone: true,
    heatedChamber: true,
  },
  {
    id: "h2s",
    name: "Bambu Lab H2S",
    family: "bambu",
    size: [340, 320, 340],
    maxNozzle: 350,
    maxBed: 110,
    heatedChamber: true,
  },
  {
    id: "ender3",
    name: "Creality Ender-3 / V2",
    family: "ender",
    size: [220, 220, 250],
    maxNozzle: 240,
    maxBed: 100,
  },
  {
    id: "mk3s",
    name: "Original Prusa i3 MK3S / MK3S+",
    family: "mk3",
    size: [250, 210, 210],
    maxNozzle: 285,
    maxBed: 110,
  },
  {
    id: "mk4",
    name: "Original Prusa MK4",
    family: "mk4",
    size: [250, 210, 220],
    maxNozzle: 290,
    maxBed: 110,
  },
];

export { readJob };

type Job = NonNullable<ReturnType<typeof readJob>>;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function fmt(value: number, digits = 3) {
  return Number(value.toFixed(digits)).toString();
}

export function profileError(printer: Printer, job: Job | null) {
  if (!job)
    return "Expected a standard gcoordinator header and supported Cartesian commands. Check the Python settings or use Custom.";
  if (
    !(
      job.nozzle > 0 &&
      job.maxNozzle <= printer.maxNozzle &&
      job.maxBed <= printer.maxBed &&
      job.fan <= 255
    )
  )
    return `Check Python temperatures and fan speed. Preset limits are ${printer.maxNozzle} °C nozzle, ${printer.maxBed} °C bed and 255 fan.`;
  const axis = printer.size.findIndex(
    (limit, i) => !(job.min[i] >= -0.00001 && job.max[i] <= limit + 0.00001),
  );
  if (axis !== -1)
    return `Toolpath outside the ${"XYZ"[axis]} range (0–${printer.size[axis]} mm). Check the Python origin and dimensions.`;
  if (printer.cutterZone && job.hitsCutterZone)
    return "Toolpath crosses the front-left cutter zone (X 0–18, Y 0–28 mm). Move the Python toolpath away from this corner.";
  return null;
}

function home(family: Printer["family"]) {
  switch (family) {
    case "ender":
      return ["G28"];
    case "mk3":
      return ["G28 W", "G80"];
    case "mk4":
      return ["G28", "G29 P1", "G29 P3.2", "G29 P3.13", "G29 A"];
    case "bambu":
      return ["G28", "G29.2 S1 ; enable existing mesh"];
  }
}

interface PrimeLineParams {
  bed: [number, number];
  maxZ?: number;
  cutterZone?: boolean;
  printSettings?: PrintSettings;
  includeFanRestore?: boolean;
}

interface PrimeSlot {
  horizontal: boolean;
  fixed1: number;
  fixed2: number;
  start: number;
  end: number;
}

function findPrimeSlot(
  job: Job,
  [bedX, bedY]: [number, number],
  step: number,
  cutterZone: boolean,
): PrimeSlot | null {
  const margin = 6;
  const clearance = 4;
  const targetLen = 60;
  const minLen = 30;

  if (bedX < margin * 2 + minLen || bedY < margin * 2 + step) return null;

  const candidates = [
    // Front edge (sweep X)
    {
      horizontal: true,
      fixed1: margin,
      fixed2: margin + step,
      lo: cutterZone ? 25 : 10,
      hi: bedX - margin,
    },
    // Left edge (sweep Y)
    {
      horizontal: false,
      fixed1: margin,
      fixed2: margin + step,
      lo: cutterZone ? 35 : 10,
      hi: bedY - margin,
    },
    // Right edge (sweep Y)
    {
      horizontal: false,
      fixed1: bedX - margin,
      fixed2: bedX - margin - step,
      lo: 10,
      hi: bedY - margin,
    },
    // Back edge (sweep X)
    {
      horizontal: true,
      fixed1: bedY - margin,
      fixed2: bedY - margin - step,
      lo: 10,
      hi: bedX - margin,
    },
  ];

  let fallback: PrimeSlot | null = null;

  for (const edge of candidates) {
    if (edge.hi - edge.lo < minLen) continue;
    const fixedAxis = edge.horizontal ? 1 : 0;
    const sweepAxis = edge.horizontal ? 0 : 1;
    const fixedMin = Math.min(edge.fixed1, edge.fixed2);
    const fixedMax = Math.max(edge.fixed1, edge.fixed2);
    const fixedLimit = edge.horizontal ? bedY : bedX;
    if (fixedMin < margin || fixedMax > fixedLimit - margin) continue;

    const overlapsFixed =
      job.max[fixedAxis] >= fixedMin - clearance &&
      job.min[fixedAxis] <= fixedMax + clearance;

    const spans: [number, number][] = overlapsFixed
      ? [
          [edge.lo, Math.min(edge.hi, job.min[sweepAxis] - clearance)],
          [Math.max(edge.lo, job.max[sweepAxis] + clearance), edge.hi],
        ]
      : [[edge.lo, edge.hi]];

    for (const [a, b] of spans) {
      const len = b - a;
      if (len >= targetLen) {
        return {
          horizontal: edge.horizontal,
          fixed1: edge.fixed1,
          fixed2: edge.fixed2,
          start: a,
          end: a + targetLen,
        };
      }
      if (len >= minLen && !fallback) {
        fallback = {
          horizontal: edge.horizontal,
          fixed1: edge.fixed1,
          fixed2: edge.fixed2,
          start: a,
          end: b,
        };
      }
    }
  }

  return fallback;
}

export function generatePrimeLine(
  job: Job,
  {
    bed,
    maxZ,
    cutterZone = false,
    printSettings,
    includeFanRestore = false,
  }: PrimeLineParams,
): string | null {
  const nozzle = clamp(printSettings?.nozzleDiameter ?? 0.4, 0.2, 2.0);
  const layerHeight = clamp(printSettings?.layerHeight ?? 0.2, 0.1, 2.0);
  const filament = clamp(printSettings?.filamentDiameter ?? 1.75, 1.0, 3.5);
  const primeZ = Math.min(nozzle * 0.65, Math.max(0.25, layerHeight));
  const step = Math.max(0.8, nozzle * 1.25);

  const slot = findPrimeSlot(job, bed, step, cutterZone);
  if (!slot) return null;

  const length = slot.end - slot.start;
  const filamentArea = Math.PI * (filament / 2) ** 2;
  const extraPrime = 2.0;
  const e1 = (nozzle * 1.35 * primeZ * length) / filamentArea + extraPrime;
  const e2 = (nozzle * 1.15 * primeZ * length) / filamentArea;
  const effectiveArea1 = (e1 * filamentArea) / length;
  const feed = Math.round(
    clamp(8.0 / effectiveArea1, 5, 20) * 60,
  );
  const wipeTarget = slot.start + Math.min(5, length * 0.2);
  const travelZ = maxZ !== undefined ? Math.min(maxZ, 5) : 5;
  const liftZ =
    maxZ !== undefined ? Math.min(maxZ, primeZ + 2) : primeZ + 2;

  const xy = (sweep: number, fixed: number) =>
    slot.horizontal
      ? `X${fmt(sweep)} Y${fmt(fixed)}`
      : `X${fmt(fixed)} Y${fmt(sweep)}`;
  const sweepCoord = (sweep: number) =>
    slot.horizontal ? `X${fmt(sweep)}` : `Y${fmt(sweep)}`;
  const fixedCoord = (fixed: number) =>
    slot.horizontal ? `Y${fmt(fixed)}` : `X${fmt(fixed)}`;

  return [
    "; Prime line",
    "G90",
    "M83",
    "M106 S0",
    `G1 Z${fmt(travelZ)} F1200`,
    `G1 ${xy(slot.start, slot.fixed1)} F6000`,
    `G1 Z${fmt(primeZ)} F600`,
    `G1 ${sweepCoord(slot.end)} E${fmt(e1, 4)} F${feed}`,
    `G1 ${fixedCoord(slot.fixed2)} F3000`,
    `G1 ${sweepCoord(slot.start)} E${fmt(e2, 4)} F${feed}`,
    `G1 ${sweepCoord(wipeTarget)} F3000`,
    `G1 Z${fmt(liftZ)} F1800`,
    "G92 E0",
    ...(includeFanRestore ? [`M106 S${job.fan}`] : []),
  ].join("\n");
}

interface AntiStringingParams {
  retractDistance?: number;
  maxZ?: number;
}

export function generateAntiStringing(
  job: Job,
  { retractDistance = 3, maxZ }: AntiStringingParams = {},
): string {
  const wipeTarget = 5;
  const steps: { dx: number; dy: number; dz: number; len: number }[] = [];
  let totalWipe = 0;

  for (let i = 1; i < job.endTrail.length && totalWipe < wipeTarget; i++) {
    const a = job.endTrail[i - 1];
    const b = job.endTrail[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) continue;
    if (totalWipe + len > wipeTarget) {
      const ratio = (wipeTarget - totalWipe) / len;
      steps.push({
        dx: dx * ratio,
        dy: dy * ratio,
        dz: dz * ratio,
        len: wipeTarget - totalWipe,
      });
      totalWipe = wipeTarget;
      break;
    }
    steps.push({ dx, dy, dz, len });
    totalWipe += len;
  }

  const endZ = job.endPos?.[2] ?? job.max[2];
  const highestZ = Math.max(job.max[2], endZ);
  const quickLift =
    maxZ !== undefined ? Math.min(5, Math.max(0, maxZ - highestZ)) : 2;

  const lines = ["; Anti-stringing wipe and retract", "G91", "M83"];

  if (totalWipe >= 0.5) {
    const wipeRetract = retractDistance * 0.8;
    const liftRetract = retractDistance - wipeRetract;
    steps.forEach((step, idx) => {
      const de = -(wipeRetract * (step.len / totalWipe));
      const parts = ["G1"];
      if (Math.abs(step.dx) >= 0.0005) parts.push(`X${fmt(step.dx)}`);
      if (Math.abs(step.dy) >= 0.0005) parts.push(`Y${fmt(step.dy)}`);
      if (Math.abs(step.dz) >= 0.0005) parts.push(`Z${fmt(step.dz)}`);
      parts.push(`E${fmt(de, 4)}`);
      if (idx === 0) parts.push("F3000");
      lines.push(parts.join(" "));
    });
    if (quickLift >= 0.5) {
      lines.push(`G1 Z${fmt(quickLift)} E${fmt(-liftRetract, 4)} F1800`);
    } else {
      lines.push(`G1 E${fmt(-liftRetract, 4)} F2400`);
    }
  } else {
    lines.push(`G1 E${fmt(-retractDistance, 4)} F2400`);
    if (quickLift >= 0.5) {
      lines.push(`G1 Z${fmt(quickLift)} F1800`);
    }
  }

  lines.push("G90", "M83");
  return lines.join("\n");
}

export function generateProfile(
  printer: Printer,
  job: Job,
  options: ExportOptions = {},
) {
  const { family, size } = printer;
  const bambu = family === "bambu";
  const preheat = bambu
    ? [`M109 S${Math.min(140, job.nozzle)}`]
    : family === "mk4"
      ? [`M109 R${Math.min(170, job.nozzle)}`]
      : [];
  const prime = options.primeLine
    ? generatePrimeLine(job, {
        bed: [size[0], size[1]],
        maxZ: size[2],
        cutterZone: printer.cutterZone,
        printSettings: options.printSettings,
      })
    : null;
  const primeSkipped = Boolean(options.primeLine && !prime);

  const start = [
    `; ${printer.name} - start`,
    "G90",
    "M83",
    "M106 S0",
    `M140 S${job.bed}`,
    `M190 S${job.bed}`,
    ...preheat,
    ...home(family),
    "G90",
    "M83",
    "G1 Z5 F600",
    `M104 S${job.nozzle}`,
    `M109 S${job.nozzle}`,
    "G92 E0",
    ...(prime ? [prime] : []),
    `M106 S${job.fan}`,
  ].join("\n");

  // Clear the tallest move before parking, including non-planar paths.
  const parkZ = Math.min(size[2], Math.ceil(job.max[2]) + 5);
  const park =
    !job.hasOffset && parkZ - job.max[2] >= 1
      ? [`G1 Z${parkZ} F600`, `G1 X10 Y${size[1] - 10} F3000`]
      : [];
  const fanOff = [
    "M106 S0",
    ...(bambu ? ["M106 P2 S0", "M106 P3 S0"] : []),
    ...(printer.leftAuxFan ? ["M106 P10 S0"] : []),
  ];
  const end = options.antiStringing
    ? [
        `; ${printer.name} - end`,
        generateAntiStringing(job, {
          retractDistance: family === "ender" ? 5 : 3,
          maxZ: size[2],
        }),
        "M104 S0",
        "M140 S0",
        ...(printer.heatedChamber ? ["M141 S0"] : []),
        ...park,
        ...fanOff,
        "M400",
        ...(bambu ? [] : [family === "ender" ? "M84 X Y E" : "M84"]),
      ].join("\n")
    : [
        `; ${printer.name} - end`,
        "G90",
        "M83",
        "G1 E-1 F1200",
        "M104 S0",
        "M140 S0",
        ...(printer.heatedChamber ? ["M141 S0"] : []),
        ...fanOff,
        ...park,
        "M400",
        ...(bambu ? [] : [family === "ender" ? "M84 X Y E" : "M84"]),
      ].join("\n");
  return { start, end, primeSkipped };
}

export function prepareCustomExport(
  customStart: string,
  gcode: string,
  customEnd: string,
  job: Job | null,
  options: ExportOptions = {},
) {
  if (!job || (!options.primeLine && !options.antiStringing)) {
    return {
      content: assembleGCode(customStart, gcode, customEnd),
      primeSkipped: false,
    };
  }
  const header = gcode.slice(0, gcode.length - job.body.length).trimEnd();
  const bed: [number, number] = [
    options.bedSize?.x ?? 200,
    options.bedSize?.y ?? 200,
  ];
  const maxZ = options.bedSize?.z;
  const prime = options.primeLine
    ? generatePrimeLine(job, {
        bed,
        maxZ,
        printSettings: options.printSettings,
        includeFanRestore: true,
      })
    : null;
  const anti = options.antiStringing
    ? generateAntiStringing(job, { maxZ })
    : null;
  const body = [header, prime, job.body.trimEnd(), anti]
    .filter(Boolean)
    .join("\n");
  return {
    content: assembleGCode(customStart, body, customEnd),
    primeSkipped: Boolean(options.primeLine && !prime),
  };
}

export function assembleGCode(start: string, body: string, end: string) {
  return [start, body, end].filter((part) => part.trim()).join("\n");
}
