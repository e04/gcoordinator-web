import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createParser } from "../src/gcode/wasmParser";

async function engine() {
  const { instance } = await WebAssembly.instantiate(
    new Uint8Array(readFileSync("src/runtime/gcoordinator-core-rust.wasm")),
  );
  const wasm = instance.exports;
  const memory = wasm.memory as WebAssembly.Memory;
  const run = (name: string, ...args: number[]) =>
    (wasm[name] as (...args: number[]) => number)(...args);
  function input(values: number[]) {
    const ptr = run("reserve_input", values.length);
    new Float64Array(memory.buffer, ptr, values.length).set(values);
  }
  function result(name: string, ...args: number[]) {
    const n = run(name, ...args);
    return Array.from(new Float64Array(memory.buffer, run("result_ptr"), n));
  }
  return { memory, run, input, result, ...createParser(instance) };
}

it("uses the same decimal rounding for G-code and binary moves", async () => {
  const { memory, run, input, parseGCode } = await engine();
  const meta = new TextEncoder().encode(
    JSON.stringify({
      action: "print",
      defaults: ["", "", ""],
      paths: [
        {
          n: 3,
          coords: 3,
          start: [0, 0, 0],
          end: [0, 0, 0],
          first: ["", "", ""],
          settings: {
            speed: "1200",
            nozzle: 1,
            height: 1,
            filament: 2,
            multiplier: Math.PI / 4,
          },
        },
      ],
    }),
  );
  const ptr = run("reserve_meta", meta.length);
  new Uint8Array(memory.buffer, ptr, meta.length).set(meta);
  input([0, 0, 0, 93, 94, 12, -0, 0.015625, 12, 0, 0, 0, 3, 4, 12, 3, 4, 12]);
  const length = run("render");
  const text = new TextDecoder().decode(
    new Uint8Array(memory.buffer, run("output"), length),
  );
  expect(text).toBe(
    "G1 F1200 X93.00000 Y94.00000 Z12.00000 E3.25000\n" +
      "G1 F1200 X0.00000 Y0.01562 Z12.00000 E0.00000\n",
  );
  const moves = new Float64Array(memory.buffer, run("moves"), 8);
  expect(Array.from(moves)).toEqual([93, 94, 12, 3.25, 0, 0.01562, 12, 0]);
  expect(parseGCode(text)).toEqual(parseGCode(text, false));
  const edited = text.replaceAll("93.", "91.");
  expect(parseGCode(edited)).toEqual(parseGCode(edited, false));
  expect(parseGCode(edited).positions[3]).toBe(91);
});

it("sums bed subsegments before extrusion and preserves path order on ties", async () => {
  const { input, result } = await engine();
  input([2, 0, 0, 0, 3, 4, 0, 3, 4, 12]);
  expect(result("extrusion", 1, 2, 4, 0.5)).toEqual([4.25]);
  input([0, 0, 0, 0, 0, 0, 1, 0, 0, 2, 0, 0, -1, 0, 0, 3, 0, 0]);
  expect(result("sort_paths")).toEqual([0, 1, 2]);
});

it("clips scan lines at holes", async () => {
  const { input, result } = await engine();
  input([0, -2, 0, 2, 3, -2, 3, 2, 1, -1, 1, 1, 2, -1, 2, 1]);
  expect(result("line_infill", 3, 0)).toEqual([0, 0, 1, 0, 2, 0, 3, 0]);
});
