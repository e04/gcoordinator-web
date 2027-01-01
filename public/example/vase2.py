"""Wavy vase that widens at the middle. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

SETTINGS = {
    "Print": {
        "nozzle": {"nozzle_diameter": 0.8, "filament_diameter": 1.75},
        "layer": {"layer_height": 0.5},
        "speed": {"print_speed": 1000, "travel_speed": 5000},
        "origin": {"x": 90, "y": 90},
        "fan_speed": {"fan_speed": 128},
        "temperature": {"nozzle_temperature": 220, "bed_temperature": 50},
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

TOTAL_LAYERS = 160
LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]
BASE_RADIUS = 20
MAX_RADIUS = 50
PEAK_LAYER = 80
SMOOTHNESS = 0.4
WAVE_AMPLITUDE = 1.2
WAVE_FREQUENCY = 50
WAVE_PHASE_SHIFT = 0.5
BOTTOM_LAYERS = 1
SPIRAL_POINTS_PER_TURN = 120
INFILL_DISTANCE = 1.2
WALL_POINTS_PER_LAYER = 720
WALL_SKIP_START_LAYERS = 3
WALL_SKIP_END_LAYERS = 3
SKIRT_OFFSET = 20
SKIRT_POINTS = 200

# Trim the steep sections at both ends of the profile.
START_LAYER = BOTTOM_LAYERS + WALL_SKIP_START_LAYERS
END_LAYER = TOTAL_LAYERS - WALL_SKIP_END_LAYERS


def radius_at(layer):
    # Scale each side of the profile so the angle reaches pi/2 at the widest layer.
    above_peak = (layer - PEAK_LAYER) / (TOTAL_LAYERS - PEAK_LAYER)
    angle = np.where(
        layer <= PEAK_LAYER,
        (layer / PEAK_LAYER) * (np.pi / 2),
        np.pi / 2 + above_peak * (np.pi / 2),
    )
    return BASE_RADIUS + (MAX_RADIUS - BASE_RADIUS) * np.sin(angle) ** SMOOTHNESS


def polar_path(theta, radius, z) -> gc.Path:
    return gc.Path(radius * np.cos(theta), radius * np.sin(theta), z)


def create_skirt() -> gc.Path:
    theta = np.linspace(0, 2 * np.pi, SKIRT_POINTS)
    radius = radius_at(BOTTOM_LAYERS) + WAVE_AMPLITUDE
    return polar_path(theta, radius + SKIRT_OFFSET, np.full_like(theta, LAYER_HEIGHT))


def create_bottom() -> gc.Path:
    outer_radius = radius_at(START_LAYER) + WAVE_AMPLITUDE
    turns = int(outer_radius / INFILL_DISTANCE)
    points = turns * SPIRAL_POINTS_PER_TURN
    theta = np.linspace(0, 2 * np.pi * turns, points)
    radius = np.linspace(0, outer_radius, points)
    return polar_path(theta, radius, np.full_like(theta, LAYER_HEIGHT))


def create_wall() -> gc.Path:
    turns = END_LAYER - START_LAYER
    if turns <= 0:
        return gc.Path(np.array([0]), np.array([0]), np.array([0]))
    points = turns * WALL_POINTS_PER_LAYER
    theta = np.linspace(0, 2 * np.pi * turns, points)
    # Start printing just above the base even when the profile is trimmed.
    layers = np.linspace(START_LAYER, END_LAYER, points)
    first_layer = BOTTOM_LAYERS + 1
    z = np.linspace(
        first_layer * LAYER_HEIGHT, (first_layer + turns) * LAYER_HEIGHT, points
    )

    wave = WAVE_AMPLITUDE * np.cos(theta * (WAVE_FREQUENCY + WAVE_PHASE_SHIFT))
    return polar_path(theta, radius_at(layers) + wave, z)


full_object = [create_skirt(), create_bottom(), create_wall()]
