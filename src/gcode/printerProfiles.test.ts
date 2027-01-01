import { expect, it } from "vitest";
import {
  assembleGCode,
  generateProfile,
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
