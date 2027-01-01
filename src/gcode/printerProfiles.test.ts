import { expect, it } from "vitest";
import {
  assembleGCode,
  generateAntiStringing,
  generatePrimeLine,
  generateProfile,
  prepareCustomExport,
  printers,
  profileError,
  readJob,
} from "./printerProfiles";

// Whitespace and comments from the original set_initial_settings() output.
const header =
  "\nM140 S50 \nM190 S50 \nM104 S222.5 \nM109 S222.5 \nM106 S128 \nM83 ;relative extrusion mode \n";
const body = "G1 F5000 X90 Y80 Z0.5\nM104 S230 \nM140 S60 \nG1 X100 E1\n";
const job = readJob(header + body)!;

it.each(printers)("wraps the Python body once for $name", (printer) => {
  expect(profileError(printer, job)).toBeNull();
  const { start, end } = generateProfile(printer, job);
  const file = assembleGCode(start, job.body, end);
  expect(job.body).toBe(body);
  expect(file.split(body)).toHaveLength(2);
  for (const cmd of [
    "M104 S222.5",
    "M109 S222.5",
    "M140 S50",
    "M190 S50",
    "M106 S128",
  ]) {
    expect(file.split(cmd)).toHaveLength(2);
  }
  expect(start).toContain("G28");
  expect(start.lastIndexOf("M83")).toBeGreaterThan(start.lastIndexOf("G90"));
  expect(end).toContain("M104 S0\nM140 S0");
  expect(end).toContain("M106 S0");
});

it("uses model-specific leveling commands", () => {
  const starts = Object.fromEntries(
    printers.map((p) => [p.id, generateProfile(p, job).start]),
  );
  expect(starts.mk3s).toContain("G28 W\nG80");
  expect(starts.mk4).toContain("G29 A");
  expect(starts.ender3).not.toContain("G29");
  expect(starts["a1-mini"]).toContain("G29.2 S1");
});

it("checks travel moves and skips parking without Z clearance", () => {
  const mini = printers[0];
  const tall = readJob(header + body + "G91\nG0 Z179.5\nG0 Z-5")!;
  expect(profileError(mini, tall)).toBeNull();
  expect(generateProfile(mini, tall).end).not.toContain("G1 X");
  expect(profileError(mini, readJob(header + body + "G91\nG0 X81"))).toMatch(
    /X range/,
  );
  expect(profileError(mini, readJob(header + body + "G0 Y-1"))).toMatch(
    /Y range/,
  );
});

it("checks initial and per-path temperatures against the selected limits", () => {
  const hot = readJob(header.replaceAll("222.5", "270") + body);
  expect(
    profileError(
      printers.find((p) => p.id === "ender3")!,
      hot,
    ),
  ).toMatch(/240/);
  expect(profileError(printers[0], hot)).toBeNull();
  expect(
    profileError(printers[0], readJob(header + body + "M140 S85")),
  ).toMatch(/80/);
});

it("rejects unexpected headers and leaves manual exports intact", () => {
  expect(readJob(body)).toBeNull();
  expect(readJob(header.replace("M190 S50", "M190 S70") + body)).toBeNull();
  expect(assembleGCode("", header + body, "")).toBe(header + body);
  expect(assembleGCode("G28", body, "M84")).toBe("G28\n" + body + "\nM84");
});

function printerById(id: string) {
  return printers.find((p) => p.id === id)!;
}

it.each(["p1p", "p1s", "x1", "x1c", "x1e"])(
  "checks the cutter zone on %s",
  (id) => {
    const printer = printerById(id);
    const check = (moves: string) =>
      profileError(printer, readJob(header + moves));
    expect(check("G1 X10 Y20 Z1")).toMatch(/cutter/);
    expect(check("G1 X10 Y30 Z1\nG91\nG0 X20 Y-20")).toMatch(/cutter/);
    expect(check("G1 X10 Y50 Z1\nG0 X40 Y10")).toBeNull();
    expect(check("G1 X10 Y50 Z1\nG0 X40 Y50")).toBeNull();
  },
);

it("supports the larger H2S volume and model-specific shutdown", () => {
  const large = readJob(header + body + "G0 X335 Y315 Z320")!;
  expect(profileError(printerById("h2s"), large)).toBeNull();
  expect(profileError(printerById("p2s"), large)).toMatch(/X range/);
  for (const id of ["x1e", "h2s"]) {
    expect(generateProfile(printerById(id), job).end).toContain("M141 S0");
  }
  expect(generateProfile(printerById("p2s"), job).end).toContain("M106 P10 S0");
  expect(
    profileError(printerById("p2s"), readJob(header + "G1 X10 Y20 Z255")),
  ).toBeNull();
});

it("checks physical bounds and avoids absolute parking after XYZ offsets", () => {
  const shifted = readJob(header + body + "G92 X0\nG1 X10 E1")!;
  expect(shifted.max[0]).toBe(110);
  expect(generateProfile(printers[0], shifted).end).not.toContain("G1 X");
  expect(
    profileError(printers[0], readJob(header + body + "G92 X0\nG1 X81 E1")),
  ).toMatch(/X range/);
});

it("checks arc extrema and cutter crossings between endpoints", () => {
  const arc = readJob(header + "G0 X170 Y80\nG3 Y120 J20")!;
  expect(arc.max[0]).toBe(190);
  expect(profileError(printers[0], arc)).toMatch(/X range/);
  const cut = readJob(header + "G0 X30 Y10\nG2 Y40 J15")!;
  expect(cut.hitsCutterZone).toBe(true);
});

it("retains Unicode header boundaries and rejects unverified preset moves", () => {
  const unicode = header.replace("relative", "日本語 🚀");
  const job = readJob(unicode + body + "N3 m109 s 250 ; comment")!;
  expect(job.body).toBe(body + "N3 m109 s 250 ; comment");
  expect(job.maxNozzle).toBe(250);
  for (const line of ["G999 X5", "G1 XNaN", "G1X1A2", "G3 X5 R1"]) {
    expect(readJob(header + body + line)).toBeNull();
  }
});

it("adds a collision-free prime line that respects cutter zones and nozzle size", () => {
  const p1s = printerById("p1s");
  const { start, primeSkipped } = generateProfile(p1s, job, {
    primeLine: true,
    printSettings: {
      nozzleDiameter: 1.2,
      layerHeight: 1.0,
      extrusionMultiplier: 1.0,
      filamentDiameter: 1.75,
    },
  });
  expect(primeSkipped).toBe(false);
  expect(start).toContain("; Prime line");
  expect(start.indexOf("; Prime line")).toBeGreaterThan(
    start.indexOf("M109 S222.5"),
  );
  expect(start.indexOf("; Prime line")).toBeLessThan(
    start.indexOf("M106 S128"),
  );
  // P1S cutter zone is X 0-18, Y 0-28 -> front-edge prime starts at X25.
  expect(start).toContain("G1 X25 Y6 F6000");
  // 1.2 mm nozzle clamps primeZ to 0.78 mm.
  expect(start).toContain("G1 Z0.78 F600");

  // Front edge occupied -> automatically moves to left edge (X6, sweeping Y).
  const frontBusy = readJob(header + "G0 X10 Y5 Z0.5\nG1 X170 Y5 Z0.5 E5\n")!;
  const leftPrime = generatePrimeLine(frontBusy, { bed: [180, 180] });
  expect(leftPrime).toContain("G1 X6 Y10 F6000");

  // Entire bed perimeter occupied -> safely skips prime line.
  const fullBed = readJob(
    header +
      "G0 X2 Y2 Z0.5\nG1 X178 Y2 E5\nG1 X178 Y178 E5\nG1 X2 Y178 E5\nG1 X2 Y2 E5\n",
  )!;
  const skipped = generateProfile(printerById("a1-mini"), fullBed, {
    primeLine: true,
  });
  expect(skipped.primeSkipped).toBe(true);
  expect(skipped.start).not.toContain("; Prime line");
});

it("generates anti-stringing wipe, fast retract, quick lift, and delayed fan shutdown", () => {
  const mini = printerById("a1-mini");
  const { end } = generateProfile(mini, job, { antiStringing: true });
  expect(end).toContain("; Anti-stringing wipe and retract");
  // Body ends with G1 X90->X100 E1 at Z0.5 -> wipes -5 mm along X while retracting 80% of 3 mm.
  expect(end).toContain("G1 X-5 E-2.4 F3000");
  // Quick Z lift finishes the remaining 0.6 mm retraction.
  expect(end).toContain("G1 Z5 E-0.6 F1800");
  // Cooling fan stays on through wipe, lift, and park, then shuts off.
  expect(end.indexOf("M106 S0")).toBeGreaterThan(end.indexOf("G1 X10 Y170"));

  // Ender-3 Bowden retracts 5 mm total (4 mm wipe + 1 mm lift).
  const enderEnd = generateProfile(printerById("ender3"), job, {
    antiStringing: true,
  }).end;
  expect(enderEnd).toContain("G1 X-5 E-4 F3000");
  expect(enderEnd).toContain("G1 Z5 E-1 F1800");

  // Travel-ending job skips wipe and clamps quick Z lift to maxZ.
  const tallTravel = readJob(header + body + "G91\nG0 Z179.5\nG0 Z-5\n")!;
  const tallAnti = generateAntiStringing(tallTravel, { maxZ: 180 });
  expect(tallAnti).toContain("G1 E-3 F2400");
  expect(tallAnti).not.toContain("F3000");
  expect(tallAnti).not.toContain("F1800");
});

it("applies prime line and anti-stringing in Custom mode after heating and before custom end", () => {
  const raw = header + body;
  const custom = prepareCustomExport("G28", raw, "M104 S0\nM84", job, {
    primeLine: true,
    antiStringing: true,
    bedSize: { x: 180, y: 180, z: 180 },
  });
  expect(custom.primeSkipped).toBe(false);
  const { content } = custom;
  expect(content.indexOf("G28")).toBeLessThan(content.indexOf("M109 S222.5"));
  expect(content.indexOf("M109 S222.5")).toBeLessThan(
    content.indexOf("; Prime line"),
  );
  expect(content.indexOf("; Prime line")).toBeLessThan(content.indexOf(body));
  expect(content.indexOf(body)).toBeLessThan(
    content.indexOf("; Anti-stringing wipe and retract"),
  );
  expect(content.indexOf("; Anti-stringing wipe and retract")).toBeLessThan(
    content.indexOf("M104 S0\nM84"),
  );
  // Fan speed is restored after the custom prime line.
  expect(content.split("M106 S128").length).toBeGreaterThanOrEqual(3);

  // Disabled options leave custom export byte-identical.
  expect(
    prepareCustomExport("", raw, "", job, {
      primeLine: false,
      antiStringing: false,
    }).content,
  ).toBe(raw);
});
