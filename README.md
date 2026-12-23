# 岩序 · 仿真结果工作台

前端使用 React、vtk.js 和 Vite，后端使用 FastAPI、PyVista 和 VTK。界面内置一个合成的 S0–S10 基坑算例，包含土体、地下连续墙、锚杆和邻近地下建筑。演示数值用于说明交互和检查数据链路。

## 启动

需要 Python 3.10 或更新版本。源码包内已附带前端构建产物，从解压目录启动后端即可打开工作台。

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn server.main:app --host 127.0.0.1 --port 8000
```

Windows PowerShell 使用 `.venv\Scripts\Activate.ps1` 激活虚拟环境。打开 [http://127.0.0.1:8000](http://127.0.0.1:8000)，交互式 API 文档位于 [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)。

修改前端时，用 Node.js 20.19 或 22.12 以上版本运行以下命令。开发地址为 [http://127.0.0.1:5173](http://127.0.0.1:5173)，Vite 默认将 API 转发到 8000 端口。

```bash
npm ci
npm run dev
```

运行 `npm run build` 重新生成部署静态文件。后端在启动时挂载 `dist`。本地导入文件保存在 `.strata/`，可用 `STRATA_DATA` 指定存储目录。保存的浏览视图留在当前浏览器。

## 查看与分析

- 在场景树里搜索、隐藏或隔离对象。选择节点场或单元场，以及需要查看的分量与对象。
- 阶段轴支持逐步切换、播放、变速。视图支持轴测、俯视、前视、右视，以及表面、带网格表面和线框。
- 色标支持全阶段、当前阶段和手动范围。双视口共用当前色标，可同步相机。
- 切片可沿坐标轴建立，也可输入原点与法向。应用后跨阶段复用。保留的多个切片可以从分析结果列表逐个调用。
- 点探针支持点击模型或输入坐标，返回节点插值或单元值。可查看固定坐标的阶段曲线，也可保留多个探针。
- 支持两点测距、节点场等值面、视图 PNG、探针及阶段曲线 CSV。

## 导入算例

在「打开算例」中选择目录。存在 PVD/PVTU 索引时，请一起导入它们引用的网格文件。裸文件可按 `S0/soil.vtu` 或 `soil_S0.vtu` 的形式命名，同一步同名对象需要明确的索引。导入上限为每次 400 个文件、256 MB 数据。

需要精确控制工程阶段、对象 ID、字段名称和单位时，在算例目录中放入可选的 `strata.json`。配置中的相对路径以该文件所在的目录为基准。

```json
{
  "title": "车站基坑",
  "lengthUnit": "m",
  "parts": {
    "soil": { "label": "土体", "color": "#7799bb" },
    "wall": { "label": "地下连续墙", "color": "#79b7b6" }
  },
  "fields": {
    "point:U": { "label": "位移", "unit": "mm" },
    "cell:SIGZZ": { "label": "竖向应力", "unit": "kPa" }
  },
  "activeCells": {
    "soil": { "array": "IsActive", "values": [1] }
  },
  "steps": [
    {
      "id": "S0",
      "label": "地应力平衡",
      "parts": { "soil": "S0/soil.pvtu" },
      "status": { "soil": "active", "wall": "inactive" }
    },
    {
      "id": "S1",
      "label": "第一层开挖",
      "parts": { "soil": "S1/soil.pvtu", "wall": "S1/wall.vtu" },
      "status": { "soil": "active", "wall": "active" }
    }
  ]
}
```

`activeCells` 是可选的单元过滤规则，只有求解器确实写出了状态数组时才配置。对象状态可填 `active`、`inactive` 或 `removed`。有真实时间时可在阶段中添加数值 `time`。无单位的求解器字段按原始数值显示。多分片的显示外表面依赖源数据提供正确的拓扑或 ghost cells，真实工程结果宜与原桌面流程核对。

项目使用同算例的双视口比较。跨算例场差值、远程渲染和面向大型并发任务的处理队列属于后续扩展。当前部署以本地单用户模式为目标。

## 验证与目录

- `src/` 包含 React 界面、vtk.js 视口和文件导出。
- `server/` 包含导入清单、原始网格采样、切片、等值面和演示数据。
- `checks/` 包含后端和 Chromium 检查。

```bash
python -m pip install httpx
python -m checks.api
npx playwright install chromium
npm run test:browser
```

浏览器检查连接已启动的 8000 端口。可用 `STRATA_URL` 指定其他地址，或用 `BROWSER_EXECUTABLE` 指定本地 Chromium 可执行文件。
