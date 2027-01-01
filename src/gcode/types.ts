export interface Toolpath {
  // Two XYZ vertices per extruding move, indexed by original zero-based line.
  positions: Float32Array;
  lines: Uint32Array;
  warningLines: Uint32Array;
  // Drop / overhang risk per extruding segment in [0, 1] (0 = safe, 1 = unsupported).
  risks: Float32Array;
}
