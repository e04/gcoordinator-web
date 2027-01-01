import type { RunResult } from "./protocol";
// Store for managing large output/error text without React state
type Listener = () => void;

interface OutputStore extends RunResult {
  error: string | null;
  selectedLine: number | null;
}

let store: OutputStore = {
  gcode: "",
  stdout: "",
  error: null,
  selectedLine: null,
};

const listeners = new Set<Listener>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function setRunResult(result: RunResult, error: string | null = null) {
  store = { ...result, error, selectedLine: null };
  emitChange();
}

export function clearOutput(error: string | null = null) {
  setRunResult({ gcode: "", stdout: "" }, error);
}

export function setSelectedLine(line: number | null) {
  store = { ...store, selectedLine: line };
  emitChange();
}

export function getSnapshot(): OutputStore {
  return store;
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Selectors for useSyncExternalStore
export function getBedSizeSnapshot() {
  return store.bedSize;
}

export function getPrintSettingsSnapshot() {
  return store.printSettings;
}

export function getGcodeSnapshot(): string {
  return store.gcode;
}

export function getStdoutSnapshot(): string {
  return store.stdout;
}

export function getErrorSnapshot(): string | null {
  return store.error;
}

export function getSelectedLineSnapshot(): number | null {
  return store.selectedLine;
}
