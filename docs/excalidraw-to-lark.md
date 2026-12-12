# Excalidraw 到飞书画板支持情况

本文档记录将 Excalidraw v2 场景（`.excalidraw`）转换为飞书画板（Board v1）原生节点时的元素与属性支持情况。

## 转换原则

- 仅转换 `isDeleted !== true` 的元素；单次导入需产出 1–3000 个可转换节点。
- 遇到暂不支持的元素或属性时，若有可转换节点则继续导入并逐项输出 warning；若无可转换节点则报错退出。
- 转换全程不依赖浏览器；原生图片需要指定飞书目标以便上传获取素材 token。

## 元素类型支持表

| Excalidraw 元素类型 | 飞书目标节点                                | 支持状态 | 说明与限制                                                                                                                                                                   |
| ------------------- | ------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rectangle`         | `composite_shape`（`rect` 或 `round_rect`） | 已支持   | 带 `roundness` 时转为 `round_rect`；绑定文字合并进图形 `text`。                                                                                                              |
| `ellipse`           | `composite_shape`（`ellipse`）              | 已支持   | 绑定文字合并进图形 `text`。                                                                                                                                                  |
| `diamond`           | `composite_shape`（`diamond`）              | 已支持   | 绑定文字合并进图形 `text`。                                                                                                                                                  |
| `text`（独立文字）  | `text_shape`                                | 已支持   | 支持字号、水平/垂直对齐与文字颜色。                                                                                                                                          |
| `text`（绑定文字）  | 容器节点的 `text` 或连线的 `captions`       | 已支持   | 当 `containerId` 指向可转换图形、便签或连线时合并（每个容器保留首个绑定文字）；带 `customData.lark.svgTextFor` 的独立文字回填为对应 `svg.text`。                             |
| `arrow`             | `connector`                                 | 已支持   | 2 点为 `straight`，3 点及以上为 `polyline` + `turning_points`；支持可转换图形端点绑定、箭头样式与连线文字。                                                                  |
| `line`              | `connector`                                 | 已支持   | 支持直线与折线；`polygon: true` 自动闭合首尾点，但封闭多边形填充色不保留（输出 warning）。                                                                                   |
| `frame`             | `section`                                   | 已支持   | `name` 为 `null` 或省略时默认标题为 `分区`，`name: ""` 保留为空标题；内部可转换元素挂载 `parent_id` 并转为分区内相对坐标（支持父分区旋转）。                                 |
| `freedraw`          | `paint`（`marker`）                         | 已支持   | 压感（`pressures` / `simulatePressure`）转为统一线宽（限幅 1–23）并输出 warning。                                                                                            |
| `stickynote`        | `sticky_note`                               | 已支持   | 绑定文字合并进便签；在线导入时自动查询已登录 `lark-cli` 用户的 Open ID 写入 `user_id`（离线 JSON 导出不调用 `lark-cli`）；当前统一使用飞书黄色预设 `#fef1ce`。               |
| `image`             | `image` 或 `svg`                            | 已支持   | 内嵌 PNG / JPEG / GIF / WebP 上传为飞书 `image`（需指定导入目标，不支持裁剪和翻转）；内嵌 SVG（`image/svg+xml`）直接转为飞书原生 `svg` 节点（支持离线转换与水平/垂直翻转）。 |
| `embeddable`        | —                                           | 暂不支持 | 跳过并输出 warning。                                                                                                                                                         |
| `iframe`            | —                                           | 暂不支持 | 跳过并输出 warning。                                                                                                                                                         |
| `magicframe`        | —                                           | 暂不支持 | 跳过容器本身并输出 warning；内部可转换元素仍按画布坐标导入。                                                                                                                 |
| 其他未知 `type`     | —                                           | 暂不支持 | 跳过并输出 warning。                                                                                                                                                         |

## 属性、样式与几何映射表

| 特性维度        | Excalidraw 字段                                  | 飞书画板字段                                        | 支持状态 | 说明与限制                                                                                                                                   |
| --------------- | ------------------------------------------------ | --------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 位置与尺寸      | `x`, `y`, `width`, `height`                      | `x`, `y`, `width`, `height`                         | 已支持   | 分区内子节点转换为相对父 `section` 的局部坐标与角度（支持父分区旋转）；所有输出坐标必须为有限数值。                                          |
| 旋转角度        | `angle`（弧度）                                  | `angle`（`[0, 360)` 角度）                          | 已支持   | `connector` 与 `paint` 的点集已预先按旋转展开到画布坐标，节点 `angle` 置为 `0`。                                                             |
| 图层顺序        | `elements` 数组顺序                              | `z_index`                                           | 已支持   | 存在分区时，连线保留在画布层级并将 `z_index` 整体抬高以支持跨分区连线。                                                                      |
| 描边颜色        | `strokeColor`                                    | `style.border_color`, `style.border_opacity`        | 已支持   | 仅识别 6 位十六进制 `#rrggbb`（缺省 `#1e1e1e`）；`transparent` 映射为 `border_style: "none"`；`section` 不写 `border_color`（API 2890002）。 |
| 填充颜色        | `backgroundColor`                                | `style.fill_color`, `style.fill_opacity`            | 已支持   | 仅对基础图形与分区生效；非 6 位十六进制或透明时基础图形置 `fill_opacity: 0`，分区省略填充字段。                                              |
| 透明度          | `opacity`（0–100）                               | `style.border_opacity`, `style.fill_opacity`        | 已支持   | 限幅至 `0–100`。                                                                                                                             |
| 描边宽度        | `strokeWidth`                                    | `style.border_width`                                | 已支持   | 分档映射：`<=1` → `extra_narrow`，`<=2` → `narrow`，`<=4` → `medium`，`>4` → `bold`。                                                        |
| 描边线型        | `strokeStyle`                                    | `style.border_style`                                | 已支持   | `solid` → `solid`，`dashed` → `dash`，`dotted` → `dot`，透明描边 → `none`。                                                                  |
| 锁定状态        | `locked`                                         | `locked`                                            | 已支持   | 仅当 `locked: true` 时透传写入飞书节点。                                                                                                     |
| 往返元数据      | `customData.lark`                                | `svg.key`/`type`、`composite_shape.type`、`section` | 已支持   | 无损还原飞书内置 SVG 图标分类、扩展图形类型与样式分区（均以 Excalidraw 实时编辑结果优先，含 `fileId`/分组失效校验）。                        |
| 文本排版        | `text`, `fontSize`, `textAlign`, `verticalAlign` | `text.*`                                            | 已支持   | `font_size` 最小为 `1`；垂直对齐 `middle` 映射为 `mid`。                                                                                     |
| 连线端点绑定    | `startBinding`, `endBinding`（含 `fixedPoint`）  | `start_object`, `end_object`, `attached_object`     | 已支持   | 目标不可转换时回退为自由端点并输出 warning；吸附边按最近边估算。                                                                             |
| 连线文字位置    | 绑定文字的 `labelPosition`                       | `connector.caption_position`                        | 已支持   | 优先读取绑定文字元素上的 `labelPosition`（兼容旧连线字段），限幅至 `0–1`，缺省 `0.5`。                                                       |
| 编组            | `groupIds`                                       | `group`                                             | 暂不支持 | 当前不生成飞书 `group` 容器。                                                                                                                |
| 手绘与填充纹理  | `roughness`, `fillStyle`                         | —                                                   | 暂不支持 | 飞书原生图形无对应手绘粗糙度与斜线/网格填充。                                                                                                |
| 字体与富样式    | `fontFamily`, `link`                             | —                                                   | 暂不支持 | 字体统一由飞书画板默认渲染；链接属性未迁移。                                                                                                 |
| 曲线 / 肘形路由 | `roundness`（连线上）, `elbowed`                 | `connector.shape`                                   | 暂不支持 | 当前仅输出 `straight` 或 `polyline`。                                                                                                        |

## 箭头样式映射表

| Excalidraw 箭头类型                   | 飞书 `arrow_style`     | 支持状态 | 说明                                                |
| ------------------------------------- | ---------------------- | -------- | --------------------------------------------------- |
| `null`                                | `none`                 | 已支持   | `line` 默认两端为 `none`；`arrow` 默认起点 `none`。 |
| `arrow`                               | `line_arrow`           | 已支持   | `arrow` 默认终点样式。                              |
| `triangle`                            | `triangle_arrow`       | 已支持   | —                                                   |
| `triangle_outline`                    | `empty_triangle_arrow` | 已支持   | —                                                   |
| `circle` / `dot`                      | `circle_arrow`         | 已支持   | —                                                   |
| `circle_outline`                      | `empty_circle_arrow`   | 已支持   | —                                                   |
| `diamond`                             | `diamond_arrow`        | 已支持   | —                                                   |
| `diamond_outline`                     | `empty_diamond_arrow`  | 已支持   | —                                                   |
| 其他类型（如 `bar`, `crowfoot_*` 等） | `line_arrow`           | 降级近似 | 近似为 `line_arrow` 并输出 warning。                |
