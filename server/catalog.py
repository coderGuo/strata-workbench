from functools import lru_cache
from pathlib import Path, PurePosixPath
from threading import RLock
import json
import math
import os
import re

import numpy as np
import pyvista as pv
from defusedxml.ElementTree import parse

from . import demo, groundwater

DATA = Path(os.environ.get("STRATA_DATA", ".strata")).resolve()
DATA.mkdir(parents=True, exist_ok=True)
BUILTINS = {case["id"]: (case, get_mesh) for case, get_mesh in (
    (demo.define_case(), demo.mesh_for), (groundwater.define_case(), groundwater.mesh_for),
)}
COLORS = ["#729abf", "#64b3a9", "#e5a15d", "#bfa393", "#9b89cf", "#79ae83"]
ALLOWED = {".vtu", ".vtp", ".pvtu", ".pvd"}
PROFILE = "strata.json"
STAGE = re.compile(r"(?<![a-zA-Z0-9])S(\d+)(?!\d)", re.I)
VTK_TYPES = {"pvd": {"Collection"}, "pvtu": {"PUnstructuredGrid"}}
REGISTRY_LOCK = RLock()


def safe_path(raw):
    path = PurePosixPath(raw.replace("\\", "/"))
    if (path.is_absolute() or not path.parts or ":" in raw or "\x00" in raw
            or any(part == ".." for part in path.parts)):
        raise ValueError("目录索引包含无效相对路径")
    return path


def index(root, filename, kind):
    doc = parse(root / filename).getroot()
    if doc.tag != "VTKFile" or doc.get("type") not in VTK_TYPES[kind]:
        raise ValueError(f"无法识别索引 {filename}")
    return doc


def relative_file(root, parent, raw, allowed):
    path = PurePosixPath(parent).parent / safe_path(raw)
    if path.suffix.lower() not in allowed or not (root / path).is_file():
        raise ValueError(f"索引引用的文件缺失或类型不支持：{path}")
    return str(path)


def pvtu_pieces(root, filename):
    doc = index(root, filename, "pvtu")
    pieces = [relative_file(root, filename, p.get("Source", ""), {".vtu"})
              for p in doc.findall("./PUnstructuredGrid/Piece")]
    if not pieces:
        raise ValueError(f"并行索引没有网格分片：{filename}")
    return pieces


def from_profile(root, filename, case_id, title):
    config = json.loads((root / filename).read_text(encoding="utf-8"))
    if not isinstance(config, dict) or not isinstance(config.get("steps"), list) or not config["steps"]:
        raise ValueError("strata.json 需要提供非空的 steps 列表。")
    stages = []
    seen = set()
    for order, item in enumerate(config["steps"]):
        if not isinstance(item, dict) or not isinstance(item.get("parts"), dict) or not item["parts"]:
            raise ValueError("每个配置阶段需要提供非空的 parts 对象。")
        step_id = str(item.get("id", f"S{order}"))
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,48}", step_id) or step_id in seen:
            raise ValueError(f"阶段 ID 重复或格式错误：{step_id}")
        seen.add(step_id)
        time = item.get("time")
        if time is not None and (not isinstance(time, (int, float)) or not math.isfinite(time)):
            raise ValueError(f"阶段 {step_id} 的时间必须是有限数值。")
        parts = {}
        for part, raw in item["parts"].items():
            if not isinstance(raw, str) or not part or len(part) > 120:
                raise ValueError(f"无效的对象映射：{part}")
            path = relative_file(root, filename, raw, {".vtu", ".vtp", ".pvtu"})
            if path.lower().endswith(".pvtu"):
                pvtu_pieces(root, path)
            parts[part] = path
        status = item.get("status", {})
        if not isinstance(status, dict) or any(value not in ("active", "inactive", "removed") for value in status.values()):
            raise ValueError(f"阶段 {step_id} 的对象状态无效。")
        stages.append({"id": step_id, "index": order, "label": str(item.get("label", step_id))[:100],
                       "time": time, "parts": parts, "status": status})
    metadata = {}
    for key in ("parts", "fields", "activeCells"):
        section = config.get(key, {})
        if not isinstance(section, dict) or any(not isinstance(value, dict) for value in section.values()):
            raise ValueError(f"strata.json 的 {key} 必须是对象映射。")
        metadata[key] = section
    for part, rule in metadata["activeCells"].items():
        values = rule.get("values")
        if not isinstance(rule.get("array"), str) or not isinstance(values, list) or not values:
            raise ValueError(f"{part} 的单元激活规则需要 array 和非空 values。")
        if any(not isinstance(value, (int, float)) or not math.isfinite(value) for value in values):
            raise ValueError(f"{part} 的单元激活值必须是有限数值。")
    if any("vector" in rule and not isinstance(rule["vector"], bool) for rule in metadata["fields"].values()):
        raise ValueError("字段的 vector 选项必须是 true 或 false。")
    return {"id": case_id, "title": str(config.get("title") or title)[:80], "demo": False, "steps": stages,
            "lengthUnit": str(config.get("lengthUnit", ""))[:16], "timeUnit": str(config.get("timeUnit", ""))[:16],
            "metadata": metadata}


def assemble_case(root, case_id, title):
    paths = sorted(p.relative_to(root).as_posix() for p in root.rglob("*")
                   if p.is_file() and (p.suffix.lower() in ALLOWED or p.name == PROFILE))
    profiles = [p for p in paths if PurePosixPath(p).name == PROFILE]
    if len(profiles) > 1:
        raise ValueError("一个算例目录只需要一份 strata.json 配置。")
    if profiles:
        return from_profile(root, profiles[0], case_id, title)
    pvd = [p for p in paths if p.lower().endswith(".pvd")]
    if len(pvd) > 1:
        raise ValueError("一次导入一个算例目录。当前目录里有多个 PVD 索引。")
    steps = {}
    if pvd:
        doc = index(root, pvd[0], "pvd")
        timed = {}
        for entry in doc.findall("./Collection/DataSet"):
            value = float(entry.get("timestep", "0"))
            if not math.isfinite(value):
                raise ValueError("PVD 时间值必须是有限数字")
            filename = relative_file(root, pvd[0], entry.get("file", ""), {".vtu", ".vtp", ".pvtu"})
            if filename.lower().endswith(".pvtu"):
                pvtu_pieces(root, filename)
            group = entry.get("group") or ""
            part = entry.get("part") or "0"
            name = f"{group} / {part}" if group else f"部件 {part}"
            time_parts = timed.setdefault(value, {})
            if name in time_parts:
                raise ValueError(f"PVD 在时间 {value:g} 重复定义 {name}")
            time_parts[name] = filename
        for i, (value, parts) in enumerate(sorted(timed.items())):
            steps[i] = {"parts": parts, "label": f"t = {value:g}", "time": value}
    else:
        referenced = set()
        for filename in paths:
            if filename.lower().endswith(".pvtu"):
                referenced.update(pvtu_pieces(root, filename))
        for filename in paths:
            if filename in referenced or PurePosixPath(filename).suffix.lower() not in ALLOWED:
                continue
            path = PurePosixPath(filename)
            stage = next((STAGE.fullmatch(folder) for folder in path.parts[:-1] if STAGE.fullmatch(folder)), None)
            stage = stage or STAGE.search(path.stem)
            number = int(stage.group(1)) if stage else 0
            part = re.sub(r"[_\-. ]+", "_", STAGE.sub("", path.stem)).strip("_") or "网格"
            stable_folders = [x for x in path.parts[1:-1] if not STAGE.fullmatch(x)]
            if stable_folders:
                part = "/".join([*stable_folders, part])
            step = steps.setdefault(number, {"label": f"阶段 S{number}", "time": None, "parts": {}})
            if part in step["parts"]:
                raise ValueError(f"S{number} 里存在重名部件 {part}，请使用 PVD 指定部件。")
            step["parts"][part] = filename
    if not steps:
        raise ValueError("目录中没有可读取的 VTU、VTP 或 PVD 数据集。")
    ordered = [{"id": f"S{i}", "index": order, **step} for order, (i, step) in enumerate(sorted(steps.items()))]
    return {"id": case_id, "title": title, "demo": False, "steps": ordered}


@lru_cache(maxsize=64)
def read_mesh(filename):
    result = pv.read(filename)
    if not isinstance(result, pv.DataSet):
        raise ValueError("数据文件未返回单个 VTK 网格")
    return result


def mesh_for(case, step, part):
    if case["demo"]:
        return BUILTINS[case["id"]][1](step["index"], part)
    path = str(DATA / case["id"] / step["parts"][part])
    rule = case.get("metadata", {}).get("activeCells", {}).get(part)
    if rule:
        return active_mesh(path, rule["array"], tuple(rule["values"]))
    return read_mesh(path)


@lru_cache(maxsize=64)
def active_mesh(path, array, accepted):
    original = read_mesh(path)
    if array not in original.cell_data or np.asarray(original.cell_data[array]).ndim != 1:
        raise ValueError(f"{Path(path).name} 缺少激活状态单元数组 {array}。")
    return original.extract_cells(np.isin(original.cell_data[array], accepted))


def read_case(case_id):
    if case_id in BUILTINS:
        return BUILTINS[case_id][0]
    if not re.fullmatch(r"[a-f0-9]{12}", case_id):
        raise KeyError(case_id)
    with (DATA / case_id / "catalog.json").open(encoding="utf-8") as file:
        return json.load(file)


def lookup(case_id, step_id, part=None):
    case = read_case(case_id)
    step = next((step for step in case["steps"] if step["id"] == step_id), None)
    if step is None or (part is not None and part not in step["parts"]):
        raise KeyError(step_id)
    return case, step


def field_array(mesh, key):
    association, _, name = key.partition(":")
    if association not in ("point", "cell") or not name:
        return None, None
    data = mesh.point_data if association == "point" else mesh.cell_data
    if name not in data:
        return None, association
    arr = np.asarray(data[name])
    if arr.dtype.kind not in "biuf" or arr.ndim not in (1, 2):
        return None, association
    return arr, association


def data_field(mesh, key, component):
    arr, association = field_array(mesh, key)
    if arr is None:
        return None, association
    if arr.ndim == 1:
        return (arr if component in (0, -1) else None), association
    if component == -1:
        return np.linalg.norm(arr.astype(float), axis=1), association
    if not 0 <= component < arr.shape[1]:
        return None, association
    return arr[:, component], association


def limits(values):
    finite = values[np.isfinite(values)]
    return [float(finite.min()), float(finite.max())] if finite.size else None


def mesh_fields(mesh):
    result = {}
    for association, collection in [("point", mesh.point_data), ("cell", mesh.cell_data)]:
        for name in collection.keys():
            if name.startswith("vtk"):
                continue
            arr = np.asarray(collection[name])
            if arr.dtype.kind not in "biuf" or arr.ndim not in (1, 2):
                continue
            count = 1 if arr.ndim == 1 else arr.shape[1]
            if not count or count > 32:
                continue
            key = f"{association}:{name}"
            indices = list(range(count)) + ([-1] if count > 1 else [])
            ranges = {str(i): limits(data_field(mesh, key, i)[0]) for i in indices}
            result[key] = {"id": key, "label": name, "unit": "", "association": association,
                           "components": count, "ranges": ranges}
    return result


def merge_ranges(target, incoming):
    for component, limits_ in incoming.items():
        if limits_ is None:
            continue
        previous = target.get(component)
        target[component] = limits_ if previous is None else [
            min(previous[0], limits_[0]), max(previous[1], limits_[1])]


@lru_cache(maxsize=12)
def manifest(case_id):
    case = read_case(case_id)
    steps = []
    inventory = {}
    fields = {}
    part_meta = case.get("metadata", {}).get("parts", {})
    field_meta = case.get("metadata", {}).get("fields", {})
    for step in case["steps"]:
        step_parts = []
        step_fields = {}
        bounds = None
        for part in step["parts"]:
            mesh = mesh_for(case, step, part)
            if not mesh.n_points or not mesh.n_cells:
                continue
            arrays = mesh_fields(mesh)
            if part not in inventory:
                default_color = COLORS[len(inventory) % len(COLORS)]
                configured = part_meta.get(part, {})
                configured_color = configured.get("color")
                color = configured_color if isinstance(configured_color, str) and re.fullmatch(
                    r"#[0-9a-fA-F]{6}", configured_color) else default_color
                label, kind = str(configured.get("label", part)), str(configured.get("kind", "mesh"))
                inventory[part] = {"id": part, "label": label, "color": color, "kind": kind}
            for key, spec in arrays.items():
                if key in field_meta:
                    configured = field_meta[key]
                    spec["label"] = str(configured.get("label", spec["label"]))
                    spec["unit"] = str(configured.get("unit", spec["unit"]))
                update = fields.setdefault(key, {**spec, "ranges": {}})
                update["components"] = max(update["components"], spec["components"])
                merge_ranges(update["ranges"], spec["ranges"])
                merge_ranges(step_fields.setdefault(key, {}), spec["ranges"])
            b = [float(v) for v in mesh.bounds]
            finite_bounds = all(math.isfinite(v) for v in b)
            if finite_bounds:
                bounds = b if bounds is None else [(min if i % 2 == 0 else max)(value, bounds[i])
                                                    for i, value in enumerate(b)]
            step_parts.append({"id": part, "cells": mesh.n_cells, "points": mesh.n_points,
                               "bounds": b if finite_bounds else None,
                               "fields": list(arrays),
                               "vectors": [key for key, item in arrays.items()
                                           if item["components"] == 3 and field_meta.get(key, {}).get("vector") is not False],
                               "ranges": {key: item["ranges"] for key, item in arrays.items()}})
        steps.append({**{k: v for k, v in step.items() if k != "parts"}, "parts": step_parts,
                      "bounds": bounds, "ranges": step_fields})
    properties = ("id", "title", "demo", "category", "sequenceLabel", "stepLabel", "timeUnit", "lengthUnit", "defaultView")
    return {**{key: case[key] for key in properties if key in case}, "steps": steps,
            "parts": list(inventory.values()), "fields": list(fields.values())}
