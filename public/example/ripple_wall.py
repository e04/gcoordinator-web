"""Wall with concentric ripples on the front face. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

SETTINGS = {
    "Print": {
        "nozzle": {"nozzle_diameter": 1.2, "filament_diameter": 1.75},
        "layer": {"layer_height": 1.0},
        "speed": {"print_speed": 300, "travel_speed": 5000},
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

TOTAL_LAYERS = 100
LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]

# Measure width and depth from the center to each edge.
BASE_WIDTH = 50
BASE_DEPTH = 5
TOP_WIDTH = 50
TOP_DEPTH = 5
START_LAYER = 1
WALL_POINTS_PER_SIDE = 120

RIPPLE_AMPLITUDE = 10.0
RIPPLE_WAVELENGTH = 10.0
RIPPLE_DAMPING = 0.03
RIPPLE_CENTER_X = 0.0
RIPPLE_CENTER_Z_RATIO = 0.5
RIPPLE_MAX_RATIO_TO_DEPTH = 5
RIPPLE_MIN_RADIUS = 4.0


def size_at(layer):
    progress = layer / TOTAL_LAYERS
    width = BASE_WIDTH + (TOP_WIDTH - BASE_WIDTH) * progress
    depth = BASE_DEPTH + (TOP_DEPTH - BASE_DEPTH) * progress
    return width, depth


def ripple_offset(x, z, depth):
    center_z = TOTAL_LAYERS * LAYER_HEIGHT * RIPPLE_CENTER_Z_RATIO
    distance = np.sqrt((x - RIPPLE_CENTER_X) ** 2 + (z - center_z) ** 2)
    # Set a minimum radius to avoid division by zero at the center.
    radius = np.maximum(distance, RIPPLE_MIN_RADIUS)
    wave_number = 2 * np.pi / RIPPLE_WAVELENGTH
    decay = np.exp(-RIPPLE_DAMPING * radius) / np.sqrt(radius)
    offset = RIPPLE_AMPLITUDE * decay * np.cos(wave_number * radius)
    limit = depth * RIPPLE_MAX_RATIO_TO_DEPTH
    return np.clip(offset, -limit, limit)


def create_wall() -> gc.Path:
    # Trace right, back, left, then front, rising a quarter layer per side.
    t = np.linspace(0, 1, WALL_POINTS_PER_SIDE)
    x, y, z = [], [], []
    for layer in range(START_LAYER, TOTAL_LAYERS):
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
                side_y = side_y - ripple_offset(side_x, height, depth)

            x.append(side_x)
            y.append(side_y)
            z.append(height)
    return gc.Path(np.concatenate(x), np.concatenate(y), np.concatenate(z))


full_object = [create_wall()]
