import type { PyodideInterface } from "pyodide";
import type { PyBuffer } from "pyodide/ffi";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function generateGCode(pyodide: PyodideInterface): string {
  // Decode the whole output in one pass, avoiding Pyodide's per-character
  // conversion of large Python strings.
  const bytes: PyBuffer = pyodide.runPython(
    "gc.GCode(full_object).generate().encode('utf-8')",
  );
  try {
    const view = bytes.getBuffer("u8");
    try {
      return decoder.decode(view.data as Uint8Array);
    } finally {
      view.release();
    }
  } finally {
    bytes.destroy();
  }
}
