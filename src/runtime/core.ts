import type { PyodideInterface } from "pyodide";
import type { PyBuffer } from "pyodide/ffi";

export function installCore(
  pyodide: PyodideInterface,
  instance: WebAssembly.Instance,
  bridge: string,
) {
  const wasm = instance.exports;
  const memory = wasm.memory as WebAssembly.Memory;
  const invoke = (name: string, ...args: number[]) =>
    (wasm[name] as (...args: number[]) => number)(...args);
  const decoder = new TextDecoder();

  function upload(input: PyBuffer) {
    const view = input.getBuffer("f64");

    try {
      const data = view.data as Float64Array;
      const count = data.length;
      const ptr = invoke("reserve_input", count);
      new Float64Array(memory.buffer, ptr, count).set(data);
    } finally {
      view.release();
    }
  }

  function call(name: string, input: PyBuffer, ...args: number[]) {
    upload(input);
    const length = invoke(name, ...args);
    if (length < 0) return null;
    // Pyodide copies each result before the next operation reuses Wasm memory.
    return new Float64Array(memory.buffer, invoke("result_ptr"), length);
  }

  const encoder = new TextEncoder();
  function render(metadata: string, input: PyBuffer) {
    upload(input);
    const encoded = encoder.encode(metadata);
    const ptr = invoke("reserve_meta", encoded.length);
    new Uint8Array(memory.buffer, ptr, encoded.length).set(encoded);
    const length = invoke("render");
    if (length < 0) return null;
    return new Uint8Array(memory.buffer, invoke("output"), length);
  }

  pyodide.FS.writeFile("gcoordinator.py", bridge);
  const module = pyodide.pyimport("gcoordinator");
  try {
    const length = invoke("defaults");
    const defaults = decoder.decode(
      new Uint8Array(memory.buffer, invoke("output"), length),
    );
    module._install(call, render, defaults);
  } finally {
    module.destroy();
  }
}
