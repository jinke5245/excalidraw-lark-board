# Excalidraw ↔ Lark Board

在 `.excalidraw` 场景与飞书 / Lark 画板之间双向转换。支持在线读写飞书画板，也支持纯离线 JSON 互转。

## 安装

- 运行 CLI 需要 Node.js 22.12 及以上版本。从源码安装和构建时使用 pnpm。
- 在线读写飞书画板需要具有相应权限的账号，并通过 `lark-cli auth login` 登录。

转换和读写均无需安装浏览器。

在仓库根目录安装依赖并构建：

```sh
pnpm install --frozen-lockfile
pnpm build
```

## 使用

CLI 采用子命令模式，统一使用 `-i` / `-o` 自动推断本地文件与飞书 HTTPS 链接（省略 `-o` 时输出到标准输出）：

- `to-lark`：Excalidraw → 飞书画板 / 飞书节点 JSON
- `to-excalidraw`：飞书画板 / 飞书节点 JSON → Excalidraw

运行 `node dist/index.mjs --version` 查看版本，运行 `node dist/index.mjs --help` 查看子命令帮助。

### Excalidraw 转飞书画板（`to-lark`）

传入 Docx 或 Wiki 文档链接作为 `-o`，会在文末新建画板并导入；传入画板链接或带 `#画板块ID` / `?blockId=` / `blockToken` 的直达链接，会导入已有画板。写入飞书时仅输出诊断信息与画板直达链接，不向标准输出倾倒节点 JSON。

```sh
# 写入飞书文档（文末新建画板）
node dist/index.mjs to-lark \
  -i examples/feishu-all-features-poc.excalidraw \
  -o 'https://my.feishu.cn/wiki/DOCUMENT_TOKEN'

# 写入已有画板（支持 /board/<token>、#blockId 或含 blockToken 的链接）
node dist/index.mjs to-lark \
  -i examples/feishu-poc.excalidraw \
  -o 'https://my.feishu.cn/wiki/DOCUMENT_TOKEN?blockType=whiteboard&blockToken=BOARD_TOKEN#BLOCK_ID'
```

省略 `-o` 或传入本地路径可纯离线生成飞书节点 JSON（含原生图片的场景需传入飞书目标链接以便上传素材；离线模式转换 `stickynote` 时不调用 `lark-cli`，不写入 `user_id`）：

```sh
node dist/index.mjs to-lark -i examples/feishu-poc.excalidraw
node dist/index.mjs to-lark -i examples/feishu-poc.excalidraw -o ./nodes.json
```

### 飞书画板转 Excalidraw（`to-excalidraw`）

传入飞书画板链接（`/board/<token>`、`/whiteboard/<token>`，或带 `#blockId` / `?blockId=` / `blockToken` 的文档链接）在线导出，或传入本地飞书节点 JSON 文件离线转换。当前传入不含 `#blockId` / `?blockId=` / `blockToken` 的纯文档链接会直接报错。

```sh
# 从飞书画板在线导出（含自动下载并内嵌画板图片）
node dist/index.mjs to-excalidraw \
  -i 'https://my.feishu.cn/wiki/DOCUMENT_TOKEN?blockType=whiteboard&blockToken=BOARD_TOKEN#BLOCK_ID' \
  -o ./exported.excalidraw

# 从本地飞书原始节点 JSON 离线转换（输出到 stdout）
node dist/index.mjs to-excalidraw -i examples/feishu-poc.nodes.json
```

## 支持情况与数据模型

详细的双向元素 / 节点、样式与限制矩阵见 `docs/`，各元素对应的 JSON Schema（Draft 2020-12）定义见 `schemas/`：

- [Excalidraw 到飞书画板支持情况](docs/excalidraw-to-lark.md)
- [飞书画板到 Excalidraw 支持情况](docs/lark-to-excalidraw.md)
- [飞书画板节点 Schema](schemas/lark/whiteboard-nodes.schema.json)（[schemas/lark/](schemas/lark/)）
- [Excalidraw 场景 Schema](schemas/excalidraw/scene.schema.json)（[schemas/excalidraw/](schemas/excalidraw/)）

## 样例

- [全功能样例](examples/feishu-all-features-poc.excalidraw)覆盖目前正向支持的十种元素。
- [基础样例](examples/feishu-poc.excalidraw)包含带中文标签的形状和绑定箭头。其余演示样例及节点 JSON 在 [examples](examples/) 中。

## 测试

```sh
pnpm test
pnpm typecheck
pnpm check
```

单元测试以 `*.test.ts` 命名，放在被测源码旁边，并用代码构造小输入来验证单项规则。

- [画板写入集成测试](tests/integration/whiteboard-payload.test.ts)读取 [`tests/fixtures/whiteboard-payload/`](tests/fixtures/whiteboard-payload/) 下的 `.excalidraw` 场景，校验 `to-lark` 最终请求体与 `.nodes.json` 一致。
- [Excalidraw 导出集成测试](tests/integration/excalidraw-export.test.ts)校验 `to-excalidraw` 离线与在线导出（含图片下载、JSON Schema 校验与回转 `to-lark` 校验）。
- [JSON Schema 校验集成测试](tests/integration/schema-validation.test.ts)在严格 Draft 2020-12 模式下编译全部 26 份 Schema，并校验仓内 fixture、样例、实时双向转换结果及负向非法样例。
- [飞书 Schema 规范对齐测试](tests/integration/lark-schema-spec.test.ts)将 `schemas/lark/` 与 `@larksuiteoapi/node-sdk` Board v1 官方 `list` / `create` 类型定义对账。
- [Excalidraw Schema 规范对齐测试](tests/integration/excalidraw-schema-spec.test.ts)将 `schemas/excalidraw/` 与 `@excalidraw/element` / `@excalidraw/common` 类型定义及项目 `LarkCustomData` 契约对账。
- 测试使用模拟的 `lark-cli`，无需连接飞书。
