"""Synthetic aquifer drawdown data for exercising the results viewer."""

from functools import lru_cache

import numpy as np
import pyvista as pv

from .demo import line_mesh


PARTS = {
    "aquifer": {"label": "含水层", "color": "#75a7bb", "kind": "solid"},
    "pump": {"label": "抽水井", "color": "#df914c", "kind": "line"},
    "observation": {"label": "观测井", "color": "#5d799a", "kind": "line"},
}


def define_case():
    days = (0, 1, 3, 7, 14, 30)
    steps = [
        {"id": f"T{i}", "index": i, "label": f"抽水后 {day} 天" if day else "初始水头",
         "time": day, "parts": dict.fromkeys(PARTS)}
        for i, day in enumerate(days)
    ]
    return {
        "id": "groundwater", "title": "地下水抽水降深", "demo": True, "steps": steps,
        "category": "地下水 / 含水层渗流", "sequenceLabel": "模拟时序", "stepLabel": "时间步", "timeUnit": "d",
        "summary": "0–30 天 · 抽水井与观测井", "lengthUnit": "m",
        "defaultView": {"stage": "T3", "field": "point:hydraulic_head", "part": "aquifer",
                        "probePoint": [16, 10, -10]},
        "metadata": {
            "parts": PARTS,
            "fields": {
                "point:hydraulic_head": {"label": "水头", "unit": "m"},
                "point:water_pressure": {"label": "孔隙水压力", "unit": "kPa"},
                "point:saturation": {"label": "饱和度", "unit": "％"},
                "point:darcy_velocity": {"label": "达西流速", "unit": "m/d"},
            },
        },
    }


@lru_cache(maxsize=18)
def mesh_for(index, part):
    if part != "aquifer":
        x, y = (0, 0) if part == "pump" else (16, 10)
        return line_mesh([((x, y, -18), (x, y, 3))]).tube(
            radius=.65 if part == "pump" else .4, n_sides=14)

    x, y, level = np.meshgrid(np.linspace(-52, 52, 33), np.linspace(-34, 34, 23),
                              np.linspace(0, 1, 10), indexing="ij")
    terrain = 1.1 * np.cos(x / 27) + .7 * np.sin(y / 16)
    z = -23 + level * (terrain + 23)
    mesh = pv.StructuredGrid(x, y, z).cast_to_unstructured_grid()
    x, y, z = np.asarray(mesh.points).T

    # A prescribed head field with region-wide flow and a growing drawdown near the well.
    drawdown = (0, 2.5, 4, 5.4, 6.4, 7.1)[index]
    spread_x, spread_y = 460., 290.
    influence = np.exp(-x ** 2 / spread_x - y ** 2 / spread_y)
    head = -.9 - .024 * x - drawdown * influence
    pressure_head = head - z
    conductivity = 1.15 + .85 * np.exp(-((z + 12) / 5) ** 2)
    mesh.point_data["hydraulic_head"] = head
    mesh.point_data["water_pressure"] = 9.81 * pressure_head
    mesh.point_data["saturation"] = 100 * (.16 + .84 * np.exp(np.minimum(pressure_head, 0) / 2))
    mesh.point_data["darcy_velocity"] = np.column_stack((
        conductivity * (.024 - 2 * x / spread_x * drawdown * influence),
        -conductivity * 2 * y / spread_y * drawdown * influence,
        np.zeros_like(x),
    ))
    return mesh
