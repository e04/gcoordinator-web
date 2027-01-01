"""Vase with a wave pattern that shifts in phase with height. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

TOTAL_LAYERS = 100
LAYER_HEIGHT = 0.8
BASE_RADIUS = 35
TOP_RADIUS = 35
WAVE_AMPLITUDE = 1
WAVE_FREQUENCY = 60
LOBE_AMPLITUDE = 3
LOBE_COUNT = 2
PHASE_INVERSION_LAYERS = 50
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
    turns = int(base_radius / INFILL_DISTANCE) + 1
    outer_radius = turns * INFILL_DISTANCE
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

    # Peaks and troughs swap halfway through each cycle, then swap back.
    cycle = (layers - BOTTOM_LAYERS) / PHASE_INVERSION_LAYERS
    phase = np.pi * np.sin(np.pi * cycle) ** 2
    wave = WAVE_AMPLITUDE * np.cos(theta * WAVE_FREQUENCY + phase)
    lobes = LOBE_AMPLITUDE * np.sin(theta * LOBE_COUNT + phase)
    return polar_path(theta, radius_at(layers) + wave + lobes, z)


full_object = [create_skirt(), create_bottom(), create_wall()]
