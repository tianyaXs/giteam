# 资料模块：预览与编辑组件选型（GitHub 调研）

日期：2026-12-16
状态：已实施（预览/文档/表格/多维表格全部落地；2026-12-17 补齐右侧直接预览 + 筛选/排序/分组/列显隐）
关联：[2026-12-16-library-materials-module.md](./2026-12-16-library-materials-module.md)

## 1. 目标与现状

用户目标：资料模块达到「飞书的那种效果」——①高保真多格式预览 ②文档编辑 ③多维表格编辑。

**现状盘点（重要：项目底座比预期完整）**：

| 能力 | 现状 | 位置 |
| --- | --- | --- |
| PDF 预览 | ✅ 已有（react-pdf + pdfjs-dist 4.8） | `DocumentPreviewViewer.tsx` |
| docx 预览 | ✅ 已有（docx-preview 0.3.7，renderAsync） | 同上 |
| xlsx 预览 | ✅ 已有（SheetJS xlsx 0.18） | 同上 |
| 文本/代码预览 | ✅ 已有 | `LibraryView.tsx`（pre 白名单） |
| 资料库接线预览 | ❌ LibraryView 只接了文本，未接 DocumentPreviewViewer | `LibraryView.tsx` |
| markdown 块编辑（飞书文档感） | ❌ 无（只有纯文本 textarea 编辑） | — |
| 表格/多维表格编辑 | ❌ 无 | — |

结论：**预览不缺组件，缺接线**；编辑（文档/表格）是真正的新能力。

## 2. 候选验证（GitHub 实读）

### 2.1 [dream-num/univer](https://github.com/dream-num/univer) — 飞书级办公套件 SDK ✅ 推荐（表格方向）

- License：**Apache-2.0**（OSS 核心；协作/导入导出 xlsx/图表/数据透视等在 Pro 商业包）
- 形态：嵌入型前端 SDK（非独立产品），Canvas 渲染引擎 + 公式引擎 + 插件架构 + Facade API
- 覆盖：Sheets（最成熟）、Docs（演进中）、Slides（早期）；React 18/19 + Vite 官方支持
- 集成：Preset 模式数行代码起一个完整表格（`@univerjs/preset-sheets-core`）
- 暗色主题：UI 与渲染引擎均适配
- 来源：[README](https://raw.githubusercontent.com/dream-num/univer/main/README.md)、[docs.univer.ai](https://docs.univer.ai)

**注意**：xlsx 文件导入导出在 Pro 包。解法见 §3.2：用项目已有的 SheetJS 做 xlsx↔JSON 双向，Univer 只吃 JSON 渲染编辑——零 Pro 依赖。

### 2.2 [TypeCellOS/BlockNote](https://github.com/TypeCellOS/BlockNote) — Notion/飞书文档块编辑器 ✅ 推荐（文档方向）

- License：**MPL-2.0**（商业闭源可用；改源码须回馈；XL 包 GPL-3.0 需商业授权——**避开 `@blocknote/xl-*`**）
- 形态：TipTap/ProseMirror 封装，开箱即用的块编辑器：slash 菜单、格式菜单、拖拽块、嵌套缩进、占位符动画
- 数据：块模型 JSON，核心包带 markdown 双向转换（`blocksToMarkdownLossy` / `tryMarkdownToBlocks`）
- 来源：[README](https://raw.githubusercontent.com/TypeCellOS/BlockNote/main/README.md)、[blocknotejs.org](https://www.blocknotejs.org/)

**关键契合**：磁盘真相仍是 `.md` 文件——BlockNote 只做「markdown → 块 → 编辑 → markdown」的往返，agent 友好文件系统语义完全不变，pi/agent 继续直读直写。

### 2.3 [teableio/teable](https://github.com/teableio/teable) — 开源飞书多维表格对标 ❌ 不适合嵌入

- License：apps **AGPL-3.0** / packages MIT 混合
- 形态：**全栈产品**（Next.js 前端 + NestJS 后端 + Postgres），功能最全（Grid/Kanban/Gallery/Calendar/Form 五视图、百万行、图表仪表盘、SQL 查询）
- 否决理由：桌面单机应用无法嵌入全栈服务；AGPL 传染性对闭源桌面分发不友好
- 价值：其视图语义（列类型系统 + 多视图切换）是 §4 P2 自建多维表格的需求参照
- 来源：[README](https://raw.githubusercontent.com/teableio/teable/develop/README.md)

### 2.4 未采纳的次级候选

| 候选 | 否决理由 |
| --- | --- |
| [apitable/apitable](https://github.com/apitable/apitable) | 同 Teable：全栈 + AGPL，嵌入成本过高 |
| fortune-sheet（Luckysheet 后继） | 生态位被 Univer 完全覆盖（同为国产表格引擎，Univer 更现代、维护更活跃） |
| [glideapps/glide-data-grid](https://github.com/glideapps/glide-data-grid) | 只解决「网格渲染」，列类型/公式/编辑器全要自建；Univer 性价比更高 |
| OnlyOffice / Collabora | 需常驻文档服务端，桌面单机形态不符 |
| @extend-ai/react-docx | 无引用（react-doc-viewer 实际在用且非冗余，已核实），可清理（另立事项） |

## 3. 推荐组合（已实施）

### 3.1 阶段 A：预览接线 ✅

LibraryView 预览面板按扩展名分发到现有 `DocumentPreviewViewer`（PDF/docx/xlsx/ppt）+ 新增图片/视频原生预览分支。预览只读，编辑仍走现有 write_text（文本类）。

### 3.2 阶段 B：BlockNote 文档编辑（`.md` 获得飞书文档体验）✅

- 新依赖：`@blocknote/react`、`@blocknote/mantine`、`@blocknote/core` 0.58（**未装 xl-\***）
- 数据流：`read_text(.md)` → `tryMarkdownToBlocks` → BlockNoteView 编辑 → `blocksToMarkdownLossy` → `write_text`
- 兜底：markdown 往返有损（HTML 内联/脚注等）——编辑前提示；纯文本编辑入口保留（右键「源码编辑」）
- 与 DSH 消息流零耦合：资料编辑器是独立挂载面，不影响 AgentMessageStream 的 MarkdownLite 渲染

### 3.3 阶段 C：Univer 表格编辑（xlsx/csv 获得飞书表格体验）✅

- 新依赖：`@univerjs/presets` + `@univerjs/preset-sheets-core` 1.6（zh-CN locale，darkBlueTheme/defaultTheme 跟随 html.dark）
- 数据流：SheetJS 读 xlsx/csv → JSON → Univer createWorkbook → 编辑 → 取 sheet 数据 → SheetJS 写回 xlsx/csv
- 暗色主题走 Univer 主题 token 对齐 giteam 深色语言

### 3.4 多维表格（2026-12-17 二次升级：Glide Data Grid）

- **组件核查结论**：Univer（`packages/` 无 bitable/database 包）是电子表格引擎，不是多维表格；Teable / APITable / NocoDB 为全栈服务（深度依赖后端数据库，且含 AGPL 许可），不适合桌面单机嵌入式使用。
- **网格底座**：`@glideapps/glide-data-grid` 6.0.4-alpha24（MIT，支持 React 19；peer `lodash` / `marked@16` / `react-responsive-carousel`）。Canvas 渲染，自带惯性滚动、框选、复制粘贴、填充柄与列宽拖拽。
- **单选彩标**：内置 Bubble 为单色，故通过 `CustomRenderer` 实现飞书风 `SelectCell`（Canvas 绘制彩色 pill + portal 彩色选项编辑器）。注意 `CustomCell` 必须设 `allowOverlay: true` 才会触发 `reselect` 弹出编辑器，且编辑器需绑定 `portalElementRef`（或全局 `#portal`）。
- **编辑器**：`LibraryBitableGrid`（表格视图 Canvas 网格）+ `LibraryBitableEditor`（顶栏/大标题/视图工具栏/看板/汇总）。`.gtable` 仍为 JSON 文本磁盘真相，`bitableModel.ts` 纯函数负责筛选/排序/分组/汇总；700ms 防抖自动保存，卸载/关闭时 `flushSave` 防丢编辑。
- **新建行与空表（2026-12-17 修正）**：`trailingRowOptions` 使用 Glide 官方非 sticky 模式（`sticky: false, tint: false, targetColumn: 0`），「+ 新建一行」紧跟最后一条记录下方（空表即表头下一行），不再钉在视口底部，新增行后聚焦首列且不改变横向滚动位置；移除空表 3 行重复占位提示及 `placeholderRows` 死代码；工具栏「+」补「添加列」文字标签避免歧义。
- **编辑器浮层定位（2026-12-17 修正）**：Glide 的 `getBounds` 返回视口绝对坐标（`left/top`），此前将 `portalElementRef` 挂在表格 `relative` 容器内导致浮层叠加容器偏移、向右下漂移；现改为共享 `document.body` 直下的无定位 portal（`data-gdg-portal`），文本/单选编辑器精准贴合单元格，单选编辑器补 `library-root` 类继承次级文字变量。
- **免命名防重（2026-12-17 修正）**：新增 `src/lib/untitledName.ts`，按当前目录自动分配 `未命名文档.md / 未命名文档 2.md…`；后端 `library_create_doc` 对未命名文档/表格使用 `OpenOptions::create_new(true)` 原子递增防重（防止 watcher 刷新前连点覆盖或报错），手动命名仍提示冲突。
- **回收站同名防重（2026-12-17 修正）**：`library_trash` 移入 `.trash/<原相对路径>` 时若已有同名项（如多次新建-删除 `未命名表格.gtable`），通过 `deduplicated_rel` 自动分配 `未命名表格 2.gtable`…（目录整名递增、文件保留扩展名），不再报 `same-name item already in trash`；还原仍移回 `.trash/` 前缀解码后的文件名，原位置冲突时明确提示不覆盖。
- **P2 残留**：看板卡片拖拽（Tauri macOS 吞 HTML5 DnD，需 Pointer 自实现）、记录详情抽屉、关联列、日历/画廊视图。

### 3.5 通高右侧预览与预览/编辑同构（2026-12-17 布局与风格统一）
- **通高左右分栏**：`LibraryView` 的 `<main>` 直接分为「左侧列表栏」（顶栏 + 产物分类 + 三张动作卡 + 文件列表，独立滚动）与「右侧预览栏」（`<aside>` 从主区顶部贯穿到底部）；展开全宽时覆盖整个主区。
- **预览/编辑同构**：
  - `.gtable`：预览与编辑共用同一 `LibraryBitableGrid`。
  - `.xlsx/.xls/.csv`：只读预览与编辑统一走 `LibrarySheetEditor`（同一 Univer 引擎，只读模式 `workbook.setEditable(false)` 且隐藏 Ribbon/公式栏与保存按钮），消除 HTML 只读表格与 Univer 编辑态的风格割裂。
- **缺陷修复**：
  - 前端 `TEXT_PREVIEW_EXTS` 补上 `gtable`（原先点击 `.gtable` 落入 `open_local_path` 调起系统打开）。
  - 右侧内容分支显式互斥（`isBitable` / `isSheet` / 其他文本与二进制），修复 `.gtable` 同时渲染编辑器与 `<pre>` 原始 JSON 导致双滚动条的问题。
  - 顶栏标题改为纯展示，改名统一由大号标题触发，消除双输入框。

### 3.6 Markdown 打开即块编辑与中文化（2026-12-17）

- **打开即编辑**：`.md/.markdown/.mdx` 点击文件直接在右侧通高栏挂载 `LibraryMarkdownEditor`（BlockNote），去掉「先只读预览 → 手动点编辑」步骤；与多维表格一致，收藏/展开/关闭由编辑器顶栏统一承载，外层不再重复渲染标题行。
- **全量中文化**：从 `@blocknote/core/locales` 引入官方 `zh` 词典（斜杠菜单、拖拽手柄「删除/颜色」、格式化工具条、颜色选择器全中文），placeholder 改为中文引导。
- **标题唯一入口**：新建 `.md` 模板改为空正文（`commands/library.rs`），存量文档若首个 H1 与文件名一致，加载时自动折叠进顶部 22px 大标题，消除「顶栏 + 编辑器标题 + 正文 H1」三层重复。
- **自动保存**：800ms 防抖写回 `.md`（磁盘真相不变），关闭/切换文件时 `flushSave` 兜底防丢编辑。
- **交给 Agent 改写**：选中文字后顶栏出现「改写选中」，复用 `HandoffDialog` 将选中段落作为预填任务投递到资料库会话。
- **排版与主题对齐**：正文 14px / 1.75 行高，H1/H2/H3 覆写为 20/17/15px；修复浅色下代码块白字不可读（BlockNote 默认硬编码 `#fff`/`#161616`）、链接深蓝不可读、菜单白色粗滚动条；在 `.library-root` 作用域补齐 `--text-secondary`/`--text-tertiary` 到 `--muted` 的映射。
- **单手块操作菜单（2026-12-17 三次迭代）**：
  - 官方默认 `SideMenu` 为「+ 插入块」+「六点手柄（仅颜色/删除）」双按钮；现按飞书交互通过官方扩展点 `<BlockNoteView sideMenu={false}><SideMenuController sideMenu={LibraryBlockSideMenu} /></BlockNoteView>` 合并为**单个六点手柄**（点击打开统一菜单，拖动移动块）。
  - `LibraryBlockSideMenu.tsx` 内提供 4×2 块类型快捷切换（正文/H1/H2/H3/无序列表/待办/引用/代码块）+ 在下方插入（唤起斜杠菜单）/ 复制 / 剪切 / 创建副本 / 上移 / 下移 / 颜色（复用 `BlockColorsItem`）/ 删除；若当前块在多选选区内则批量作用于选中块。
  - **DOM 契约核查**：BlockNote 0.58 标题外层 `div` 只有 `data-content-type="heading"`（无 `data-level`），层级选择器须用 `:has(> h1)`~`:has(> h6)`，否则默认 `--level: 3em`（42px）会覆盖目标字号。
  - **空文档单行占位**：`placeholders.emptyDocument` 专用于空文档唯一空块；不要同时配置按块类型的 `heading` placeholder，否则空段落聚焦时会叠加「输入标题 + 输入正文」两行提示。

## 4. 原则对账

- 「视觉设计必须采纳成熟组件」：Markdown=BlockNote，Excel/CSV=Univer（预览/编辑同引擎），多维表格=Glide Data Grid（Canvas 网格 + 自研彩色单选 cell），无手写 HTML 表格冒充多维表格 ✅
- agent 友好文件系统：磁盘真相均为本地文件（`.md` / `.xlsx` / `.csv` / `.gtable`），pi 工具链零改动 ✅
- KISS/YAGNI：不引入全栈数据库产品；视图筛选/排序/分组复用纯函数模型 ✅
