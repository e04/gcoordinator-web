export type AnalysisMode =
  | "none"
  | "overhang"
  | "collision"
  | "flow"
  | "cooling";

export interface ToolpathAnalysis {
  // Per-segment risk scores in [0, 1] (0 = safe/green, 1 = high risk/red).
  overhang: Float32Array;
  collision: Float32Array;
  flow: Float32Array;
  cooling: Float32Array;
  // Colliding travel move segments (6 XYZ floats per segment) and their risks.
  travelCollisionPositions: Float32Array;
  travelCollisionRisks: Float32Array;
}

export interface Toolpath {
  // Two XYZ vertices per extruding move, indexed by original zero-based line.
  positions: Float32Array;
  lines: Uint32Array;
  warningLines: Uint32Array;
  analysis: ToolpathAnalysis;
}
