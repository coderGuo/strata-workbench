"""Synthetic staged excavation data for exercising the viewer."""

from functools import lru_cache

import numpy as np
import pyvista as pv

PARTS = {
    "soil": ("土体", "#7799bb", "solid"),
    "walls": ("地下连续墙", "#79b7b6", "surface"),
    "anchors": ("锚杆", "#ee9d56", "line"),
    "building": ("邻近地下建筑", "#c6a999", "solid"),
}

FIELDS = {
    "point:displacement": ("位移", "mm"),
    "cell:stress": ("竖向应力", "kPa"),
    "cell:axial_force": ("锚杆轴力", "kN"),
}

STAGES = [
    "地应力平衡", "地连墙施工", "第一层开挖", "第一道锚杆激活",
    "第二层开挖", "第二道锚杆激活", "第三层开挖", "第三道锚杆激活",
    "第四层开挖", "第四道锚杆激活", "最后一层开挖",
]
DEPTHS = [0, 0, 2, 2, 4, 4, 6, 6, 8, 8, 10]


def define_case():
    steps = []
    for index, title in enumerate(STAGES):
        visible_parts = [part for part in PARTS if active(index, part)]
        steps.append({
            "id": f"S{index}", "label": title, "index": index, "time": None,
            "depth": DEPTHS[index], "parts": {part: None for part in visible_parts},
        })
    return {
        "id": "excavation", "title": "城市基坑开挖", "demo": True, "steps": steps,
        "category": "岩土工程 / 分步开挖", "sequenceLabel": "施工阶段", "stepLabel": "施工阶段",
        "summary": "S0–S10 · 分阶段基坑演示", "lengthUnit": "m",
        "defaultView": {"stage": "S6", "field": "point:displacement", "part": "soil"},
        "metadata": {
            "parts": {key: dict(zip(("label", "color", "kind"), values)) for key, values in PARTS.items()},
            "fields": {key: dict(zip(("label", "unit"), values)) for key, values in FIELDS.items()},
        },
    }


def active(index, part):
    return index >= {"soil": 0, "walls": 1, "anchors": 3, "building": 0}[part]


def solid(x, y, z):
    return pv.RectilinearGrid(np.asarray(x), np.asarray(y), np.asarray(z)).cast_to_unstructured_grid()


def assemble(meshes):
    return pv.MultiBlock(meshes).combine(merge_points=False)


def line_mesh(lines):
    points = np.asarray(lines, dtype=float).reshape((-1, 3))
    cells = np.column_stack((np.full(len(lines), 2), np.arange(len(points)).reshape(-1, 2)))
    mesh = pv.PolyData()
    mesh.points = points
    mesh.lines = cells.ravel()
    return mesh


@lru_cache(maxsize=44)
def mesh_for(index, part):
    depth = DEPTHS[index]
    if part == "soil":
        x = [-24, -21, -18, -15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15, 18, 21, 24]
        y = [-18, -15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15, 18]
        z = list(range(-14, 1, 2))
        mesh = solid(x, y, z)
        a, b, c = mesh.cell_centers().points.T
        excavated = (abs(a) < 12) & (abs(b) < 9) & (c > -depth)
        mesh = mesh.extract_cells(~excavated)
    elif part == "walls":
        z = np.arange(-14, 0.01, 2)
        # Four embedded diaphragm wall segments. The rim separates the soil and excavation visually.
        mesh = assemble([
            solid(np.arange(-12, 12.1, 3), [-9.1, -8.7], z),
            solid(np.arange(-12, 12.1, 3), [8.7, 9.1], z),
            solid([-12.1, -11.7], np.arange(-9, 9.1, 3), z),
            solid([11.7, 12.1], np.arange(-9, 9.1, 3), z),
        ])
    elif part == "anchors":
        lines = []
        for z in [-1.6 - 2 * i for i in range((index - 1) // 2)]:
            for x in np.arange(-9, 10, 3):
                lines.append(((x, -8.74, z), (x + .4, -16.7, z - 1.7)))
                lines.append(((x, 8.74, z), (x + .4, 16.7, z - 1.7)))
            for y in np.arange(-6, 7, 3):
                lines.append(((-11.74, y, z), (-20, y + .2, z - 1.8)))
                lines.append(((11.74, y, z), (20, y + .2, z - 1.8)))
        mesh = line_mesh(lines)
    else:
        floors = [-3.8, -.3, 3.2, 6.7]
        pieces = [solid([14, 16.5, 19, 21.5], [1.5, 4, 6.5, 9], [z, z + .24]) for z in floors]
        for x in [14.25, 16.55, 18.85, 21.15]:
            for y in [1.75, 4.05, 6.35, 8.65]:
                pieces.append(solid([x - .15, x + .15], [y - .15, y + .15], [-3.6, 6.7]))
        pieces.append(solid([17.7, 19], [6.8, 8.7], [-3.6, 6.7]))
        mesh = assemble(pieces)

    x, y, z = mesh.points.T
    distance = np.maximum(np.abs(x) - 11, np.abs(y) - 8)
    influence = np.exp(-np.abs(distance) / 10) * np.exp(-((z + depth * .66) / 12) ** 2)
    amplitude = .2 + (depth / 10) * 23.8
    mesh.point_data["displacement"] = np.column_stack((
        -.32 * np.sign(x) * influence * amplitude,
        -.22 * np.sign(y) * influence * amplitude,
        -.85 * influence * amplitude,
    )).astype("float32")
    centers = mesh.cell_centers().points
    mesh.cell_data["stress"] = (8 + np.maximum(-centers[:, 2], 0) * 18 + depth * 2.6).astype("float32")
    if part == "anchors":
        mesh.cell_data["axial_force"] = (44 + depth * 8 + np.abs(centers[:, 0]) * 1.1).astype("float32")
    return mesh
