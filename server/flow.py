"""Geometry for independent, instantaneous vector field overlays."""

import numpy as np
import pyvista as pv


VECTOR = "StrataVector"
VALID = "StrataVectorValid"


def sample_ids(available, count):
    if len(available) <= count:
        return available
    return np.random.default_rng(27).choice(available, count, replace=False)


def arrows(mesh, vectors, association, count, scale, length):
    valid = np.isfinite(vectors).all(axis=1) & np.any(vectors != 0, axis=1)
    ids = sample_ids(np.flatnonzero(valid), count)
    if not ids.size:
        return pv.PolyData()
    points = mesh.points if association == "point" else mesh.cell_centers().points
    seeds = pv.PolyData(np.asarray(points)[ids])
    directions = vectors[ids]
    # Scale before normalization so very small nonzero vectors still have a direction.
    directions = directions / np.max(np.abs(directions), axis=1, keepdims=True)
    seeds[VECTOR] = directions / np.linalg.norm(directions, axis=1, keepdims=True)
    arrow = pv.Arrow(tip_resolution=7, shaft_resolution=6, shaft_radius=.045, tip_radius=.125)
    return seeds.glyph(orient=VECTOR, scale=False, factor=length * .04 * scale, geom=arrow)


def disk_seeds(count, origin, radius, axis):
    axis_indexes = [i for i, key in enumerate("xyz") if key != axis]
    indices = np.arange(count)
    angles = indices * (np.pi * (3 - np.sqrt(5)))
    distances = radius * np.sqrt(indices / max(count - 1, 1))
    points = np.repeat(np.asarray([origin], dtype=float), count, axis=0)
    points[:, axis_indexes] += np.column_stack((distances * np.cos(angles), distances * np.sin(angles)))
    return points


def streamlines(mesh, vectors, association, count, length, direction, disk):
    valid = np.isfinite(vectors).all(axis=1)
    if not np.any(vectors[valid] != 0):
        return pv.PolyData()

    # Build a private dataset with just the vector needed by the integrator.
    grid = mesh.copy(deep=False)
    for collection in (grid.point_data, grid.cell_data):
        for name in list(collection):
            if name != "vtkGhostType":
                del collection[name]
    attributes = grid.point_data if association == "point" else grid.cell_data
    attributes[VECTOR] = vectors
    if not valid.all():
        attributes[VALID] = valid.astype(np.uint8)
        grid = grid.threshold(.5, scalars=VALID, preference=association, all_scalars=True)
    if not grid.n_cells:
        return pv.PolyData()
    if association == "cell":
        grid = grid.cell_data_to_point_data()
    if disk:
        with np.errstate(over="ignore"):
            points = disk_seeds(count if disk[1] else 1, *disk)
        points = points[np.isfinite(points).all(axis=1)]
        if not len(points):
            return pv.PolyData()
    else:
        centers = grid.cell_centers().points
        points = np.asarray(centers)[sample_ids(np.arange(len(centers)), count)]
    seeds = pv.PolyData(points)
    return grid.streamlines_from_source(
        seeds, vectors=VECTOR, integration_direction=direction, integrator_type=45,
        interpolator_type="cell", max_length=2 * length, max_steps=500,
        terminal_speed=1e-5 * float(np.max(np.abs(vectors[valid]))), compute_vorticity=False,
    )
