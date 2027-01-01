import type { PrintSettings } from "../runtime/protocol";
import type { Toolpath } from "./types";

const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  nozzleDiameter: 0.4,
  layerHeight: 0.2,
  extrusionMultiplier: 1.0,
  filamentDiameter: 1.75,
};

interface JobInfo {
  bodyStart: number;
  bed: number;
  nozzle: number;
  fan: number;
  min: number[];
  max: number[];
  endPos: number[];
  endTrail: number[][];
  maxBed: number;
  maxNozzle: number;
  hitsCutterZone: boolean;
  hasOffset: boolean;
}

export function createParser(instance: WebAssembly.Instance) {
  const wasm = instance.exports;
  const memory = wasm.memory as WebAssembly.Memory;
  const invoke = (name: string, ...args: number[]) =>
    (wasm[name] as (...args: number[]) => number)(...args);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function upload(source: string) {
    const bytes = encoder.encode(source);
    const ptr = invoke("reserve_source", bytes.length);
    new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
  }

  function parseGCode(
    source: string,
    cached = true,
    settings: PrintSettings = DEFAULT_PRINT_SETTINGS,
  ): Toolpath {
    upload(source);
    const count = invoke("parse_gcode", Number(cached));
    const analyzed = count
      ? invoke(
          "analyze_toolpath_wasm",
          settings.nozzleDiameter,
          settings.layerHeight,
          settings.extrusionMultiplier,
          settings.filamentDiameter ?? 1.75,
        )
      : 0;
    const travelHits = analyzed ? invoke("travel_collision_count") : 0;
    // The worker transfers these buffers. Wasm owns and reuses its memory.
    const positions = new Float32Array(
      memory.buffer,
      invoke("positions_ptr"),
      count * 6,
    ).slice();
    const lines = new Uint32Array(
      memory.buffer,
      invoke("lines_ptr"),
      count,
    ).slice();
    const warningLines = new Uint32Array(
      memory.buffer,
      invoke("warnings_ptr"),
      invoke("warning_count"),
    ).slice();
    const overhang = new Float32Array(
      memory.buffer,
      invoke("overhang_risks_ptr"),
      analyzed,
    ).slice();
    const collision = new Float32Array(
      memory.buffer,
      invoke("collision_risks_ptr"),
      analyzed,
    ).slice();
    const flow = new Float32Array(
      memory.buffer,
      invoke("flow_risks_ptr"),
      analyzed,
    ).slice();
    const cooling = new Float32Array(
      memory.buffer,
      invoke("cooling_risks_ptr"),
      analyzed,
    ).slice();
    const travelCollisionPositions = new Float32Array(
      memory.buffer,
      invoke("travel_collision_positions_ptr"),
      travelHits * 6,
    ).slice();
    const travelCollisionRisks = new Float32Array(
      memory.buffer,
      invoke("travel_collision_risks_ptr"),
      travelHits,
    ).slice();
    return {
      positions,
      lines,
      warningLines,
      analysis: {
        overhang,
        collision,
        flow,
        cooling,
        travelCollisionPositions,
        travelCollisionRisks,
      },
    };
  }

  function readJob(source: string) {
    upload(source);
    const length = invoke("inspect_job");
    if (!length) return null;
    const data = new Uint8Array(memory.buffer, invoke("profile_ptr"), length);
    const { bodyStart, ...job } = JSON.parse(decoder.decode(data)) as JobInfo;
    return { ...job, body: source.slice(bodyStart) };
  }
  return { parseGCode, readJob };
}
