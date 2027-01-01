"""Cylinder with crosshatched bottom infill and a spiral wall. Dimensions in mm."""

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

TOTAL_LAYERS = 50
LAYER_HEIGHT = SETTINGS["Print"]["layer"]["layer_height"]
BASE_RADIUS = 40
TOP_RADIUS = 40
BOTTOM_LAYERS = 2
INFILL_DISTANCE = 2.0
WALL_POINTS_PER_LAYER = 720
SKIRT_OFFSET = 5
SKIRT_POINTS = 200


def radius_at(layer):
    progress = layer / TOTAL_LAYERS
    return BASE_RADIUS + (TOP_RADIUS - BASE_RADIUS) * progress


def circle_path(radius: float, layer: int, points: int) -> gc.Path:
    theta = np.linspace(0, 2 * np.pi, points)
    z = np.full_like(theta, layer * LAYER_HEIGHT)
    return gc.Path(radius * np.cos(theta), radius * np.sin(theta), z)


def create_wall() -> gc.Path:
    turns = TOTAL_LAYERS - BOTTOM_LAYERS
    points = WALL_POINTS_PER_LAYER * turns
    theta = np.linspace(0, 2 * np.pi * turns, points)
    layers = np.linspace(BOTTOM_LAYERS, TOTAL_LAYERS, points)
    radius = radius_at(layers)
    return gc.Path(
        radius * np.cos(theta), radius * np.sin(theta), layers * LAYER_HEIGHT
    )


start_radius = radius_at(BOTTOM_LAYERS)
skirt = circle_path(start_radius + SKIRT_OFFSET, 1, SKIRT_POINTS)
bottom_walls = []
bottom_infill = []
for layer in range(1, BOTTOM_LAYERS + 1):
    bottom_walls.append(circle_path(radius_at(layer), layer, WALL_POINTS_PER_LAYER))
    # Keep the infill radius fixed and rotate the lines 90 degrees per layer.
    outline = circle_path(start_radius, layer, WALL_POINTS_PER_LAYER)
    angle = 0 if layer % 2 else np.pi / 2
    infill = gc.line_infill(outline, infill_distance=INFILL_DISTANCE, angle=angle)
    bottom_infill.append(infill)

full_object = [skirt, *bottom_walls, *bottom_infill, create_wall()]
