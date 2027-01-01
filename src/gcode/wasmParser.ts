import type { Toolpath } from "./types";

interface JobInfo {
  bodyStart: number;
  bed: number;
  nozzle: number;
  fan: number;
  min: number[];
  max: number[];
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

  function parseGCode(source: string, cached = true): Toolpath {
    upload(source);
    const count = invoke("parse_gcode", Number(cached));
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
    return { positions, lines, warningLines };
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
