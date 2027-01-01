import type { Toolpath } from "../gcode/types";
import * as THREE from "three";
import { parseGCode } from "../gcode/parser";
import type { PrintSettings } from "../runtime/protocol";
import { createPlasticGeometry } from "./createPlasticGeometry";
import { updateSelection } from "./updateSelection";

export function createToolpath(
  gcode: string,
  settings?: PrintSettings,
  toolpath?: Toolpath,
) {
  const { positions, lines } = toolpath ?? parseGCode(gcode);
  const plastic = settings && createPlasticGeometry(positions, settings);
  const mesh = plastic
    ? new THREE.Mesh(
        plastic.geometry,
        [0xd4d7da, 0xf59e42, 0x60666b].map(
          (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.72 }),
        ),
      )
    : new THREE.LineSegments(
        new THREE.BufferGeometry().setAttribute(
          "position",
          new THREE.BufferAttribute(positions, 3),
        ),
        [0x86c2ca, 0xf59e42, 0x60666b].map(
          (color) => new THREE.LineBasicMaterial({ color }),
        ),
      );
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
