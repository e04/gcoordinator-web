import { generateGCode } from "./generateGCode";
import initCore from "./gcoordinator-core-rust.wasm?init";
import { installCore } from "./core";
import bridge from "../../gcoordinator-core-rust/bridge.py?raw";
import { createParser } from "../gcode/wasmParser";

import type { RunResult, WorkerMessage, WorkerResponse } from "./protocol";
import { loadPyodide, version as pyodideVersion } from "pyodide";
import type { PyodideInterface } from "pyodide";

let parser: ReturnType<typeof createParser>;
let pyodideInstance: PyodideInterface | null = null;

async function initPyodide(): Promise<PyodideInterface> {
  if (pyodideInstance) {
    return pyodideInstance;
  }

  const [instance, pyodide] = await Promise.all([
    initCore(),
    loadPyodide({
      indexURL: `https://cdn.jsdelivr.net/pyodide/v${pyodideVersion}/full/`,
    }),
  ]);
  await pyodide.loadPackage("numpy");
  parser = createParser(instance);
  installCore(pyodide, instance, bridge);

  // The worker reuses Python modules. Keep a pristine copy for scripts
  // that omit set_settings() or mutate the dictionary from get_settings().
  pyodide.runPython(`
import gcoordinator as _gc
from copy import deepcopy as _deepcopy
_gc_defaults = _deepcopy(_gc.get_settings())

def _preview_dimension(section, key):
    from math import isfinite
    try:
        value = float(_gc.get_settings()["Print"][section][key])
        if isfinite(value) and value > 0:
            return value
    except (KeyError, TypeError, ValueError, OverflowError):
        pass
    return _gc_defaults["Print"][section][key]

def _preview_bed_size():
    from math import isfinite
    try:
        bed = _gc.get_settings()["Hardware"]["bed_size"]
        x, y = float(bed["bed_size_x"]), float(bed["bed_size_y"])
        if isfinite(x) and isfinite(y) and x > 0 and y > 0:
            try:
                z = float(bed["bed_size_z"])
                if isfinite(z) and z > 0:
                    return [x, y, z]
            except (KeyError, TypeError, ValueError, OverflowError):
                pass
            return [x, y]
    except (KeyError, TypeError, ValueError, OverflowError):
        pass
`);
  pyodideInstance = pyodide;
  return pyodide;
}

function runPython(
  pyodide: PyodideInterface,
  code: string,
  firstRun: boolean,
): RunResult {
  const outputLines: string[] = [];

  pyodide.setStdout({
    batched: (line: string) => {
      outputLines.push(line);
    },
  });
  pyodide.setStderr({
    batched: (line: string) => {
      outputLines.push(line);
    },
  });

  try {
    pyodide.runPython("_gc.set_settings(_deepcopy(_gc_defaults))");
    pyodide.runPython("if 'full_object' in dir(): del full_object");

    if (firstRun) pyodide.runPython("import sys; print(sys.version)");
    pyodide.runPython(code);

    const printSettings = {
      nozzleDiameter: pyodide.runPython(
        '_preview_dimension("nozzle", "nozzle_diameter")',
      ),
      layerHeight: pyodide.runPython(
        '_preview_dimension("layer", "layer_height")',
      ),
      extrusionMultiplier: pyodide.runPython(
        '_preview_dimension("extrusion_option", "extrusion_multiplier")',
      ),
      filamentDiameter: pyodide.runPython(
        '_preview_dimension("nozzle", "filament_diameter")',
      ),
    };

    const hasFullObject = pyodide.runPython("'full_object' in dir()");
    let gcode = "";
    let toolpath;
    if (hasFullObject) {
      gcode = generateGCode(pyodide);
      toolpath = parser.parseGCode(gcode, true, printSettings);
      const warnings = toolpath.warningLines;
      if (warnings.length) {
        const lines = Array.from(warnings.subarray(0, 10), (i) => i + 1);
        outputLines.push(
          `G-code preview skipped ${warnings.length} unsupported or invalid lines (${lines.join(", ")}${warnings.length > 10 ? "…" : ""}).`,
        );
      }
    }

    const bed = pyodide.runPython("_preview_bed_size()");
    try {
      const size = bed?.toJs() as number[] | undefined;
      return {
        printSettings,
        bedSize: size && { x: size[0], y: size[1], ...(size[2] !== undefined ? { z: size[2] } : {}) },
        gcode,
        toolpath,
        stdout: outputLines.join("\n"),
      };
    } finally {
      bed?.destroy();
    }
  } catch (error) {
    const stdout = outputLines.join("\n");
    throw new Error((stdout ? stdout + "\n" : "") + String(error));
  }
}

function reply(message: WorkerResponse) {
  const path = message.type === "run-result" && message.result.toolpath;
  self.postMessage(message, {
    transfer: path
      ? [
          path.positions.buffer,
          path.lines.buffer,
          path.warningLines.buffer,
          path.analysis.overhang.buffer,
          path.analysis.collision.buffer,
          path.analysis.flow.buffer,
          path.analysis.cooling.buffer,
          path.analysis.travelCollisionPositions.buffer,
          path.analysis.travelCollisionRisks.buffer,
        ]
      : [],
  });
}

self.onmessage = async ({ data }: MessageEvent<WorkerMessage>) => {
  const firstRun = !pyodideInstance;
  try {
    const pyodide = await initPyodide();
    reply({ type: "running" });
    reply({
      type: "run-result",
      result: runPython(pyodide, data.code, firstRun),
    });
  } catch (error) {
    reply({
      type: pyodideInstance ? "run-error" : "init-error",
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
