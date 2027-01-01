import type { AnalysisMode, Toolpath } from "../gcode/types";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { BedSize, PrintSettings } from "../runtime/protocol";
import { createBedGrid } from "./createBedGrid";
import { createToolpath } from "./createToolpath";
import { fitCamera } from "./fitCamera";

function createScene(container: HTMLElement) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x202224);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 10000);
  camera.up.set(0, 0, 1);
  camera.position.set(0, -150, 150);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  container.appendChild(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 10;
  controls.maxDistance = 2000;
  const axes = new THREE.AxesHelper(50);
  const key = new THREE.DirectionalLight(0xfff4df, 2.4);
  key.position.set(-4, -6, 8);
  const rim = new THREE.DirectionalLight(0xc9ddff, 1.8);
  rim.position.set(3, 4, 2);
  scene.add(axes, key, rim, new THREE.HemisphereLight(0xffffff, 0x8585aa, 1.5));
  let grid: ReturnType<typeof createBedGrid> | undefined;

  // Damping emits change events until the camera comes to rest.
  let frame: number | undefined;
  function invalidate() {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      controls.update();
      renderer.render(scene, camera);
    });
  }
  controls.addEventListener("change", invalidate);
  function resize() {
    const { clientWidth, clientHeight } = container;
    if (!clientWidth || !clientHeight) return;
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight);
    invalidate();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  let lastCode: string | undefined;
  let path: ReturnType<typeof createToolpath> | undefined;
  return {
    resizeBed(x: number, y: number) {
      grid?.dispose();
      grid = createBedGrid(x, y);
      scene.add(grid);
      invalidate();
    },
    load(
      gcode: string,
      settings?: PrintSettings,
      toolpath?: Toolpath,
      analysisMode: AnalysisMode = "none",
    ) {
      path?.dispose();
      path = createToolpath(gcode, settings, toolpath, analysisMode);
      scene.add(path.mesh);
      if (lastCode !== gcode) fitCamera(path.mesh.geometry, controls);
      lastCode = gcode;
      invalidate();
    },
    select(line: number | null) {
      path?.select(line);
      invalidate();
    },
    dispose() {
      observer.disconnect();
      controls.removeEventListener("change", invalidate);
      if (frame !== undefined) cancelAnimationFrame(frame);
      controls.dispose();
      path?.dispose();
      grid?.dispose();
      axes.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

export function useThreeScene(
  gcode: string,
  selectedLine: number | null,
  bedSize?: BedSize,
  settings?: PrintSettings,
  toolpath?: Toolpath,
  analysisMode: AnalysisMode = "none",
) {
  const { x = 1000, y = 1000 } = bedSize ?? {};
  const container = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof createScene> | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const instance = createScene(container.current);
    scene.current = instance;
    return () => {
      scene.current = null;
      instance.dispose();
    };
  }, []);
  useEffect(() => scene.current?.resizeBed(x, y), [x, y]);
  useEffect(
    () => scene.current?.load(gcode, settings, toolpath, analysisMode),
    [gcode, settings, toolpath, analysisMode],
  );
  useEffect(
    () => scene.current?.select(selectedLine),
    [gcode, selectedLine, settings, toolpath, analysisMode],
  );
  return container;
}
