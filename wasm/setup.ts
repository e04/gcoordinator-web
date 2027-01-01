import { readFileSync } from "node:fs";
import { vi } from "vitest";

// Node fetch cannot resolve Vite's browser-relative Wasm URL.
vi.mock("../src/runtime/gcoordinator-core-rust.wasm?init", () => ({
  default: async () => {
    const bytes = readFileSync("src/runtime/gcoordinator-core-rust.wasm");
    return (await WebAssembly.instantiate(new Uint8Array(bytes))).instance;
  },
}));
