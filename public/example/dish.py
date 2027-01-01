"""Flared dish with a wavy rim. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

SETTINGS = {
    "Print": {
        "nozzle": {"nozzle_diameter": 1.2, "filament_diameter": 1.75},
        "layer": {"layer_height": 0.8},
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

TOTAL_LAYERS = 50
LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]
BOTTOM_LAYERS = 1
BASE_RADIUS = 20
TOP_RADIUS = 50
WAVE_AMPLITUDE = 2
WAVE_FREQUENCY = 40
WAVE_PHASE_SHIFT = 0.5
SPIRAL_POINTS_PER_TURN = 120
INFILL_DISTANCE = 0.8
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
    radius = radius_at(BOTTOM_LAYERS) + WAVE_AMPLITUDE
    return polar_path(theta, radius + SKIRT_OFFSET, np.full_like(theta, LAYER_HEIGHT))


def create_bottom() -> gc.Path:
    outer_radius = radius_at(BOTTOM_LAYERS) + WAVE_AMPLITUDE
    turns = int(outer_radius / INFILL_DISTANCE)
    points = turns * SPIRAL_POINTS_PER_TURN
    theta = np.linspace(0, 2 * np.pi * turns, points)
    radius = np.linspace(0, outer_radius, points)
    return polar_path(theta, radius, np.full_like(theta, LAYER_HEIGHT))


def create_wall() -> gc.Path:
    turns = TOTAL_LAYERS - BOTTOM_LAYERS
    points = turns * WALL_POINTS_PER_LAYER
    theta = np.linspace(0, 2 * np.pi * turns, points)
    # Rise one layer per turn to keep the wall continuous.
    layers = np.linspace(BOTTOM_LAYERS, TOTAL_LAYERS, points)
    z = np.linspace(BOTTOM_LAYERS * LAYER_HEIGHT, TOTAL_LAYERS * LAYER_HEIGHT, points)

    wave = WAVE_AMPLITUDE * np.cos(theta * (WAVE_FREQUENCY + WAVE_PHASE_SHIFT))
    return polar_path(theta, radius_at(layers) + wave, z)


full_object = [create_skirt(), create_bottom(), create_wall()]
