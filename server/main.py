"""FastAPI transport for the Strata scientific results viewer."""

from pathlib import Path
from typing import Literal
import json
import math
import secrets
import shutil

import numpy as np
import pyvista as pv
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from vtkmodules.vtkFiltersGeometry import vtkGeometryFilter
from vtkmodules.vtkIOXML import vtkXMLPolyDataWriter

from . import catalog as cat
from . import flow

app = FastAPI(title="Strata Results API", version="1.0")
app.add_middleware(GZipMiddleware, minimum_size=1000)
VALUE = "StrataValue"


def not_found():
    return HTTPException(404, "算例、阶段或对象不存在")


def mesh_record(case_id, step, part):
    try:
        case, stage = cat.lookup(case_id, step, part)
        return cat.mesh_for(case, stage, part)
    except (KeyError, FileNotFoundError) as error:
        raise not_found() from error


def scalar_mesh(mesh, field, component):
    data, association = cat.data_field(mesh, field, component)
    result = mesh.copy(deep=False)
    if data is not None:
        collection = result.point_data if association == "point" else result.cell_data
        collection[VALUE] = np.asarray(data, dtype=np.float64)
        result.set_active_scalars(VALUE, preference=association)
    return result


def poly_response(poly):
    poly = poly.copy(deep=False)
    for collection in (poly.point_data, poly.cell_data):
        for name in list(collection.keys()):
            if name != VALUE:
                del collection[name]
    poly.field_data.clear()
    writer = vtkXMLPolyDataWriter()
    writer.SetInputData(poly)
    writer.SetDataModeToAscii()
    writer.WriteToOutputStringOn()
    if not writer.Write():
        raise HTTPException(500, "无法生成显示网格")
    xml = writer.GetOutputString()
    return Response(xml, media_type="application/vnd.vtk.vtp", headers={"Cache-Control": "private, max-age=300"})


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/cases")
def cases():
    output = [{key: case[key] for key in ("id", "title", "demo", "summary")}
              for case, _ in cat.BUILTINS.values()]
    for path in sorted(cat.DATA.glob("*/catalog.json")):
        with cat.REGISTRY_LOCK:
            with path.open(encoding="utf-8") as file:
                entry = json.load(file)
        output.append({key: entry[key] for key in ("id", "title", "demo")})
    return output


@app.get("/api/cases/{case_id}/manifest")
def case_manifest(case_id: str):
    try:
        return cat.manifest(case_id)
    except (KeyError, FileNotFoundError) as error:
        raise not_found() from error


@app.post("/api/cases/import", status_code=201)
def import_case(files: list[UploadFile] = File(), paths: list[str] = Form(), title: str = Form("")):
    if len(files) != len(paths) or len(files) > 400:
        raise HTTPException(400, "请一次导入一个算例目录，最多 400 个数据文件。")
    case_id = secrets.token_hex(6)
    destination = cat.DATA / case_id
    destination.mkdir()
    total = 0
    written = set()
    try:
        for file, original in zip(files, paths):
            path = cat.safe_path(original)
            if path.suffix.lower() not in cat.ALLOWED and path.name != cat.PROFILE:
                continue
            if path in written:
                raise ValueError(f"重复文件：{path}")
            written.add(path)
            target = destination / path
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("wb") as sink:
                while chunk := file.file.read(1024 * 1024):
                    total += len(chunk)
                    if total > 256 * 1024 * 1024:
                        raise ValueError("一次导入的数据总量上限为 256 MB。")
                    sink.write(chunk)
        case = cat.assemble_case(destination, case_id, title.strip()[:80] or "导入算例")
        temporary = destination / "catalog.tmp"
        temporary.write_text(json.dumps(case, ensure_ascii=False, allow_nan=False), encoding="utf-8")
        with cat.REGISTRY_LOCK:
            temporary.replace(destination / "catalog.json")
            result = cat.manifest(case_id)
            if not result["parts"]:
                raise ValueError("导入文件没有可显示的网格。")
    except (OSError, ValueError, RuntimeError, SyntaxError) as error:
        shutil.rmtree(destination, ignore_errors=True)
        cat.manifest.cache_clear()
        raise HTTPException(422, str(error)) from error
    finally:
        for file in files:
            file.file.close()
    return {"id": case["id"], "title": case["title"], "demo": False}


@app.get("/api/cases/{case_id}/steps/{step}/parts/{part:path}/surface")
def surface(case_id: str, step: str, part: str, field: str = "", component: int = -1):
    mesh = scalar_mesh(mesh_record(case_id, step, part), field, component)
    if isinstance(mesh, pv.PolyData):
        return poly_response(mesh)
    geometry = vtkGeometryFilter()
    geometry.SetInputData(mesh)
    geometry.Update()
    return poly_response(pv.wrap(geometry.GetOutput()))


@app.get("/api/cases/{case_id}/steps/{step}/parts/{part:path}/slice")
def get_slice(case_id: str, step: str, part: str, x: float, y: float, z: float,
              nx: float, ny: float, nz: float, field: str = "", component: int = -1):
    if not all(map(math.isfinite, [x, y, z, nx, ny, nz])) or max(abs(nx), abs(ny), abs(nz)) == 0:
        raise HTTPException(422, "请输入有效的切面原点和法向。")
    mesh = scalar_mesh(mesh_record(case_id, step, part), field, component)
    magnitude = math.hypot(nx, ny, nz)
    normal = (nx / magnitude, ny / magnitude, nz / magnitude)
    return poly_response(mesh.slice(normal=normal, origin=(x, y, z)))


@app.get("/api/cases/{case_id}/steps/{step}/parts/{part:path}/contour")
def contour(case_id: str, step: str, part: str, value: float, field: str, component: int = -1):
    if not math.isfinite(value):
        raise HTTPException(422, "请输入有效的等值面值。")
    mesh = scalar_mesh(mesh_record(case_id, step, part), field, component)
    if VALUE not in mesh.point_data:
        return poly_response(pv.PolyData())
    return poly_response(mesh.contour([value], scalars=VALUE))


@app.get("/api/cases/{case_id}/steps/{step}/parts/{part:path}/flow")
def get_flow(case_id: str, step: str, part: str, field: str,
             kind: Literal["arrows", "streamlines"] = "arrows",
             count: int = Query(80, ge=1, le=600),
             scale: float = Query(1, ge=.25, le=4),
             direction: Literal["forward", "backward", "both"] = "both",
             axis: Literal["x", "y", "z"] = "z",
             x: float | None = None, y: float | None = None, z: float | None = None,
             radius: float | None = None):
    try:
        case, stage = cat.lookup(case_id, step, part)
        mesh = cat.mesh_for(case, stage, part)
    except (KeyError, FileNotFoundError) as error:
        raise not_found() from error
    if stage.get("status", {}).get(part) in ("inactive", "removed"):
        return poly_response(pv.PolyData())
    vectors, association = cat.field_array(mesh, field)
    configured = case.get("metadata", {}).get("fields", {}).get(field, {})
    if vectors is None or vectors.ndim != 2 or vectors.shape[1] != 3 or configured.get("vector") is False:
        raise HTTPException(422, "此对象需要一个可用的三分量矢量字段。")
    if not mesh.n_cells:
        return poly_response(pv.PolyData())
    bounds = mesh.bounds
    length = math.dist(bounds[::2], bounds[1::2])
    if not math.isfinite(length) or length <= 0:
        return poly_response(pv.PolyData())
    vectors = vectors.astype(float, copy=False)
    if kind == "arrows":
        return poly_response(flow.arrows(mesh, vectors, association, count, scale, length))
    if count > 128:
        raise HTTPException(422, "流线最多使用 128 个种子点。")
    disk = None
    disk_values = (x, y, z, radius)
    if any(value is not None for value in disk_values):
        if not all(value is not None and math.isfinite(value) for value in disk_values) or radius < 0:
            raise HTTPException(422, "请输入有限的种子圆盘中心坐标和非负半径。")
        disk = ((x, y, z), radius, axis)
    return poly_response(flow.streamlines(mesh, vectors, association, count, length, direction, disk))


class Probe(BaseModel):
    point: tuple[float, float, float]
    field: str = Field(max_length=240)
    component: int = -1
    part: str | None = None


def sample_result(case, step, request):
    if not all(map(math.isfinite, request.point)):
        raise HTTPException(422, "请输入有效的探针坐标。")
    parts = [request.part] if request.part else step["parts"]
    associations = []
    for part in parts:
        if part not in step["parts"] or step.get("status", {}).get(part) in ("inactive", "removed"):
            continue
        grid = cat.mesh_for(case, step, part)
        values, association = cat.data_field(grid, request.field, request.component)
        if values is None or not grid.n_cells:
            continue
        associations.append(association)
        bounds = np.asarray(grid.bounds)
        coord = np.asarray(request.point)
        tolerance = max(float(np.max(bounds[1::2] - bounds[::2])) * 1e-7, 1e-10)
        if np.any(coord < bounds[::2] - tolerance) or np.any(coord > bounds[1::2] + tolerance):
            continue
        cell = int(grid.find_containing_cell(coord))
        sample_point = coord
        if cell < 0:
            candidate, closest = grid.find_closest_cell(coord, return_closest_point=True)
            if np.linalg.norm(coord - closest) > tolerance:
                continue
            cell = int(candidate)
            sample_point = closest
        if association == "cell":
            val, method = values[cell], "单元值"
        else:
            scalar = scalar_mesh(grid, request.field, request.component)
            # Keep the interpolated point array unambiguous when source cells use a matching name.
            if VALUE in scalar.cell_data:
                del scalar.cell_data[VALUE]
            sampled = pv.PolyData(np.asarray([sample_point])).sample(scalar, tolerance=tolerance)
            if bool(sampled["vtkValidPointMask"][0]) and VALUE in sampled.point_data:
                val, method = sampled.point_data[VALUE][0], "节点插值"
            else:
                point_id = int(grid.find_closest_point(sample_point))
                if np.linalg.norm(np.asarray(grid.points[point_id]) - sample_point) > tolerance:
                    continue
                val, method = values[point_id], "节点值"
        if not np.isfinite(val):
            continue
        original = grid.cell_data.get("vtkOriginalCellIds")
        return {"valid": True, "value": float(val), "part": part, "association": association,
                "method": method, "cell": int(original[cell]) if original is not None else cell,
                "point": request.point}
    return {"valid": False, "value": None, "reason": "采样点超出有效网格或数值缺失" if associations
            else "该阶段的目标对象没有此字段", "point": request.point}


@app.post("/api/cases/{case_id}/steps/{step}/probe")
def probe(case_id: str, step: str, request: Probe):
    try:
        case, stage = cat.lookup(case_id, step)
    except (KeyError, FileNotFoundError) as error:
        raise not_found() from error
    return sample_result(case, stage, request)


@app.post("/api/cases/{case_id}/history")
def history(case_id: str, request: Probe):
    try:
        case = cat.read_case(case_id)
    except (KeyError, FileNotFoundError) as error:
        raise not_found() from error
    return [{"stage": step["id"], "time": step["time"], "label": step["label"],
             **sample_result(case, step, request)} for step in case["steps"]]


DIST = Path(__file__).resolve().parents[1] / "dist"
if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="static-assets")

    @app.get("/", include_in_schema=False)
    def home():
        return FileResponse(DIST / "index.html")

    @app.get("/mark.svg", include_in_schema=False)
    def icon():
        return FileResponse(DIST / "mark.svg")
