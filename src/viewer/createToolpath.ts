import type { AnalysisMode, Toolpath } from "../gcode/types";
import * as THREE from "three";
import { parseGCode } from "../gcode/parser";
import type { PrintSettings } from "../runtime/protocol";
import { createPlasticGeometry } from "./createPlasticGeometry";
import { buildLineRiskColors, writeRiskColor } from "./riskColor";
import { updateSelection } from "./updateSelection";

function createTravelCollisionLines(
  positions: Float32Array,
  risks: Float32Array,
) {
  const colors = new Float32Array(positions.length);
  for (let i = 0; i < risks.length; i++) {
    writeRiskColor(risks[i], colors, i * 6);
    writeRiskColor(risks[i], colors, i * 6 + 3);
  }
  const geometry = new THREE.BufferGeometry()
    .setAttribute("position", new THREE.BufferAttribute(positions, 3))
    .setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = new THREE.LineBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
  });
  return new THREE.LineSegments(geometry, material);
}

export function createToolpath(
  gcode: string,
  settings?: PrintSettings,
  toolpath?: Toolpath,
  analysisMode: AnalysisMode = "none",
) {
  const { positions, lines, analysis } =
    toolpath ?? parseGCode(gcode, true, settings);
  const risks = analysisMode === "none" ? undefined : analysis[analysisMode];
  const plastic = settings && createPlasticGeometry(positions, settings, risks);
  const mesh = plastic
    ? new THREE.Mesh(
        plastic.geometry,
        risks
          ? [
              new THREE.MeshStandardMaterial({
                color: 0xffffff,
                roughness: 0.72,
                vertexColors: true,
              }),
              new THREE.MeshStandardMaterial({
                color: 0x38bdf8,
                roughness: 0.72,
              }),
              new THREE.MeshStandardMaterial({
                color: 0x60666b,
                roughness: 0.72,
              }),
            ]
          : [0xd4d7da, 0xf59e42, 0x60666b].map(
              (color) =>
                new THREE.MeshStandardMaterial({ color, roughness: 0.72 }),
            ),
      )
    : (() => {
        const geometry = new THREE.BufferGeometry().setAttribute(
          "position",
          new THREE.BufferAttribute(positions, 3),
        );
        if (risks) {
          geometry.setAttribute(
            "color",
            new THREE.BufferAttribute(
              buildLineRiskColors(positions, risks),
              3,
            ),
          );
        }
        const materials = risks
          ? [
              new THREE.LineBasicMaterial({
                color: 0xffffff,
                vertexColors: true,
              }),
              new THREE.LineBasicMaterial({ color: 0x38bdf8 }),
              new THREE.LineBasicMaterial({ color: 0x60666b }),
            ]
          : [0x86c2ca, 0xf59e42, 0x60666b].map(
              (color) => new THREE.LineBasicMaterial({ color }),
            );
        return new THREE.LineSegments(geometry, materials);
      })();

  const travelCollisions =
    analysisMode === "collision" && analysis.travelCollisionRisks.length > 0
      ? createTravelCollisionLines(
          analysis.travelCollisionPositions,
          analysis.travelCollisionRisks,
        )
      : undefined;
  if (travelCollisions) {
    mesh.add(travelCollisions);
  }

  return {
    mesh,
    select(line: number | null) {
      updateSelection(mesh.geometry, lines, line, plastic?.offsets);
    },
    dispose() {
      if (travelCollisions) {
        travelCollisions.removeFromParent();
        travelCollisions.geometry.dispose();
        travelCollisions.material.dispose();
      }
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.forEach((material) => material.dispose());
    },
  };
}
