# 数据与 API 契约

本文的配置示例和接口表对应当前源码。改变键、返回类型或数值语义时，检查现有导入目录、前端消费者、浏览器已保存视图及导出消费者。

## 算例、结果步和对象

| 概念 | 含义与约定 |
| --- | --- |
| 算例 `case.id` | 一次导入对应一个算例。内置 ID 为 `excavation` 和 `groundwater`，导入 ID 由服务端生成 |
| 结果步 `step.id`、`index`、`time` | `id` 是接口和对象关联使用的标识。`index` 是序列位置。`time` 是来源提供的有限数值，可为 `null`。施工阶段用标签说明，物理时间单位来自 `timeUnit` |
| 工程对象 `part.id` | 同一对象跨步应沿用一个 ID，显示名由 `label` 提供。一个对象可映射到一个 VTU、VTP 或由 PVTU 引用的多个分片 |
| 对象状态 `step.status` | 来源明确时可设 `active`、`inactive`、`removed`。无状态则回到当前是否有网格的事实。对象缺失时可显示「当前阶段无数据」 |
| 单元过滤 `activeCells` | 可为对象配置一个标量单元数组以及保留值。先提取命中的单元，再做显示、字段清单及后端分析。数组缺失或维度错误会使配置导入失败 |
| 界面显隐 | 用户的隐藏、隔离操作只控制视口。已导出的非激活对象几何可作为半透明参照。探针与流线跳过显式 `inactive` 或 `removed` 的对象 |

分片是否属于同一对象以 PVTU、PVD 或显式映射为依据。散装 VTU 默认按独立对象读取。外表面依赖源网格的拓扑与 ghost cell 信息，分片内部接口需要用真实样本检查。几何、网格顺序和单元 ID 也可能跨步变化，固定坐标曲线每一步重新采样。

## 导入规则与配置

上传时保留目录结构及索引引用的网格文件。导入优先级为 `strata.json` → 单个 PVD → PVTU 加散装 VTU/VTP。PVD 按数值时间升序分步，同一时间按 `group` 和 `part` 组织。同一个 PVD 或 PVTU 已引用的文件须一起提供。PVTU 引用的 VTU 分片在散文件扫描中不会额外显示。无时序索引时，可以使用 `S0/soil.vtu` 或 `soil_S0.vtu`，按 `S` 后的整数排序，未标步号的文件归入 `S0`。文件冲突应通过索引或项目配置消除。

一次最多 400 项，实际写入的受支持文件总量上限为 256 MiB（界面标为 256 MB）。配置和索引的引用路径以各自所在目录为基准。上传和索引校验使用项目目录内的相对路径，不接受绝对路径或带 `..` 的路径。生产来源中同一字段标识应有一致的物理含义、单位和分量定义。当前清单对同名字段聚合范围，无法识别不同对象同名数组的物理差异。

### 基坑配置示例

以下 `strata.json` 放在算例目录中，示例路径须对应真实文件。`steps` 按配置顺序排列，每步需有非空 `parts`。`id` 允许英文字母、数字、下划线和连字符，最长 48 字符，省略时按顺序生成。`time` 是可选数值，只有源数据提供真实时间时才填写。

```json
{
  "title": "车站基坑",
  "lengthUnit": "m",
  "parts": {
    "soil": { "label": "土体", "color": "#7799bb", "kind": "solid" },
    "wall": { "label": "地下连续墙", "kind": "surface" }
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

`activeCells.soil` 只在每个相关网格都提供 `IsActive` 单元数组时使用。这个设置依据原始单元状态筛选，`status.wall` 则描述整个工程对象在该步的状态。

### 地下水配置示例

```json
{
  "title": "抽水试验",
  "lengthUnit": "m",
  "timeUnit": "d",
  "parts": { "aquifer": { "label": "含水层", "kind": "solid" } },
  "fields": {
    "point:Head": { "label": "水头", "unit": "m" },
    "cell:Flux": { "label": "达西流速", "unit": "m/d" },
    "cell:Coefficients": { "label": "材料系数", "vector": false }
  },
  "steps": [
    { "id": "T0", "label": "初始", "time": 0, "parts": { "aquifer": "day0/aquifer.vtu" } },
    { "id": "T1", "label": "抽水后 1 天", "time": 1, "parts": { "aquifer": "day1/aquifer.vtu" } }
  ]
}
```

`Flux` 应以网格坐标系的 XYZ 顺序输出。可用 `vector: false` 排除恰有三分量的非矢量字段。标注单位只影响展示与导出，当前没有单位换算。水头、压力、饱和度和通量可作为已有字段读取，来源未定义时保留原字段名和数值。

## 字段与数值

- 字段 ID 为 `point:<数组名>` 或 `cell:<数组名>`。同名节点场和单元场是不同结果。`component` 从 0 开始，多分量的 `-1` 为欧氏模量。标量可传 0 或 -1。通用界面给未知分量编号。需要张量主值、有效应力等派生量时，先定义物理含义、分量顺序和验证样本。
- 清单只发现支持的数值点阵列和单元阵列。当前跳过 `vtk` 开头的内部数组和超过 32 分量的数组。全局范围、结果步范围和对象范围按有限值计算；缺失或无有限值时由缺失状态及空范围表达。没有单位时留空。界面缺值使用专门状态，曲线缺段与 CSV 空值保留原样。
- 单元探针读所在单元的值。节点探针优先用单元形函数采样插值，命中现有节点且符合容差时允许返回节点值。返回的 `method` 区分这三类结果。未指定对象时按阶段对象顺序采用第一个有效命中。对象重叠时，验收读数应明确指定对象。
- 等值面当前使用节点场。流线接受三分量节点或单元矢量，单元矢量先平均到节点再积分。箭头在节点或单元中心绘制，等长表示方向。流线是当前步的瞬时结果，在选择的对象内独立计算。半径为 0 的圆盘只用一个种子，完整圆盘参数为 `x`、`y`、`z`、`radius` 和可选 `axis`。

## HTTP 接口

FastAPI 启动后提供 [交互式接口说明](http://127.0.0.1:8000/docs) 和 [OpenAPI](http://127.0.0.1:8000/openapi.json)。下表中 `{case}`、`{step}` 和 `{part}` 都用 ID。客户端须按 `src/api.js` 的方式编码，后端对象路由支持含路径段的对象 ID。

| 方法和路径 | 主要输入与输出 |
| --- | --- |
| `GET /api/health` | 返回 `{"status":"ok"}` |
| `GET /api/cases` | 返回算例列表，含 `id`、`title`、`demo`，内置算例可带摘要 |
| `GET /api/cases/{case}/manifest` | 返回算例属性和 `steps`、`parts`、`fields`。每步含对象清单与范围，每个对象实例含 `fields`、`vectors`、`ranges`、点数、单元数和边界 |
| `POST /api/cases/import` | `multipart/form-data`，重复传 `files` 与一一对应的 `paths`，可选 `title`。成功返回 `201` 及新算例 ID |
| `GET /api/cases/{case}/steps/{step}/parts/{part}/surface` | 可选 `field`、`component`，返回外表面或已有 PolyData |
| `GET /api/cases/{case}/steps/{step}/parts/{part}/slice` | 切面 `x,y,z,nx,ny,nz`，另可传 `field`、`component`，返回切片 |
| `GET /api/cases/{case}/steps/{step}/parts/{part}/contour` | `field`、`value`，可选 `component`，返回等值面 |
| `GET /api/cases/{case}/steps/{step}/parts/{part}/flow` | `field`，可选 `kind`、`count`，箭头支持 `scale`，流线支持 `direction` 和圆盘参数。最多 600 个箭头或 128 个种子 |
| `POST /api/cases/{case}/steps/{step}/probe` | 探针 JSON，返回该步采样结果 |
| `POST /api/cases/{case}/history` | 同探针 JSON，按结果序列返回，每行额外带 `stage`、`time`、`label` |

几何响应为 VTP，媒体类型 `application/vnd.vtk.vtp`。着色标量以 `StrataValue` 输出并保留点或单元归属。有效但没有几何时可返回空 VTP。不存在的算例、结果步或对象网格返回 `404`。参数校验失败通常返回 `422`。不可采样的坐标或缺失字段返回成功的 HTTP 响应，业务数据为 `valid: false`、`value: null`，含原因及坐标。

```json
{
  "point": [16, 10, -10],
  "field": "point:hydraulic_head",
  "component": -1,
  "part": "aquifer"
}
```

## 导出约定

- PNG 标明算例、结果步，适用时附字段及单位、色标和矢量图层信息。内置算例带演示数据标识。
- 单点 CSV 包含 `Stage, Part, Field, Component, X, Y, Z, Value, Unit, Method, Cell`。曲线 CSV 包含 `Stage, Time, Value, Unit, Field, X, Y, Z, Part, Valid`，有时间单位时追加 `TimeUnit`。曲线无效读数留空，`Valid` 保留有效性。CSV 均通过 `src/api.js` 的 `csv` 生成，保留 UTF-8 BOM、字段转义与文本公式前缀防护。
- 保持已用列的含义。当前 `Field` 保存的是显示标签。曲线 CSV 暂未包含分量及采样方法，两类 CSV 都未单列坐标单位。扩展导出时按用例补充所需信息，并验证现有消费流程。
