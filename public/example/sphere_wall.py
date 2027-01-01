"""Wall with a spherical indentation on the front face. Dimensions in mm."""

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
BASE_DEPTH = 6
TOP_WIDTH = 50
TOP_DEPTH = 6
START_LAYER = 1
WALL_POINTS_PER_SIDE = 120

SPHERE_RADIUS = 100
SPHERE_DISTANCE = 90


def size_at(layer):
    progress = layer / TOTAL_LAYERS
    width = BASE_WIDTH + (TOP_WIDTH - BASE_WIDTH) * progress
    depth = BASE_DEPTH + (TOP_DEPTH - BASE_DEPTH) * progress
    return width, depth


def sphere_inset(x, z):
    center_z = TOTAL_LAYERS * LAYER_HEIGHT / 2
    distance = np.sqrt(x**2 + (z - center_z) ** 2)
    # Indent only the part of the wall that intersects the sphere.
    surface = np.sqrt(np.maximum(SPHERE_RADIUS**2 - distance**2, 0))
    return np.maximum(surface - SPHERE_DISTANCE, 0)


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
                side_y = side_y + sphere_inset(side_x, height)

            x.append(side_x)
            y.append(side_y)
            z.append(height)
    return gc.Path(np.concatenate(x), np.concatenate(y), np.concatenate(z))


full_object = [create_wall()]
