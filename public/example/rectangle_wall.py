"""Rectangular shell built from stacked outlines. Dimensions in mm."""

import gcoordinator as gc

TOTAL_LAYERS = 100
LAYER_HEIGHT = 0.2
WIDTH = 10.0
DEPTH = 10.0

# Return to the starting point to close the outline.
x = [0, WIDTH, WIDTH, 0, 0]
y = [0, 0, DEPTH, DEPTH, 0]
full_object = []
for layer in range(1, TOTAL_LAYERS + 1):
    z = [layer * LAYER_HEIGHT] * len(x)
    full_object.append(gc.Path(x, y, z))
