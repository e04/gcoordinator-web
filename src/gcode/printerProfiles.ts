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

export function profileError(printer: Printer, job: Job | null) {
  if (!job)
    return "Expected a standard gcoordinator header and supported Cartesian commands. Check the Python settings or use Custom.";
  if (!(
    job.nozzle > 0 &&
    job.maxNozzle <= printer.maxNozzle &&
    job.maxBed <= printer.maxBed &&
    job.fan <= 255
  ))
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

export function generateProfile(printer: Printer, job: Job) {
  const { family, size } = printer;
  const bambu = family === "bambu";
  const preheat = bambu
    ? [`M109 S${Math.min(140, job.nozzle)}`]
    : family === "mk4"
      ? [`M109 R${Math.min(170, job.nozzle)}`]
      : [];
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
    `M106 S${job.fan}`,
  ].join("\n");

  // Clear the tallest move before parking, including non-planar paths.
  const parkZ = Math.min(size[2], Math.ceil(job.max[2]) + 5);
  const park =
    !job.hasOffset && parkZ - job.max[2] >= 1
      ? [`G1 Z${parkZ} F600`, `G1 X10 Y${size[1] - 10} F3000`]
      : [];
  const end = [
    `; ${printer.name} - end`,
    "G90",
    "M83",
    "G1 E-1 F1200",
    "M104 S0",
    "M140 S0",
    ...(printer.heatedChamber ? ["M141 S0"] : []),
    "M106 S0",
    ...(bambu ? ["M106 P2 S0", "M106 P3 S0"] : []),
    ...(printer.leftAuxFan ? ["M106 P10 S0"] : []),
    ...park,
    "M400",
    ...(bambu ? [] : [family === "ender" ? "M84 X Y E" : "M84"]),
  ].join("\n");
  return { start, end };
}

export function assembleGCode(start: string, body: string, end: string) {
  return [start, body, end].filter((part) => part.trim()).join("\n");
}
