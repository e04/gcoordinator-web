import initCore from "../runtime/gcoordinator-core-rust.wasm?init";
import { createParser } from "./wasmParser";

export const { parseGCode, readJob } = createParser(await initCore());
