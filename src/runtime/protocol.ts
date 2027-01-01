import type { Toolpath } from "../gcode/types";
export interface BedSize {
  x: number;
  y: number;
  z?: number;
}

export interface PrintSettings {
  nozzleDiameter: number;
  layerHeight: number;
  extrusionMultiplier: number;
  filamentDiameter?: number;
}

export interface RunResult {
  printSettings?: PrintSettings;
  bedSize?: BedSize;
  toolpath?: Toolpath;
  gcode: string;
  stdout: string;
}

export type WorkerMessage = { type: "run"; code: string };

export type WorkerResponse =
  | { type: "running" }
  | { type: "init-error"; error: string }
  | { type: "run-result"; result: RunResult }
  | { type: "run-error"; error: string };
