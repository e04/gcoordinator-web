import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { loadPyodide } from "pyodide";
import { installCore } from "../src/runtime/core.ts";
import { generateGCode } from "../src/runtime/generateGCode.ts";
import { createParser } from "../src/gcode/wasmParser.ts";

import { createHash } from "node:crypto";
const golden = JSON.parse(readFileSync("wasm/compatibility.json", "utf8"));
const core = await loadPyodide();
await core.loadPackage(process.argv[2] ?? "numpy");
const { instance } = await WebAssembly.instantiate(
  readFileSync("src/runtime/gcoordinator-core-rust.wasm"),
);
const { parseGCode } = createParser(instance);
installCore(
  core,
  instance,
  readFileSync("gcoordinator-core-rust/bridge.py", "utf8"),
);

core.runPython(`
import gcoordinator as gc
import numpy as np
from copy import deepcopy
defaults = deepcopy(gc.get_settings())
from gcoordinator.path_generator import Path, PathList
from gcoordinator.gcode_generator import GCode
from gcoordinator.kinematics.kin_cartesian import Cartesian
from gcoordinator.settings import get_default_settings
assert Path is gc.Path and GCode is gc.GCode
opts = deepcopy(defaults)
gc.set_settings(opts)
assert gc.get_settings() is opts
opts["Print"]["speed"]["print_speed"] = 123.5
p = Path([0,3],[0,4],[0,0],retraction=True,z_hop=True)
q = Path([1.,2.],[1.,2.],[0.,0.],nozzle_temperature=234)
g = GCode([p,q])
assert p.print_speed == 123.5
assert np.allclose(g.extrusion_calculator(p),Cartesian.calculate_extrusion(p))
assert g.default_settings == get_default_settings(opts)
expected = g.generate()
assert "G1 F123.5" in expected and "M104 S234" in expected
g.gcode=""
g.set_initial_settings()
g.travel_to_first_point(p)
g.apply_path_settings(p)
g.print_path(p)
g.travel_from_path_to_path(p,q)
g.apply_path_settings(q)
g.print_path(q)
assert g.gcode == expected
g.gcode=""
g.set_initial_settings()
g.generate_gcode()
assert g.gcode == expected
assert GCode([p,p]).generate().count("G91") == 1
assert GCode([Path([1],[2],[3])]).generate().endswith("X101 Y102 Z3\\n")
assert list(PathList([])) == []
assert len(gc.Transform.move(PathList([p,q]),x=1).paths) == 2
gc.set_settings(None)
assert gc.get_settings() is gc.template_settings
`);

function compare(name, code, trials = 1) {
  const samples = [];
  for (let trial = 0; trial < trials; trial++) {
    core.runPython("gc.set_settings(deepcopy(defaults))");
    const start = performance.now();
    core.runPython(code);
    const middle = performance.now();
    const gcode = generateGCode(core);
    const end = performance.now();
    samples.push([end - start, end - middle]);
    assert.equal(
      createHash("sha256").update(gcode).digest("hex"),
      golden[name],
      name,
    );
    if (!trial) {
      assert(instance.exports.block_count(), name + " must use Rust");
      const direct = parseGCode(gcode, true);
      const parsed = parseGCode(gcode, false);
      for (const key of ["positions", "lines", "warningLines"]) {
        assert(
          Buffer.from(direct[key].buffer, 0, direct[key].byteLength).equals(
            Buffer.from(parsed[key].buffer, 0, parsed[key].byteLength),
          ),
          name + " " + key,
        );
      }
    }
  }
  const median = (i) =>
    samples
      .map((row) => row[i])
      .sort((a, b) => a - b)
      [Math.floor(trials / 2)].toFixed(1);
  console.log(name, median(0), median(1));
}

const square = `
p = gc.Path([0.,12.,12.,0.,0.],[0.,0.,10.,10.,0.],[0.2]*5)
q = gc.Path([2.,5.,5.,2.],[2.,2.,6.,6.],[0.2]*4)
`;
compare(
  "transform",
  square +
    `
full_object = [gc.Transform.move(p,1,2,3,.3,.2,.1),gc.Transform.stretch(p,2,3,4),
               gc.Transform.rotate_xy(p,0.7),gc.Transform.offset(p,0.8),gc.Transform.offset(q,0.5)]
`,
);
for (const method of ["line_infill", "gyroid_infill"]) {
  compare(
    method,
    square + `full_object = [gc.${method}(gc.PathList([p,q]),1.5)]`,
  );
}
for (const mode of ["NozzleTilt", "BedRotate", "BedTiltBC"]) {
  compare(
    mode,
    `
gc.get_settings()["Hardware"]["kinematics"] = "${mode}"
p = gc.Path([1.,2.,5.],[1.,4.,2.],[.2,.3,.4],[.1,.2,.3],[.2,.4,.6])
full_object = [p]
`,
  );
}
compare(
  "ordering and mutation",
  square +
    `
a = np.arange(12,dtype=float)
long = gc.Path(a,a**2,a/10,print_speed=1234)
long.coords[3,0] += 0.25
long.y[4] += 1
assert long.x[0] == 0.
group = gc.PathList([long,q,p])
group.sort_paths()
full_object = [group]
`,
);
compare(
  "mixed",
  square +
    `
p.x[1] += 1
p.retraction = p.z_hop = True
q.print_speed = 123.5
a = np.arange(16,dtype=float)
b = gc.Path(a,a,a, retraction=True,z_hop=True)
full_object = [b,p,q,gc.Path([0,1],[0,1],[0,1]),b]
`,
);
console.log("example (median of 3) | total ms | generation ms");
for (const file of readdirSync("public/example").filter((f) =>
  f.endsWith(".py"),
)) {
  compare(file, readFileSync("public/example/" + file, "utf8"), 3);
}

compare(
  "custom",
  square +
    `
p.nozzle_temperature=210
p.bed_temperature=80
p.fan_speed=11
p.print_speed=1234.0
p.retraction=True
p.z_hop=True
p.z_hop_distance=1.2
q.travel_speed=300.5
full_object=[p,q,gc.Path(np.array([.5,2.5],dtype=np.float32),[0.,1.],[.2,.2])]
`,
);
