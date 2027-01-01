import { useSyncExternalStore } from "react";
import type { AnalysisMode } from "../gcode/types";
import { subscribe, getSnapshot } from "../runtime/outputStore";
import { useThreeScene } from "./useThreeScene";

export default function GCode3DViewer({
  plastic,
  analysisMode,
}: {
  plastic: boolean;
  analysisMode: AnalysisMode;
}) {
  const { gcode, selectedLine, bedSize, printSettings, toolpath } =
    useSyncExternalStore(subscribe, getSnapshot);
  const containerRef = useThreeScene(
    gcode,
    selectedLine,
    bedSize,
    plastic ? printSettings : undefined,
    toolpath,
    analysisMode,
  );
  return <div ref={containerRef} className="w-full h-full min-h-[300px]" />;
}
