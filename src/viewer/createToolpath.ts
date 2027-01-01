import type { Toolpath } from "../gcode/types";
import * as THREE from "three";
import { parseGCode } from "../gcode/parser";
import type { PrintSettings } from "../runtime/protocol";
import { createPlasticGeometry } from "./createPlasticGeometry";
import { buildLineRiskColors } from "./riskColor";
import { updateSelection } from "./updateSelection";

export function createToolpath(
  gcode: string,
  settings?: PrintSettings,
  toolpath?: Toolpath,
  showOverhang = false,
) {
  const { positions, lines, risks } =
    toolpath ?? parseGCode(gcode, true, settings);
  const plastic =
    settings &&
    createPlasticGeometry(
      positions,
      settings,
      showOverhang ? risks : undefined,
    );
  const mesh = plastic
    ? new THREE.Mesh(
        plastic.geometry,
        showOverhang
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
        if (showOverhang) {
          geometry.setAttribute(
            "color",
            new THREE.BufferAttribute(
              buildLineRiskColors(positions, risks),
              3,
            ),
          );
        }
        const materials = showOverhang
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
  return {
    mesh,
    select(line: number | null) {
      updateSelection(mesh.geometry, lines, line, plastic?.offsets);
    },
    dispose() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.forEach((material) => material.dispose());
    },
  };
}
