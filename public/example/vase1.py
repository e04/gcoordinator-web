"""Vase with fine ridges over broad lobes. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

SETTINGS = {
    "Print": {
        "nozzle": {"nozzle_diameter": 1.2, "filament_diameter": 1.75},
        "layer": {"layer_height": 1.0},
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
BASE_RADIUS = 35
TOP_RADIUS = 35
WAVE_AMPLITUDE = 1
WAVE_FREQUENCY = 40
LOBE_AMPLITUDE = 5
LOBE_COUNT = 6
WAVE_PHASE_SHIFT = 0.5
BOTTOM_LAYERS = 1
SPIRAL_POINTS_PER_TURN = 120
INFILL_DISTANCE = 1.5
WALL_POINTS_PER_LAYER = 720
SKIRT_OFFSET = 5
SKIRT_POINTS = 200


def radius_at(layer):
    progress = layer / TOTAL_LAYERS
    return BASE_RADIUS + (TOP_RADIUS - BASE_RADIUS) * progress


def polar_path(theta, radius, z) -> gc.Path:
    return gc.Path(radius * np.cos(theta), radius * np.sin(theta), z)


def create_skirt() -> gc.Path:
    theta = np.linspace(0, 2 * np.pi, SKIRT_POINTS)
    radius = radius_at(BOTTOM_LAYERS) + WAVE_AMPLITUDE + LOBE_AMPLITUDE
    return polar_path(theta, radius + SKIRT_OFFSET, np.full_like(theta, LAYER_HEIGHT))


def create_bottom() -> gc.Path:
    base_radius = radius_at(BOTTOM_LAYERS)
    turns = int(base_radius / INFILL_DISTANCE)
    outer_radius = base_radius
    points = turns * SPIRAL_POINTS_PER_TURN
    theta = np.linspace(0, 2 * np.pi * turns, points)
    radius = np.linspace(0, outer_radius, points)
    # Gradually increase the wave amplitude to match the wall at the edge.
    strength = np.minimum(radius / base_radius, 1.0)
    angle = (theta % (2 * np.pi)) * LOBE_COUNT
    radius += LOBE_AMPLITUDE * np.sin(angle) * strength
    return polar_path(theta, radius, np.full_like(theta, LAYER_HEIGHT))


def create_wall() -> gc.Path:
    turns = TOTAL_LAYERS - BOTTOM_LAYERS
    points = turns * WALL_POINTS_PER_LAYER
    theta = np.linspace(0, 2 * np.pi * turns, points)
    # Rise one layer per turn to keep the wall continuous.
    layers = np.linspace(BOTTOM_LAYERS, TOTAL_LAYERS, points)
    z = np.linspace(BOTTOM_LAYERS * LAYER_HEIGHT, TOTAL_LAYERS * LAYER_HEIGHT, points)

    wave = WAVE_AMPLITUDE * np.cos(theta * (WAVE_FREQUENCY + WAVE_PHASE_SHIFT))
    phase = (layers - BOTTOM_LAYERS) * WAVE_PHASE_SHIFT * 0.1
    lobes = LOBE_AMPLITUDE * np.sin(theta * LOBE_COUNT + phase)
    return polar_path(theta, radius_at(layers) + wave + lobes, z)


full_object = [create_skirt(), create_bottom(), create_wall()]
