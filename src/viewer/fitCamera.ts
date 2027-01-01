import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

export function fitCamera(
  geometry: THREE.BufferGeometry,
  controls: OrbitControls,
) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box || box.isEmpty()) return;
  const center = box.getCenter(controls.target);
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z);
  controls.object.position.set(center.x, center.y - span * 2, center.z + span);
  controls.update();
}
