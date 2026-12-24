# 工作区 × 会话归属模型重构设计

**日期**: 2026-12-16
**状态**: 设计稿（待评审，未实施）
**范围**: 会话归属模型、新建会话流程、桌面侧栏信息架构；移动端联动
**参考**: Mira 侧栏截图（等你处理 / 最近 / 工作区 平铺+分组结构）

> 术语澄清：参考图中的「Default-Workspace / 助手」分组来自 Mira，不是 giteam 现状。
> giteam 现状代码的侧栏结构是「置顶 / 项目 / Giteam 垫底系统组」，且「Default-Workspace」
> 字符串在代码与本机 `client.db` 数据中均不存在。本文设计的是 giteam 的目标形态。

---

## 1. 背景与问题

### 1.1 现状模型

- **项目工作区**：目录经 `db_add_repository` 注册进 SQLite `repositories` 表
  （`apps/desktop/src-tauri/src/commands/db.rs:136-145`），侧栏按项目分组展示会话。
- **系统默认分区**：`~/.giteam` 数据目录下的会话被垫底的「Giteam」组收留。
  判定是**路径前缀启发式**：根会话且 `repoPath.startsWith(dataDir)`
  （`App.tsx:5316-5371`），后端同款 `starts_with` 还会把落在数据目录下的会话
  **静默切换成「系统助手」人格**（`commands/pi_agent.rs:163-171`）。
- **新建会话**：强制先选项目，无项目直接报错「请先导入并选择一个工作区。」
  （`App.tsx:6362-6380`）；不选项目 = 没有会话，不存在缺省落点。

### 1.2 问题清单

| # | 问题 | 根源位置 |
|---|------|----------|
| P1 | 任意临时目录的会话在侧栏「无家可归」：既不命中项目组（`repoPath === repo.path` 精确匹配，`App.tsx:5614`）也不命中系统组（非数据目录前缀），且 `upsertSidebarAgentSession` 缺合法 repoId 直接 no-op（`App.tsx:3766-3767`） | 归属=注册表精确匹配 |
| P2 | 新建门禁：必须先导入项目才能开会话 | `App.tsx:6366-6369` |
| P3 | 系统归属是路径属性而非功能属性：任何落在 `~/.giteam` 子目录的普通会话被误判为系统人格；启发式前后端两份实现 | `App.tsx:5341`、`pi_agent.rs:166-171` |
| P4 | 会话被死板二分为「系统的 / 项目的」，无法表达「基于某个临时目录开展的一次性工作」 | 模型层缺失 |
| P5 | TS 会话对象丢 `repoPath`（`agentSummaryToChatSummary`，`App.tsx:1328-1345`），归属只能靠「拉全量列表 × 逐 repo 过滤 + 系统组独立 60s 轮询」两条管线拼出 | `App.tsx:5591-5662`、`5410-5415` |
| P6 | 注册被删的项目留下的残留会话不可见（两处判定都不命中）——此前「勿用『不匹配项目』反推」的教训正是这一结构性缺陷的症状 | 同 P1 |

---

## 2. 设计原则

1. **会话只有「工作目录」一个空间属性。** 不设「系统会话 / 临时会话」的类型二分；
   功能身份（系统检查、策展等）由 `session_kind` + `display_title` 表达，与归属解耦。
2. **工作区是会话目录的展示与导航单位，不是会话的归属字段。** 项目、默认工作区、
   临时目录都只是「某个目录」的三种注册深度。
3. **默认工作区是一个设置项**，只决定「新会话未指定目录时的落点」，不再是归属类别。
4. **派生优先于存储**：归属由 `repoPath` 即时派生，不引入 workspace_id 外键，
   `catalog.json` 零迁移。

---

## 3. 目标模型

### 3.1 WorkspaceRef 派生规则（单一事实源）

```ts
type WorkspaceRef =
  | { kind: 'project'; repo: RepositoryEntry }     // 注册项目
  | { kind: 'default' }                            // 默认工作区（设置项指向的目录）
  | { kind: 'directory'; path: string }            // 隐式临时工作区（未注册目录）

deriveWorkspaceRef(repoPath, registeredRepos, defaultWorkspacePath): WorkspaceRef
  1. registeredRepos 中存在 path 等价（sameRepoPath，大小写/分隔符归一）→ project
  2. repoPath 等价于 settings.defaultWorkspacePath      → default
  3. 其余                                               → directory
```

- 派生函数集中在 `lib/workspaceRef.ts`（新文件），带单测；侧栏、搜索、统计共用。
- 路径比较统一走 `sameRepoPath`（`workspaceBindings.ts:18-21`，已存在但侧栏未用），
  修正现状 `normalizeWorkspacePath`（纯 trim）大小写不一致的隐患。
- 删除系统组判定 `repoPath.startsWith(dataDir)`（`App.tsx:5341-5342`）——
  「系统」身份改由 `session_kind === 'system'` + `display_title` 呈现，
  其 cwd（数据目录）与默认工作区重合时自然落入「默认工作区」组，不再垫底特殊组。
- 注册被删的项目残留会话 → 自动落「临时目录组」（P6 根治，无需反推逻辑）。

### 3.2 数据模型变更（最小集）

| 层 | 变更 | 说明 |
|----|------|------|
| Rust `PiSessionSummary` | **不变** | `repo_path` 已是唯一归属事实，零迁移 |
| TS `AgentChatSession` / `ChatSessionSummary` | 增加 `repoPath` 透传 | `agentSummaryToChatSummary`（`App.tsx:1328-1345`）保留字段 |
| `generalSettings` | 新增 `defaultWorkspacePath` | 默认值 = `system_data_dir()`（`~/.giteam`）；设置页提供目录选择 |
| `repositories` 表 | **不变** | 「注册为项目」只是往现有表插一行 |

后续若做「会话跨工作区移动」，再考虑显式 `workspace_id`（本期 YAGNI）。

### 3.3 桌面侧栏信息架构

```
会话
├─ 最近                      ← 全部根会话平铺（primary kind），updatedAt 降序，截断 20
│    · 会话行右侧带工作区副标签（项目名 / 目录名）
├─ 工作区
│    ├─ ★ 置顶项目           ← 现有置顶语义收进工作区组内排序（星标）
│    ├─ 默认工作区            ← 含系统 agent 会话（kind=system 标识 + display_title）
│    ├─ 临时目录组            ← 未注册目录；组头菜单「注册为项目」
│    └─ <注册项目…>           ← repositories 表
└─ 更早的对话 · N 个           ← 溢出折叠入口（搜索/过滤承接）
```

- **拆除**：「Giteam」垫底组（`DesktopSidebar.tsx:372-409`）与
  ProjectRow→SessionRow 两层强制缩进结构（`pl-[34px]` vs `pl-[10px]`，`:898`）——
  会话行在「最近」区平铺，在「工作区」区按组归位，缩进只表达组层级。
- **归组改单管线**：一次全量 `listSessions` → `deriveWorkspaceRef` 分桶，
  替代现状「per-repo 过滤（`refreshSidebarRepoSessions`）+ 系统组独立轮询
  （`refreshSidebarSystemSessions`）」两条管线（DRY，顺带消除 60s 轮询的二 paying）。
- 同一会话可同时出现在「最近」与所属工作区组：呈现层重复、数据单源，与参考形态一致。
- 「等你处理」类跨工作区聚合**本期不做**（首页策展已承担同类职能，见决策点 D3）。

### 3.4 新建会话流程

- **+ 新对话 → 目录选择面板**（替代「请先导入并选择一个工作区」门禁）：
  1. 已注册项目列表（含当前选中项，置顶）
  2. 「默认工作区」条目（显示实际路径副标题）
  3. 「选择其他文件夹…」→ Tauri 系统目录选择器（复用 `pick_repository_folder` 通道，
     但**不自动注册**——选中即用，保持「临时」语义）
- 草稿态（draft）允许无目录存在；落点延迟到首条消息发送时确定（现状已如此，
  `selectAgentSession("","draft-clear",{draft:true})`），只需放开
  `createPersistedAgentSession` 的 `ensureRepoSelected` 早退（`App.tsx:6299`）。
- 无仓库场景 + 按钮不再退化为导入（`DesktopSidebar.tsx:278`），始终可新建。
- 后端**零新能力**：`PiCreateSessionRequest` 本就接受任意 `repoPath + sessionDir`；
  「任意 cwd + 专属 sessionDir」的完整前端样板已有（`createSystemAgentSession`，
  `App.tsx:5446-5469`）。
- 临时目录会话的 `sessionDir` 仍按现有哈希桶规则落 `~/.giteam/pi-sessions/repos/<key>/`
  （`secrets.rs:492-498`），不往临时目录写会话数据。

### 3.5 系统人格判定显式化（后端小改）

- 删除 `agent_create_session` 中 `repo_path.starts_with(数据目录)` → 系统助手
  system prompt 的路径启发式（`commands/pi_agent.rs:163-171`）。
- 系统会话创建点（认识一下 `App.tsx:8326-8332`、系统巡检 `system_inspect.rs:639-664`）
  本就显式传 `append_system_prompt` / `session_kind`，启发式删除后行为不变；
  需逐一核对 automation / dingtalk / control 三个构造点确认无隐性依赖（风险 R1）。

### 3.6 临时目录 → 项目的提升路径

隐式临时目录组头部提供「注册为项目」：即 `db_add_repository(path)`——
注册后该目录下**已有会话自动归入项目组**（派生模型免费获得，无数据迁移）。
反向（项目 → 移除注册）现状已有，会话自动落临时目录组，不再消失。

---

## 4. repoPath 硬依赖影响评估

临时目录会话（cwd = 任意未注册目录）逐项过一遍后端的按 repo 派生逻辑：

| # | 依赖点 | 位置 | 临时目录下行为 | 处置 |
|---|--------|------|----------------|------|
| 1 | 会话落盘哈希桶 | `secrets.rs:492-507` | 自动建桶 + repo.json | 无需改 |
| 2 | 权限规则文件 | `permissions.rs:35`（`{repo}/.giteam/permissions.json`） | 会往用户任意目录写 `.giteam/` | 决策点 D1 |
| 3 | GITEAM.md 注入 | `project_memory.rs:28-46` | 临时目录通常无该文件 → 空注入 | 天然兼容 |
| 4 | 工作区快照（git/清单） | `environment.rs:37-101` | 按实际目录生成，非 git 目录退化 | 兼容 |
| 5 | skills 扫描 | `skills.rs:138-149` | 以 cwd 起点扫 | 兼容（注意 R2 大目录） |
| 6 | MCP 配置 | `mcp/runtime.rs:45-53` | 自动建 `mcp/repos/<key>/` | 兼容 |
| 7 | 记忆库 | `secrets.rs:473-481` | 自动建 per-repo memory.db | 兼容 |
| 8 | 资产图谱 attach | `service.rs:800-825` | 按目录建图 | 兼容（R2） |
| 9 | 沙箱策略 repo_path | `interactions.rs:249-258` | 会话 cwd 即边界 | 兼容 |
| 10 | workspaceBindings 键控 | `workspaceBindings.ts:9-54` | 临时目录路径直接作键 | 兼容 |
| 11 | Git/审查面板、搜索、统计 | `App.tsx:3863` 等 | path 驱动；统计显示名取 basename | 兼容 |
| 12 | `agentSummaryToChatSummary` 丢 repoPath | `App.tsx:1328-1345` | 归属无法到达 UI 层 | **必须改**（§3.2） |

结论：后端按路径驱动的派生逻辑天然兼容任意目录，**真正的结构缺口只有两个**——
前端归属管线（P1/P5）与人格启发式（P3）。

---

## 5. 移动端与 CLI 联动

- **移动端现状**：会话按 `repoPath` 分桶进 cache（`apps/mobile/src/features/workspace/
  useWorkspaceCatalogController.ts:146-190`），但抽屉树只遍历**已注册项目**
  （`useLeftDrawerController.ts:213-232`）——系统会话与临时目录会话在移动端不可见。
- **同步改**：树节点 = 注册项目 ∪ 有会话的临时目录 bucket（目录名作节点名）；
  bucket 逻辑本身无需改（已按 repoPath 分桶）。
- **手机新建会话**：control HTTP `POST /api/v1/agent/session` 的 `repoPath` 必填
  （`control.rs:1714-1760`）→ 手机不选项目时落 `defaultWorkspacePath`；
  需要一条已授权（`ensure_authorized`）的设置读取通道把该值同步到手机
  （可复用 model-state 桥接模式：文件 + 轮询）。
- **CLI**：无会话 UI；注意 `apps/cli/npm-src/crates/giteam-core/` 是 vendored 拷贝，
  若本期动 core（仅删启发式一处）需联动。

---

## 6. 决策点（待确认）

| # | 决策 | 推荐 | 备选 |
|---|------|------|------|
| D1 | 临时目录会话的权限文件落点 | **A：照现状写 `<dir>/.giteam/permissions.json`**（与项目语义一致，remember_always 跨会话持久天然成立） | B：临时目录回退全局覆盖文件 `~/.giteam/permissions-overlay.json`（不污染任意目录，但多一套机制） |
| D2 | 置顶项目区去留 | 收进「工作区」组内星标排序，消除顶部独立区块（对齐参考形态的扁平感） | 保留顶部独立置顶区 |
| D3 | 「等你处理」跨工作区聚合 | 本期不做（首页策展已覆盖；另立产品面） | 作为 P2 引入 attention 通道 |
| D4 | 默认工作区初始值 | `system_data_dir()`（`~/.giteam`），不迁移任何历史会话（路径派生自动归组） | 引导用户首用时自选 |

---

## 7. 实施拆分（每步独立可回退）

| PR | 内容 | 验证 |
|----|------|------|
| PR1 | TS 透传 `repoPath` + `lib/workspaceRef.ts` 派生函数 + 单测（纯前端，零 UI 变化） | `npm run build` + `node --test` |
| PR2 | 侧栏重排：单管线归组、最近平铺、工作区组、拆 Giteam 组与双层缩进 | 同上 + 手测多面板/水合不受扰（landing 哨兵） |
| PR3 | 新建流程：目录选择面板、去门禁、人格启发式删除（后端小改 + 三构造点核对） | `cargo test`（core）+ 桌面手测 |
| PR4 | `defaultWorkspacePath` 设置项 + 设置页入口 + 历史会话归组回归 | 手测 |
| PR5 | 移动端：目录节点树、默认工作区同步通道、「注册为项目」入口 | 手机真机 |

PR2 触及侧栏热路径，须遵守既有纪律：分组结果 map-state 值等返 prev、
归组 useMemo 锚定全量列表引用、不进 transition 的落地语义不变。

---

## 8. 风险

- **R1 人格启发式删除的隐性依赖**：若有自动化/外部通道依赖「落在数据目录即系统
  人格」，显式传参后人格会变。→ 逐一核对 automation / dingtalk / control 构造点
  （`automation/runner.rs:260-`、`dingtalk/trigger.rs:162-172`、`control.rs:1714-1760`）。
- **R2 临时目录选得过大**（如用户主目录）：skills 扫描 / 资产图谱建图代价放大。
  → 目录选择面板对 home / 根目录给警示；扫描上限现状已按 cwd 规则，需实测确认。
- **R3 repoId 旁路**：`upsertSidebarAgentSession` 等管线以「合法 repoId」为前置
  （`App.tsx:3766-3767`），临时工作区需以 path 代替 id 全链路核对（落地、
  withOpenPanelWorkset、多面板 keyed 镜像）。
- **R4 移动端树混入目录节点**的交互回归（展开态、排序、空 bucket 清理）。
