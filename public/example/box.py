"""Box with zigzag bottom infill and a continuous wall. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

SETTINGS = {
    "Print": {
        "nozzle": {"nozzle_diameter": 1.2, "filament_diameter": 1.75},
        "layer": {"layer_height": 1.0},
        "speed": {"print_speed": 300, "travel_speed": 5000},
        "origin": {"x": 90, "y": 90},
        "fan_speed": {"fan_speed": 0},
        "temperature": {"nozzle_temperature": 250, "bed_temperature": 75},
        "travel_option": {
            "retraction": False,
            "retraction_distance": 2.0,
            "unretraction_distance": 2.0,
            "z_hop": False,
            "z_hop_distance": 3,
        },
        "extrusion_option": {"extrusion_multiplier": 1.0},
    },
    "Hardware": {
        "kinematics": "Cartesian",
        "bed_size": {"bed_size_x": 180, "bed_size_y": 180, "bed_size_z": 180},
    },
}

gc.set_settings(SETTINGS)

TOTAL_LAYERS = 28
LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]

# Measure width and depth from the center to each edge.
BASE_WIDTH = 40
BASE_DEPTH = 24
TOP_WIDTH = 40
TOP_DEPTH = 24
BOTTOM_LAYERS = 1
INFILL_DISTANCE = 1.2
BOTTOM_INSET = 0
WALL_POINTS_PER_SIDE = 2
SKIRT_OFFSET = 5
SKIRT_POINTS = 200


def size_at(layer):
    progress = layer / TOTAL_LAYERS
    width = BASE_WIDTH + (TOP_WIDTH - BASE_WIDTH) * progress
    depth = BASE_DEPTH + (TOP_DEPTH - BASE_DEPTH) * progress
    return width, depth


def create_skirt() -> gc.Path:
    width, depth = size_at(BOTTOM_LAYERS)
    width += SKIRT_OFFSET
    depth += SKIRT_OFFSET
    points = SKIRT_POINTS // 4
    horizontal = np.linspace(-width, width, points)
    vertical = np.linspace(-depth, depth, points)
    right = np.full(points, width)
    back = np.full(points, depth)
    x = np.concatenate([right, horizontal[::-1], -right, horizontal])
    y = np.concatenate([vertical, back, vertical[::-1], -back])
    return gc.Path(x, y, np.full_like(x, LAYER_HEIGHT))


def create_bottom() -> gc.Path:
    width, depth = size_at(BOTTOM_LAYERS)
    width -= BOTTOM_INSET
    depth -= BOTTOM_INSET
    lines = int(2 * width / INFILL_DISTANCE) + 1
    x = []
    y = []
    # Reverse direction on alternate lines to fill the base in one continuous pass.
    for line in range(lines):
        position = min(-width + line * INFILL_DISTANCE, width)
        x.extend([position, position])
        y.extend([-depth, depth] if line % 2 == 0 else [depth, -depth])
    return gc.Path(x, y, [LAYER_HEIGHT] * len(x))


def create_wall() -> gc.Path:
    # Trace right, back, left, then front, rising a quarter layer per side.
    t = np.linspace(0, 1, WALL_POINTS_PER_SIDE)
    x, y, z = [], [], []
    for layer in range(BOTTOM_LAYERS, TOTAL_LAYERS):
        for side in range(4):
            position = layer + (side + t) / 4
            width, depth = size_at(position)
            height = position * LAYER_HEIGHT
            if side == 0:
                side_x, side_y = width, depth * (2 * t - 1)
            elif side == 1:
                side_x, side_y = width * (1 - 2 * t), depth
            elif side == 2:
                side_x, side_y = -width, depth * (1 - 2 * t)
            else:
                side_x, side_y = width * (2 * t - 1), -depth

            x.append(side_x)
            y.append(side_y)
            z.append(height)
    return gc.Path(np.concatenate(x), np.concatenate(y), np.concatenate(z))


full_object = [create_skirt(), create_bottom(), create_wall()]
