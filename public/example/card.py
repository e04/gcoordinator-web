"""Thin box with overlapping ripples on all four sides. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

SETTINGS = {
    "Print": {
        "nozzle": {"nozzle_diameter": 1.2, "filament_diameter": 1.75},
        "layer": {"layer_height": 1.0},
        "speed": {"print_speed": 200, "travel_speed": 5000},
        "origin": {"x": 90, "y": 90},
        "fan_speed": {"fan_speed": 0},
        "temperature": {"nozzle_temperature": 270, "bed_temperature": 80},
        "travel_option": {
            "retraction": False,
            "retraction_distance": 2.0,
            "unretraction_distance": 2.0,
            "z_hop": False,
            "z_hop_distance": 3,
        },
        "extrusion_option": {"extrusion_multiplier": 1.5},
    },
    "Hardware": {
        "kinematics": "Cartesian",
        "bed_size": {"bed_size_x": 180, "bed_size_y": 180, "bed_size_z": 180},
    },
}

gc.set_settings(SETTINGS)

TOTAL_LAYERS = 96
LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]

# Measure width and depth from the center to each edge.
BASE_WIDTH = 29.5
BASE_DEPTH = 2.5
TOP_WIDTH = 29.5
TOP_DEPTH = 2.5
BOTTOM_LAYERS = 1
INFILL_DISTANCE = 1.5
BOTTOM_INSET = 0
WALL_POINTS_PER_SIDE = 120

RIPPLE_WAVELENGTH = 5.0
RIPPLE_DAMPING = 0.03
RIPPLE_MAX_RATIO_TO_DEPTH = 5
RIPPLE_MIN_RADIUS = 1

RIPPLE_SOURCES = [
    {"center_x": -8.0, "center_z_ratio": 0.35, "amplitude": 1.0},
    {"center_x": 6.0, "center_z_ratio": 0.65, "amplitude": 0.8},
    {"center_x": -2.0, "center_z_ratio": 0.80, "amplitude": 0.6},
    {"center_x": 12.0, "center_z_ratio": 0.25, "amplitude": 0.7},
]


def size_at(layer):
    progress = layer / TOTAL_LAYERS
    width = BASE_WIDTH + (TOP_WIDTH - BASE_WIDTH) * progress
    depth = BASE_DEPTH + (TOP_DEPTH - BASE_DEPTH) * progress
    return width, depth


def create_bottom() -> gc.Path:
    width, depth = size_at(0)
    width -= BOTTOM_INSET
    depth -= BOTTOM_INSET
    lines = int(2 * depth / INFILL_DISTANCE) + 1
    points = max(int(4 * width / INFILL_DISTANCE), 10)
    forward = np.linspace(-width, width, points)
    backward = np.linspace(width, -width, points)

    x, y, z = [], [], []
    for layer in range(1, BOTTOM_LAYERS + 1):
        for line in range(lines):
            position = min(-depth + line * INFILL_DISTANCE, depth)
            x.append(forward if line % 2 == 0 else backward)
            y.append(np.full(points, position))
            z.append(np.full(points, layer * LAYER_HEIGHT))
    return gc.Path(np.concatenate(x), np.concatenate(y), np.concatenate(z))


def ripple_offset(x, z, depth):
    wave_number = 2 * np.pi / RIPPLE_WAVELENGTH
    offset = np.zeros_like(x)
    # Sum the ripples before limiting their amplitude based on depth.
    for source in RIPPLE_SOURCES:
        center_z = TOTAL_LAYERS * LAYER_HEIGHT * source["center_z_ratio"]
        distance = np.sqrt((x - source["center_x"]) ** 2 + (z - center_z) ** 2)
        radius = np.maximum(distance, RIPPLE_MIN_RADIUS)
        decay = np.exp(-RIPPLE_DAMPING * radius) / np.sqrt(radius)
        offset += source["amplitude"] * decay * np.cos(wave_number * radius)

    limit = depth * RIPPLE_MAX_RATIO_TO_DEPTH
    return np.clip(offset, -limit, limit)


def create_wall() -> gc.Path:
    # Trace right, back, left, then front, rising a quarter layer per side.
    normals = [(1, 0), (0, 1), (-1, 0), (0, -1)]
    t = np.linspace(0, 1, WALL_POINTS_PER_SIDE)
    x, y, z = [], [], []
    for layer in range(BOTTOM_LAYERS, TOTAL_LAYERS):
        for side, (nx, ny) in enumerate(normals):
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

            # Displace each face along its outward normal.
            offset = ripple_offset(side_x, height, depth)
            side_x = side_x + nx * offset
            side_y = side_y + ny * offset

            x.append(side_x)
            y.append(side_y)
            z.append(height)
    return gc.Path(np.concatenate(x), np.concatenate(y), np.concatenate(z))


full_object = [create_bottom(), create_wall()]
