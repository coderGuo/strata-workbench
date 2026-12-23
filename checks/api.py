import json
from pathlib import Path
import tempfile
import unittest
import warnings

import numpy as np
import pyvista as pv
from fastapi.testclient import TestClient
from vtkmodules.vtkIOXML import vtkXMLPolyDataReader
from vtkmodules.vtkIOParallelXML import vtkXMLPUnstructuredGridWriter

from server import catalog
from server.main import app


def read_surface(bytes_):
    reader = vtkXMLPolyDataReader()
    reader.ReadFromInputStringOn()
    reader.SetInputString(bytes_.decode())
    reader.Update()
    return pv.wrap(reader.GetOutput())


class ResultsAPI(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.directory = Path(self.temporary.name)
        self.prior_directory = catalog.DATA
        catalog.DATA = self.directory
        catalog.manifest.cache_clear()
        catalog.read_mesh.cache_clear()
        catalog.active_mesh.cache_clear()
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        catalog.DATA = self.prior_directory
        self.temporary.cleanup()

    def grid(self):
        mesh = pv.RectilinearGrid(
            np.array([0., 1., 2.]), np.array([0., 1.]), np.array([0., 1.])
        ).cast_to_unstructured_grid()
        mesh.point_data["U"] = mesh.points[:, 0].astype(float)
        mesh.cell_data["Active"] = [1, 0]
        return mesh

    def import_files(self, files):
        return self.client.post("/api/cases/import",
            data={"paths": list(files), "title": "场景测试"},
            files=[("files", (Path(name).name, content, "application/octet-stream"))
                   for name, content in files.items()])

    def test_demo_and_analyses(self):
        manifest = self.client.get("/api/cases/excavation/manifest").json()
        self.assertEqual(len(manifest["steps"]), 11)
        self.assertEqual(len(manifest["steps"][0]["parts"]), 2)
        self.assertEqual(len(manifest["steps"][-1]["parts"]), 4)
        root = "/api/cases/excavation/steps/S6/parts/soil"
        field = {"field": "point:displacement", "component": -1}
        for resource, data in [
            ("surface", {}),
            ("slice", {"x": 0, "y": 0, "z": 0, "nx": 0, "ny": 1, "nz": 0}),
            ("contour", {"value": 10}),
        ]:
            response = self.client.get(f"{root}/{resource}", params={**field, **data})
            self.assertEqual(response.status_code, 200)
            mesh = read_surface(response.content)
            self.assertGreater(mesh.n_cells, 0)
        point = {**field, "point": [0, 0, -10]}
        result = self.client.post("/api/cases/excavation/steps/S6/probe", json=point).json()
        self.assertTrue(result["valid"])
        self.assertAlmostEqual(result["value"], 4.292653, places=5)
        result = self.client.post("/api/cases/excavation/history", json=point).json()
        self.assertEqual(len(result), 11)
        self.assertGreater(result[-1]["value"], result[0]["value"])
        result = self.client.post("/api/cases/excavation/steps/S6/probe",
                                  json={**point, "point": [0, 0, -1]}).json()
        self.assertFalse(result["valid"])

    def test_profile_preserves_units_and_filters_inactive_cells(self):
        file = self.directory / "source.vtu"
        self.grid().save(file)
        profile = {
            "title": "Profile fixture",
            "lengthUnit": "m",
            "parts": {"ground": {"label": "土体"}},
            "fields": {"point:U": {"label": "位移", "unit": "mm"}},
            "activeCells": {"ground": {"array": "Active", "values": [1]}},
            "steps": [{"id": "initial", "label": "地应力平衡", "parts": {"ground": "S0/soil.vtu"}}],
        }
        response = self.import_files({
            "case/strata.json": json.dumps(profile).encode(),
            "case/S0/soil.vtu": file.read_bytes(),
        })
        self.assertEqual(response.status_code, 201, response.text)
        root = f"/api/cases/{response.json()['id']}"
        manifest = self.client.get(root + "/manifest").json()
        self.assertEqual(manifest["parts"][0]["label"], "土体")
        self.assertEqual(manifest["steps"][0]["parts"][0]["cells"], 1)
        self.assertEqual(next(f["unit"] for f in manifest["fields"] if f["id"] == "point:U"), "mm")
        result = self.client.post(root + "/steps/initial/probe",
                                  json={"point": [1.5, .5, .5], "field": "point:U"}).json()
        self.assertFalse(result["valid"])
        result = self.client.post(root + "/steps/initial/probe",
                                  json={"point": [.5, .5, .5], "field": "point:U"}).json()
        self.assertAlmostEqual(result["value"], .5)

    def test_parallel_and_time_indexes(self):
        parallel = self.directory / "grid.pvtu"
        writer = vtkXMLPUnstructuredGridWriter()
        writer.SetFileName(str(parallel))
        writer.SetInputData(self.grid())
        writer.SetNumberOfPieces(1)
        self.assertEqual(writer.Write(), 1)
        source = self.directory / "grid_0.vtu"
        series = b'''<VTKFile type="Collection" version="0.1"><Collection>
          <DataSet timestep="2.5" group="Earth" part="0" file="grid.pvtu"/>
          <DataSet timestep="4.0" group="Earth" part="0" file="grid.pvtu"/>
        </Collection></VTKFile>'''
        response = self.import_files({
            "case/time.pvd": series, "case/grid.pvtu": parallel.read_bytes(),
            "case/grid_0.vtu": source.read_bytes(),
        })
        self.assertEqual(response.status_code, 201, response.text)
        root = f"/api/cases/{response.json()['id']}"
        manifest = self.client.get(root + "/manifest").json()
        self.assertEqual([item["time"] for item in manifest["steps"]], [2.5, 4.])
        self.assertEqual(len(manifest["parts"]), 1)
        result = self.client.get(root + "/steps/S0/parts/Earth%20%2F%200/surface").content
        self.assertGreater(read_surface(result).n_cells, 0)


if __name__ == "__main__":
    warnings.filterwarnings("ignore", category=DeprecationWarning)
    unittest.main()
