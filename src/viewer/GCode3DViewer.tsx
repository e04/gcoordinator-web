import { useSyncExternalStore } from "react";
import { subscribe, getSnapshot } from "../runtime/outputStore";
import { useThreeScene } from "./useThreeScene";

export default function GCode3DViewer({
  plastic,
  showOverhang,
}: {
  plastic: boolean;
  showOverhang: boolean;
}) {
  const { gcode, selectedLine, bedSize, printSettings, toolpath } =
    useSyncExternalStore(subscribe, getSnapshot);
  const containerRef = useThreeScene(
    gcode,
    selectedLine,
    bedSize,
    plastic ? printSettings : undefined,
    toolpath,
    showOverhang,
  );
  return <div ref={containerRef} className="w-full h-full min-h-[300px]" />;
}
