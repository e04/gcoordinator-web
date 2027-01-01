# gcoordinator-web Python Scripting Guide (for AI Agents)

This document specifies how to write Python scripts for **gcoordinator-web** (running on the `gcoordinator-core-rust` / Pyodide runtime) to generate 3D-printing toolpaths and G-code.

---

## 1. Runtime Contract (Must Follow)

- **Environment**: Python with `numpy` and the Python standard library only. Do **not** import third-party packages (`scipy`, `shapely`, `matplotlib`, etc.), do **not** read/write local files, and do **not** make network requests.
- **Required import alias**: Always import the library as `gc`:
  ```python
  import numpy as np
  import gcoordinator as gc
  ```
  The runtime generates G-code by evaluating `gc.GCode(full_object).generate()`, so the global name `gc` must exist.
- **Required output variable**: Assign the final toolpath sequence to a top-level global list named `full_object`:
  ```python
  full_object = [skirt, bottom, wall]
  ```
  - `full_object` may contain `gc.Path` and/or `gc.PathList` objects (nested `PathList`s are flattened automatically).
  - `full_object` must contain at least one `gc.Path` (an empty list raises `IndexError`).
- **Do NOT call `gc.gui_export(full_object)`**: It is unsupported and only prints a warning.
- **Call `gc.set_settings(...)` before creating paths**: Each `gc.Path` captures the active kinematics and settings reference at construction time.
- **Self-contained scripts**: Before each run, settings are reset to defaults and `full_object` is deleted, but other globals may persist across runs. Always initialize all constants, helpers, and lists cleanly.
- **Finite values only**: All coordinates (`x`, `y`, `z`, `rot`, `tilt`) and numeric settings must be finite (no `NaN` or `inf`, otherwise G-code generation raises `ValueError`).

---

## 2. Coordinate System & Units

| Quantity | Unit / Convention |
| :--- | :--- |
| Coordinates `x, y, z` & dimensions | **mm** |
| Print / travel speed | **mm/min** (G-code `F` parameter; e.g. `1200` mm/min = 20 mm/s) |
| Temperatures (`nozzle_temperature`, `bed_temperature`) | **°C** |
| Fan speed (`fan_speed`) | **0–255** (`M106 S...`) |
| Angles (`Transform.rotate_xy`, `Transform.move`, `line_infill`, `rot`, `tilt`) | **radians** |

- **Origin offset**: `Print.origin` (`x`, `y`) is automatically added to every emitted G-code `X` and `Y` coordinate. Design objects centered around `(0, 0)`.
  - Valid object coordinate bounds:
    - `-origin_x <= x <= bed_size_x - origin_x`
    - `-origin_y <= y <= bed_size_y - origin_y`
    - `0 < z <= bed_size_z`
  - With defaults (`origin = (100, 100)`, `bed_size = (200, 200, 205)`), keep `x, y` inside `[-100, 100]` and `0 < z <= 205`.
- **First layer height**: Start the first layer at `z = layer_height` (not `z = 0`).
- **Extrusion mode**: Relative extrusion (`M83`). For `Cartesian` and `NozzleTilt`, extrusion per segment of 3D length $L$ is:
  $$E = \frac{4 \cdot d_{\text{nozzle}} \cdot h_{\text{layer}}}{\pi \cdot d_{\text{filament}}^2} \cdot L \cdot m_{\text{extrusion}}$$

---

## 3. Settings API

### Functions
- `gc.get_settings() -> dict`: Returns the active settings dictionary.
- `gc.set_settings(settings: dict) -> None`: **Replaces** the entire active settings dictionary (does **not** deep-merge).

Always either pass a complete settings dictionary (including all `"Print"` sections and `"Hardware"`) or modify a copy of `gc.get_settings()`:

```python
from copy import deepcopy
import gcoordinator as gc

settings = deepcopy(gc.get_settings())
settings["Print"]["nozzle"]["nozzle_diameter"] = 0.6
settings["Print"]["layer"]["layer_height"] = 0.3
settings["Print"]["speed"]["print_speed"] = 1200
settings["Print"]["temperature"]["nozzle_temperature"] = 215
gc.set_settings(settings)
```

### Default Settings Schema

```python
{
    "Print": {
        "nozzle": {
            "nozzle_diameter": 0.4,
            "filament_diameter": 1.75,
        },
        "layer": {
            "layer_height": 0.2,
        },
        "speed": {
            "print_speed": 5000,
            "travel_speed": 10000,
        },
        "origin": {
            "x": 100,
            "y": 100,
        },
        "fan_speed": {
            "fan_speed": 255,
        },
        "temperature": {
            "nozzle_temperature": 200,
            "bed_temperature": 50,
        },
        "travel_option": {
            "retraction": False,
            "retraction_distance": 2.0,
            "unretraction_distance": 2.0,
            "z_hop": False,
            "z_hop_distance": 3,
        },
        "extrusion_option": {
            "extrusion_multiplier": 1.0,
        },
    },
    "Hardware": {
        "kinematics": "Cartesian",  # "Cartesian" | "NozzleTilt" | "BedRotate" | "BedTiltBC"
        "bed_size": {
            "bed_size_x": 200,
            "bed_size_y": 200,
            "bed_size_z": 205,
        },
    },
    "Kinematics": {
        "NozzleTilt": {"tilt_code": "B", "rot_code": "A", "tilt_offset": 0.0, "rot_offset": 0},
        "BedTiltBC": {"tilt_code": "B", "rot_code": "C", "tilt_offset": 0.0, "rot_offset": 0, "div_distance": 0.5},
        "BedRotate": {"rot_code": "C", "rot_offset": 0.0, "div_distance": 0.5},
    },
}
```

> **Note on defaults**: The default `print_speed` (`5000` mm/min ≈ 83 mm/s) is fast for large nozzles or small features. Explicitly configure `print_speed`, `nozzle_diameter`, `layer_height`, `temperature`, `fan_speed`, and `travel_option` for the target object and material.

---

## 4. Python API Reference

### `gc.Path(x, y, z, rot=None, tilt=None, **kwargs)`
Defines one continuous extrusion path (a polyline). Travel moves are inserted **between** consecutive `Path` objects, never inside a single `Path`.

- **`x, y, z`**: 1D array-likes (NumPy arrays or Python lists) of equal length. Must be non-empty; a path needs at least 2 points to emit extrusion moves (`G1` moves are emitted from point `i` to `i + 1`).
- **`rot, tilt`** *(optional)*: 1D array-likes of the same length as `x`, in radians. Used only for non-Cartesian kinematics (`NozzleTilt`, `BedRotate`, `BedTiltBC`); defaults to zeros.
- **Computed attributes**:
  - `.x`, `.y`, `.z`, `.rot`, `.tilt` (NumPy arrays)
  - `.coords` (`(N, 3)` coordinates), `.center` (`(3,)` mean coordinate), `.norms` (normals)
  - `.start_coord`, `.end_coord`
- **Per-path setting overrides (`**kwargs` or attribute assignment)**:
  Any key in `Print` can be overridden per `Path` (note `x_origin` / `y_origin` for origin):
  - `nozzle_diameter`, `filament_diameter`
  - `layer_height`
  - `print_speed`, `travel_speed`
  - `x_origin`, `y_origin`
  - `fan_speed`
  - `nozzle_temperature`, `bed_temperature`
  - `retraction`, `retraction_distance`, `unretraction_distance`
  - `z_hop`, `z_hop_distance`
  - `extrusion_multiplier`

  Example:
  ```python
  first_layer = gc.Path(x, y, z, print_speed=800, fan_speed=0, extrusion_multiplier=1.1)
  # Or assign later:
  first_layer.print_speed = 800
  ```
- **Caveat**: `path.before_gcode` and `path.after_gcode` attributes exist on `Path`, but are **not** emitted by the current Rust G-code renderer.

### `gc.PathList(paths)`
Groups multiple `Path` objects (e.g., infill segments or multiple islands on one layer).

- **Automatic path sorting**: `__init__` calls `sort_paths()`, which greedily reorders `paths` by nearest `end_coord -> start_coord` distance (starting from `paths[0]`) to reduce travel distance.
  - If exact print order matters (e.g., layer-by-layer Z order), keep paths in a regular Python `list` instead of wrapping multiple layers in a single `PathList`.
- **Attribute propagation**: Setting any `Path` override attribute on a `PathList` propagates it to every `Path` inside:
  ```python
  infill = gc.line_infill(outline, infill_distance=1.2, angle=0)
  infill.print_speed = 1200
  infill.retraction = True
  ```
- **Flattening**: `gc.flatten_path_list(items) -> list[gc.Path]` recursively flattens nested `PathList`s and `Path`s.

### `gc.Transform`
All methods are static and return a **new** `gc.Path` (or `gc.PathList` for `move`). Per-path setting overrides are **not** copied onto the returned path—apply overrides after transforming.

- `gc.Transform.stretch(path, x_stretch_ratio, y_stretch_ratio, z_stretch_ratio) -> gc.Path`
  - Scales `(x, y, z)` independently about `(0, 0, 0)`.
- `gc.Transform.rotate_xy(path, theta) -> gc.Path`
  - Rotates `(x, y)` by `theta` radians around the Z axis, keeping `z` unchanged.
  - Matrix: `x' = x*cos(theta) + y*sin(theta)`, `y' = -x*sin(theta) + y*cos(theta)` (clockwise in standard XY).
- `gc.Transform.move(arg, x=0.0, y=0.0, z=0.0, roll=0.0, pitch=0.0, yaw=0.0) -> gc.Path | gc.PathList`
  - Accepts either a `Path` or `PathList` (delegates to `move_path` / `move_pathlist`).
  - **Order of operations**: **translates first** `(q + [x, y, z])`, then **rotates** by ZYX Euler angles (`roll`, `pitch`, `yaw` in radians). If you want to rotate around the object's center and then translate, call `move(..., roll=..., pitch=..., yaw=...)` first and `move(..., x=..., y=..., z=...)` second.
- `gc.Transform.offset(path, offset_distance) -> gc.Path`
  - Computes a 2D XY normal offset while preserving each point's Z coordinate.
  - Automatically treats the path as closed when `np.allclose(path.coords[0], path.coords[-1])`.
  - **Sign depends on winding**: for a counterclockwise (CCW) XY loop, positive `offset_distance` expands outward and negative shrinks inward; for clockwise (CW), the sign is reversed.
  - **Avoid degenerate points**: duplicate consecutive XY points or exact 180° folds cause division by zero and raise `ValueError`.

### Infill Generators
Both accept a single `gc.Path` or a `gc.PathList` of planar boundary polygons and return a `gc.PathList`. Multiple polygons in a `PathList` support holes via the **even-odd fill rule**. All generated infill paths use `paths[0].center[2]` as their Z height.

- `gc.line_infill(path, infill_distance=1, angle=np.pi / 4) -> gc.PathList`
  - Generates parallel clipped scan lines inside the polygon(s).
  - `infill_distance`: spacing in mm (must be `> 0`).
  - `angle`: line orientation in radians (alternate `0` and `np.pi / 2` or `±np.pi / 4` across layers for crosshatching).
- `gc.gyroid_infill(path, infill_distance=1, value=0) -> gc.PathList`
  - Slices a 3D gyroid isosurface at `z = paths[0].center[2]` inside the polygon(s) (each boundary polygon needs `>= 3` points).
  - `infill_distance`: gyroid cell spacing in mm (must be nonzero; typical values `3.0–10.0` mm).
  - `value`: isosurface level shift (default `0`).

### `gc.GCode(full_object)`
Called automatically by the runtime (`gc.GCode(full_object).generate()`). Usually you do not need to call it directly. `gc.GCode(full_object).extrusion_calculator(path)` returns per-segment extrusion values if needed for custom diagnostics.

### Multi-Axis Kinematics (Optional)
Set `settings["Hardware"]["kinematics"]` to `"NozzleTilt"`, `"BedRotate"`, or `"BedTiltBC"` and pass `rot` and/or `tilt` arrays (radians) to `gc.Path(x, y, z, rot=..., tilt=...)`. Unless the user explicitly asks for multi-axis/non-planar kinematics, keep `"Cartesian"`.

---

## 5. Printability & Toolpath Design Guidelines

1. **Choose continuous spiral vs. discrete layers**:
   - **Single-wall vessels / vases / lampshades / boxes**: Prefer a single continuous spiral `gc.Path` where `z` rises smoothly by `LAYER_HEIGHT` per revolution (`theta = np.linspace(0, 2 * np.pi * turns, points)`). This eliminates Z-seams and travel moves.
   - **Multi-wall, solid, or multi-island parts**: Build layer-by-layer (`for layer in range(1, total_layers + 1):`), appending outer wall, inner walls (`Transform.offset`), and infill (`line_infill` / `gyroid_infill`) per layer in ascending Z order.
2. **Standard build order**:
   - Skirt (optional priming loop around layer 1) → bottom layers → walls & infill from bottom to top.
3. **Avoid print defects**:
   - **Overhangs**: Keep horizontal outward step per layer small relative to nozzle width (ideally `<= 0.35 * nozzle_diameter` per layer for fully supported beads; avoid `>= 1.0 * nozzle_diameter` without bridging/support).
   - **Layer height vs. nozzle**: Keep `layer_height <= 0.75 * nozzle_diameter` (typically `0.5 * nozzle_diameter` for standard prints).
   - **Volumetric flow rate**:
     $$Q = d_{\text{nozzle}} \cdot h_{\text{layer}} \cdot m_{\text{extrusion}} \cdot \frac{v_{\text{print}}}{60} \quad [\text{mm}^3/\text{s}]$$
     Keep $Q \le 10\text{ mm}^3/\text{s}$ for reliable melting (avoid exceeding $25\text{ mm}^3/\text{s}$). When using large nozzles (e.g., `0.8–1.2 mm`) or thick layers, reduce `print_speed` accordingly (e.g., `300–1200` mm/min).
   - **Cooling / minimum layer time**: Ensure each layer takes enough time to solidify (ideally `>= 10 s`; avoid `< 2 s` revisit times on narrow tips—slow down `print_speed` or increase `fan_speed` on small perimeters).
   - **Collision & double extrusion**: Do not extrude two paths directly on top of each other at the same Z height (keep adjacent tracks separated by roughly `nozzle_diameter`, or `>= 0.5 * bead_width`).
   - **Travel moves**: When jumping between separate islands or across printed walls, enable `retraction: True` and `z_hop: True` (globally or per path) to prevent stringing and nozzle collisions.
4. **Vectorize & manage resolution**:
   - Use `numpy` vectorized operations rather than appending points one by one in Python loops.
   - Keep segment lengths practical (~`0.2–1.0 mm`, e.g., `120–720` points per circular layer). Avoid generating millions of points, which slows execution and bloats G-code.
   - Expose key geometric parameters (dimensions, layer height, wall count, wave amplitudes, frequencies) as clearly named top-level constants so the user can easily tune them.

---

## 6. Idiomatic Patterns

### Pattern A: Continuous Spiral Vase (Skirt + Spiral Bottom + Continuous Wall)

```python
"""Parametric spiral vase. Dimensions in mm."""

from copy import deepcopy
import numpy as np
import gcoordinator as gc

SETTINGS = deepcopy(gc.get_settings())
SETTINGS["Print"]["nozzle"]["nozzle_diameter"] = 0.8
SETTINGS["Print"]["layer"]["layer_height"] = 0.4
SETTINGS["Print"]["speed"]["print_speed"] = 1200
SETTINGS["Print"]["speed"]["travel_speed"] = 5000
SETTINGS["Print"]["fan_speed"]["fan_speed"] = 180
SETTINGS["Print"]["temperature"]["nozzle_temperature"] = 215
SETTINGS["Print"]["temperature"]["bed_temperature"] = 60
gc.set_settings(SETTINGS)

LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]
TOTAL_LAYERS = 150
BASE_RADIUS = 30.0
TOP_RADIUS = 42.0
WAVE_AMP = 2.0
WAVE_FREQ = 8
POINTS_PER_TURN = 240
INFILL_STEP = 0.8


def radius_at(progress):
    return BASE_RADIUS + (TOP_RADIUS - BASE_RADIUS) * progress


def polar_path(theta, radius, z, **kwargs) -> gc.Path:
    return gc.Path(radius * np.cos(theta), radius * np.sin(theta), z, **kwargs)


def create_skirt() -> gc.Path:
    theta = np.linspace(0, 2 * np.pi, 180)
    r = BASE_RADIUS + WAVE_AMP + 5.0
    return polar_path(theta, r, np.full_like(theta, LAYER_HEIGHT), print_speed=800, fan_speed=0)


def create_bottom() -> gc.Path:
    turns = max(int(BASE_RADIUS / INFILL_STEP), 1)
    points = turns * 90
    theta = np.linspace(0, 2 * np.pi * turns, points)
    r = np.linspace(0, BASE_RADIUS, points)
    return polar_path(theta, r, np.full_like(theta, LAYER_HEIGHT), print_speed=800, fan_speed=0)


def create_wall() -> gc.Path:
    turns = TOTAL_LAYERS - 1
    points = turns * POINTS_PER_TURN
    theta = np.linspace(0, 2 * np.pi * turns, points)
    progress = np.linspace(0.0, 1.0, points)
    z = np.linspace(LAYER_HEIGHT, TOTAL_LAYERS * LAYER_HEIGHT, points)
    r = radius_at(progress) + WAVE_AMP * np.sin(WAVE_FREQ * theta + 2 * np.pi * progress)
    return polar_path(theta, r, z)


full_object = [create_skirt(), create_bottom(), create_wall()]
```

### Pattern B: Discrete Layers with Offset Perimeters & Infill (`line_infill` / `gyroid_infill`)

```python
"""Solid cylinder with 2 perimeters and alternating / gyroid infill. Dimensions in mm."""

from copy import deepcopy
import numpy as np
import gcoordinator as gc

SETTINGS = deepcopy(gc.get_settings())
SETTINGS["Print"]["nozzle"]["nozzle_diameter"] = 0.4
SETTINGS["Print"]["layer"]["layer_height"] = 0.2
SETTINGS["Print"]["speed"]["print_speed"] = 1800
SETTINGS["Print"]["travel_option"]["retraction"] = True
SETTINGS["Print"]["travel_option"]["z_hop"] = True
SETTINGS["Print"]["travel_option"]["z_hop_distance"] = 0.6
gc.set_settings(SETTINGS)

NOZZLE = SETTINGS["Print"]["nozzle"]["nozzle_diameter"]
LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]
TOTAL_LAYERS = 40
BOTTOM_LAYERS = 3
RADIUS = 20.0
POINTS = 180

full_object = []
theta = np.linspace(0, 2 * np.pi, POINTS)  # CCW closed loop (first == last)

for layer in range(1, TOTAL_LAYERS + 1):
    z = np.full(POINTS, layer * LAYER_HEIGHT)
    outer = gc.Path(RADIUS * np.cos(theta), RADIUS * np.sin(theta), z)
    inner = gc.Transform.offset(outer, -NOZZLE)  # negative = inward for CCW loop

    if layer <= BOTTOM_LAYERS:
        angle = 0.0 if layer % 2 else np.pi / 2
        infill = gc.line_infill(inner, infill_distance=NOZZLE, angle=angle)
    else:
        infill = gc.gyroid_infill(inner, infill_distance=6.0)

    if layer == 1:
        outer.print_speed = 900
        inner.print_speed = 900
        infill.print_speed = 900
        outer.fan_speed = 0
        inner.fan_speed = 0
        infill.fan_speed = 0

    full_object.extend([outer, inner, infill])
```
