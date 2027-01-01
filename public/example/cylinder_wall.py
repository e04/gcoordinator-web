"""Cylindrical shell built from stacked circles. Dimensions in mm."""

import numpy as np
import gcoordinator as gc

TOTAL_LAYERS = 100
LAYER_HEIGHT = 0.2
RADIUS = 10
WALL_POINTS_PER_LAYER = 100

# Reuse the circle coordinates and change only the height of each layer.
theta = np.linspace(0, 2 * np.pi, WALL_POINTS_PER_LAYER)
x = RADIUS * np.cos(theta)
y = RADIUS * np.sin(theta)
full_object = []
for layer in range(1, TOTAL_LAYERS + 1):
    z = np.full_like(theta, layer * LAYER_HEIGHT)
    full_object.append(gc.Path(x, y, z))
