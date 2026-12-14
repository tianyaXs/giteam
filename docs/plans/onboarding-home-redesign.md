
## 2026-12-07 追加：模型配置三步流（第二轮手测反馈后重做）

用户反馈：第一版直接把设置页的 `AgentProviderSettingsPanel`（左列供应商 + 右列参数的双栏面板）
塞进首页，空态大片留白，视觉上「跟设置里一模一样」。要求改为三步流：
1. 选服务商（卡片，内置精选 + 自定义入口）
2. 滑出相关参数（密钥 / Base URL）
3. 滑出模型列表（选定即设为默认 → 自动进入认识阶段）

### 实现
- 新组件：`apps/desktop/src/components/onboarding/OnboardingModelSetup.tsx`
  - 步骤条 + `AnimatePresence` 滑出动画；每一步可回退上一步
  - 步骤 1：7 个精选服务商卡片（OpenAI / Anthropic / 智谱 / DeepSeek / Kimi / OpenRouter / Google）
    + 虚线「自定义服务」卡片；已连接的服务商标记徽章，点选直接跳到步骤 3
  - 步骤 2：密码框 + 显隐切换；自定义类型额外展示名称 + Base URL；内置类型把自定义端点收进「高级」折叠
  - 步骤 3：模型列表单选 → `handleOnboardingModelSelected` + `applyAgentModel` → 兜底 effect 推进阶段
  - 连接成功判定：选中时快照 `connectedProviders`，出现快照之外的新连接才滑出步骤 3（防旧实例误触）
  - 列表为空自动补拉一次（`fetchAgentModels`），可手动重新获取
- App.tsx：
  - 新增 `submitOnboardingProviderAuthKey(providerId, onError)`：错误导向组件内展示；
    未选工作区时临时指向首个仓库避免 `ensureRepoSelected` 早退；不再读写 `agentInlineAuthOpenFor`
  - homeEditor 的 model_setup 分支替换为 `<OnboardingModelSetup>`（旧双栏面板不再出现在首页）
  - `renderAgentModelSettingsPanel` 保留（设置页仍在用）

### 已知边界（暂未处理）
- 模型列表以服务端目录为准；如果 pi 内置目录不含某服务商条目，连接成功后列表可能为空
  （用户可点「重新获取」；极端情况需走自定义 OpenAI 兼容端点补 entries）
- `applyAgentModel` 的 `ensureRepoSelected` 依赖 onboarding 提交时已临时选中仓库；若用户绕过
  连接步骤（例如已有凭据直接点已连接服务商再选模型）且无任何仓库，理论上仍可能早退。

### 验证
- `npm run build --prefix apps/desktop` ✓
- `node --test apps/desktop/tests/*.test.mjs` 59 pass ✓
- `cargo test onboarding`（desktop tauri）3 pass ✓
## 2026-12-07 追加：模型配置改为动态三步流

- 视觉重做：启动页（「先给 Giteam 一个大脑」+ 开始配置）→ 横滑服务商选择器（带品牌几何标识）→ 供应商凭据卡（官方卡带渐变描边、自定义走干净卡片）→ 模型列表。
- 动效：统一 `spring(340/34/0.9)` 惯性过渡；AnimatePresence 按前进/后退方向左右滑出 + 轻缩放；服务商条横向滚动带渐隐边缘。
- 逻辑链路未变：连接成功检测仍靠 connectedAtSelect 快照；密钥仍只进 vault；模型选定仍走 `onSelectModel → handleOnboardingModelSelected → startOnboardingSession`。
- 深浅色兼容：品牌标识用 currentColor 几何 SVG，官方卡片在 dark 下用半透明背景 + 阴影分层。

## 2026-12-07 修复：模型为空却跳过配置 + home 竞态死循环

### 症状
- 磁盘 `~/.giteam/pi-agent/models.json` = `{"providers":{}}`、vault 为空，
  但首页直接进入 interview（或什么都不渲染）。
- 日志每秒循环 `onboarding.bootstrap phase=interview` + `onboarding.start.skip home-not-ready`。

### 根因
1. **gate 误放行**：localStorage `giteam.agent.model-selection.v2:global` 残留上一轮测试的
   draft（`openai-compatible.indemind/glm-5.3-flash`）。该自定义实例已随 models.json 清空而
   从 catalog 消失，但 bootstrap gate 只判 draft 字符串非空即「已配置」→ 放行进 interview。
2. **home 竞态**：仓库 bootstrap effect（App.tsx `bootstrapAgentWorkspace` 调用处）早于
   onboarding bootstrap effect 运行，此时 `onboardingHomePath` state 仍为空。
   `startOnboardingSession` 读 state 早退且无重试 → 之后每轮 bootstrap 再触发仍读到空 state
   → `home-not-ready` 死循环。恢复分支（interview + sessionId）同样被拦截，首页两个视图
   都不渲染。

### 修复（App.tsx，外科手术式）
1. 新增 `onboardingModelConfigured(modelRef)` 判定助手：draft 必须指向 catalog
   （`agentConnectedProviders` ∪ `agentModelInfoByRef` keys，大小写不敏感）中真实存在的
   provider 才算已配置；纯字符串非空不再放行。
2. `startOnboardingSession` 改读 `onboardingHomePathRef`（与 runAgentPrompt 同源），
   state 为空时 120ms 后重试一次；home 仍缺则继续早退并打日志。
3. bootstrap gate 与 model_setup 兜底 effect 统一改用 `onboardingModelConfigured`；
   兜底 effect 依赖补入 `agentModelInfoByRef`/`agentConnectedProviders`
   （catalog 异步到达后可二次判定）。

### 用户侧现状
- 用户磁盘 state 卡在 interview + 残留 sessionId，session 在服务端仍存在时重启会被恢复进
  interview；session 丢失时 resume.missing → 清空 → 走新建分支（gate 现在会拦回 model_setup）。
- 如需强制回到 model_setup 重新走完整流程：删 `~/giteam/onboarding/state.json` 后重启。

### 验证
- `npm run build --prefix apps/desktop` ✓
- `node --test apps/desktop/tests/*.test.mjs` 59 pass ✓
- `cargo test onboarding`（desktop tauri）3 pass ✓

## 2026-12-07 修复二：interview 残留 state 绕过模型 gate

### 症状
上一轮修复后 home 竞态消失，但用户仍直接进访谈视图（模型为空）。

### 根因（第三层）
磁盘 `~/giteam/onboarding/state.json` 残留 `phase=interview`（此前 draft 误放行 bug 写脏的）。
`startOnboardingSession` 恢复分支（interview + sessionId）不做任何模型复检直接恢复，
bootstrap gate 只拦 `not_started`。此外 gate 闭包可能在 catalog setState 生效前执行，
读 state 数组会拿到空快照。

### 修复
1. 新增 `agentCatalogProvidersRef`（`AgentProviderInfo[]` 镜像），
   `loadAgentProviderCatalogOnce` / `refreshAgentConnectedProvidersOnly` /
   `refreshAgentServerConfig` 三处写入点同步。
2. `onboardingModelConfigured` 改读 ref（带 provider 存在 + `hasCredential || models.length>0` 判定）。
3. 恢复分支入口加 gate 复检：模型无效时打 `onboarding.resume.gate model-not-configured` 日志、
   磁盘 phase 改写回 model_setup、首页渲染内嵌模型面板。

### 验证
- `npm run build --prefix apps/desktop` ✓
- `node --test apps/desktop/tests/*.test.mjs` 59 pass ✓
- `cargo test onboarding` 3 pass ✓

## 2026-12-07 架构收敛与轮播改版

- 流程状态收敛：新增 `src/lib/onboardingFlow.ts`（phase/sessionId/homePath 单一状态源，ref 同帧写入），App.tsx 事件闭包统一走 `onboardingFlow.read()`，消除 setState 时序竞态。
- 模型闸门收紧：`src/lib/onboardingGate.ts` 判定改为「供应商在 pi 目录且 hasCredential」，`models.length > 0` 不再构成配置事实（内置目录天然带模型列表，是未配置却跳过的根因）。
- 供应商选择改居中轮播：`OnboardingModelSetup` step 1 重写为 motion drag 轨道（卡宽 216、步距 236），支持拖拽惯性、触控板横滚、左右箭头与圆点；轨道左右渐隐遮罩。
- 品牌标识接入官方矢量：`brandPaths.ts`（simple-icons 本地提取：anthropic/deepseek/google-gemini/kimi/openrouter），OpenAI 与智谱无官方收录，保留几何近似；卡片升级为 216px 图文卡（logo + 名称 + 定位 + 代表模型行）。
- 文案收敛：欢迎页「先给 Giteam 一个大脑」→「配置模型」，副标题去掉 AI 腔。
- 验证：`npm run build` ✅ / `node --test tests/*.test.mjs` 59 pass / `cargo test onboarding` 3 pass。

## 2026-12-07 组件化重构 + 全量服务商目录

- 裁剪痕迹修复：轮播两端渐隐从「背景色矩形覆盖」改为容器级 CSS mask（卡片像素真实淡出，光斑背景下不再露白条）；视口加宽至 max-w-3xl。
- 组件拆分：`ProviderMark.tsx`（品牌标识，官方矢量优先）与 `OnboardingCarousel.tsx`（泛型轮播：drag 惯性/横滚/箭头/圆点/mask 渐隐）成为可复用组件，OnboardingModelSetup 不再内联实现。
- 全量目录接入：精选轮播（7 + 自定义）之外新增「更多服务商」折叠区——PROVIDER_PRESETS 全量 21 家 + 服务端目录（含自定义实例），搜索过滤 + 4 列网格 + 已连接角标，与设置页数据源同链路（不再「只有这么点」）。
- 动效统一走 motion spring（stiffness 340 / damping 34 / mass 0.9），目录折叠用 AnimatePresence height auto。

## 2026-12-07 轮播 footer 收敛

- OnboardingCarousel 增加 footerLeft/footerRight 插槽（绝对定位，不挤压居中分页控件）。
- 「返回」落在轮播左下角；「更多服务商」从居中文字链改为右下角胶囊按钮（count + disclosure 箭头：收起朝下、展开旋转 180° 朝上），与返回不再挤在一列。
- 箭头方向修正：旧实现用 ChevronLeft 当折叠指示器（方向语义反了），统一为 ChevronDown + rotate。

## 2026-12-07 视口释放 + 目录全覆盖

- 内容区 max-w-3xl → max-w-5xl（1024px）：轮播清晰区从 2 张卡提升到 4 张整卡 + 右侧预览边；渐隐带 64→48px。welcome/凭据步骤内层宽度不变。
- 目录补全：取消「排除精选」逻辑——精选供应商重新并入更多服务商列表，搜索覆盖轮播出现过的全部厂商；仅排除虚拟 OpenAI Completions 模板项。目录网格 4 列 → 5 列。

## 2026-12-07 Logo 换源 models.dev + 卡片居中

- `ProviderMark` 数据源整体切换到 models.dev 官方 logo 库：`logos/*.svg` 通过 `import.meta.glob(?raw)` 构建期内联，替换原 simple-icons 手提取的 `brandPaths.ts`；删除旧 `brand/` 目录。
- 明暗主题适配：models.dev 的 SVG 全部已带 `fill="currentColor"`，外层容器仍统一 `[&_svg]:fill-current` 兜底；文件级注入逻辑不再需要（全部 48 家均含 fill 属性）。
- 覆盖补全至 48 家：PROVIDER_PRESETS 全部 21 家（含 google-vertex-anthropic / azure-cognitive-services）+ 常见服务端厂商别名（zhipuai / moonshotai-cn / minimax-cn / alibaba / volcengine / stepfun / huggingface / meta / nvidia / siliconflow / modelscope / fireworks-ai / novita-ai / nebius / sambanova / chutes / ollama-cloud / lmstudio / cloudflare-workers-ai / digitalocean 等）。
- 轮播卡内容居中：精选卡与自定义卡 `text-left` → `text-center`，logo 行改为 `h-[52px] w-full` 居中定位（已连接角标绝对定位右上角），间距统一 mt-3 / mt-2；凭据卡（表单）保持左对齐。

## 2026-12-07 Logo 全量 + 交互修正

- Logo 覆盖扩至 models.dev 全量 327 家（本库落盘 352 个 SVG：models.dev 全集 + pi 别名兼容别名，如 kimi / kimi-coding / kimi-for-coding / fireworks / azure-openai / vercel-ai-gateway / openai-codex / google-gemini-cli / google-antigravity / alibaba-us 等），目录里不再出现「+ 占位」的非自定义厂商。
- 4 个无 fill 的 SVG（atomic-chat / hpc-ai / regolo-ai / wafer.ai / orcarouter）已落盘时统一注入 fill=currentColor，构建产物仍按 raw 字符串内联。
- 凭据卡「重新选择服务商」移出卡片：改为 step-2 页面级左上角「返回」，卡片内只保留当前供应商配置项。
- OnboardingCarousel 支持鼠标滚轮 / 触控板纵向轻扫翻页：带累积阈值（≥ 0.55 格步长）+ 450ms 冷却，纵向分量明显更大时放行页面滚动不劫持。

## 2026-12-07 精选卡模型文案对齐 models.dev

- FEATURED_PROVIDERS rows 全部按 models.dev 当前目录重写：OpenAI（GPT-6.2 / GPT-5.6）、Anthropic（Opus 5.5 / Sonnet 5.5）、智谱（GLM-5.4 / 5.3）、DeepSeek（V4 Pro / V4 Flash）、Kimi（K3.1 / K2.7 Code）、OpenRouter（360+ · 含免费额度）、Gemini（4 / 3.8 Flash），不再显示过时的 GPT-5 / Claude 4.5 / V3 / K2 等旧系列。

## 2026-12-07 凭据卡返回位置调整

- step-2 返回入口从页面级左上角移回卡片下方（「连接并获取模型」按钮正下方，「返回选择」文字链），跟随卡片视觉流，不悬浮在页面上。

## 2026-12-07 切换闪现修复 + 轮播滚轮/等高卡

- 对话切回首页短暂闪现 composer：homeEditor 双层保活底色从 bg-transparent 改为 bg-background（agentEditor 同源），被隐藏的 agent 层任何一帧透出都被首页层盖住。
- 精选轮播滚轮：删除「纵向分量更大时放行」守卫——该屏无页面级滚动，普通鼠标滚轮只有 deltaY，此前被整条拦截导致只能拖拽；现在 deltaX/deltaY 取绝对值更大分量统一驱动翻页（保留累积阈值 + 冷却）。
- 精选卡统一尺寸：OnboardingCarousel 新增 itemHeight 属性，精选服务商（7 + 自定义）统一 216×224，不再随 rows 文案长度撑高卡片。

## 2026-12-07 隐藏 onboarding 工作区占位 + 轮播体验修正

- ~/giteam 不再作为项目出现：展示层派生 visibleRepos（repos 过滤 onboardingHomePath），侧栏与首页看板都不再显示「Giteam」占位；数据层 repos 保持全量，agent 会话挂载 / bootstrap / 连接兜底全部不受影响。
- 精选卡宽度统一根因修复：轮播卡按钮补 w-full（此前宽度被文案内容撑开，固定 itemWidth 只约束外层容器）；rows 文案精简为单一代表模型（GPT-6.2 / Opus 5.5 / GLM-5.4 / V4 Pro / K3.1 / 360+ 模型 / Gemini 4），卡片视觉一致性进一步提升。
- 滚轮灵敏度：单帧 |delta|≥60 立即翻页（普通鼠标一格一翻，大惯性最多跳 3 格）；触控板小幅事件累积阈值从 0.55 格降为 0.2 格，两三帧即触发。

## 2026-12-07 滚轮慢滚不动修复

- 根因：上一版「>450ms 停顿清零累积」+ 0.2 格阈值，慢速一点一点滚时每次都在冷却后从零开始，永远攒不满 47px。
- 重写为意图识别：单帧 |delta|≥40 或累积 |total|≥40 即翻页一格；累积不随停顿清零；翻页后 380ms 冷却吞触控板惯性帧，防止一扫连翻。

## 2026-12-07 轮播拖拽误触发点击修复

- 根因：drag 起点在供应商卡上，pointerdown/up 都落在按钮内，松手后浏览器照常派发 click，拖拽变点击。
- 修复：onDragStart 置位 suppressClickRef，onDragEnd 后保留到下一个宏任务（click 在 pointerup 之后派发）；轮播容器 onClickCapture 捕获阶段拦截并阻止默认，先于卡片自身 onClick。

## 2026-12-07 认识完成后的首页形态 + 画廊下线

用户指出 prepare 视图只是孤立的进度卡、导入工作空间被侧栏前置、导入后闪现旧画廊。本轮改造：

### 首页三分支重排（App.tsx homeEditor）
- `onboardingModelSetupActive` → `OnboardingModelSetup`（模型配置三步流，不变）。
- `onboardingSessionActive && agentActiveTodos.length === 0` → `OnboardingInterviewView`
  （访谈段：问题大字 + 输入框；判定不再要求 active 会话等于 onboarding 会话，因为 prepare
  阶段可能切到标准对话视图再回首页，此时 session active 已失效，但访谈视图历史仍由本会话提供）。
- 其余（prepare 段 / done）→ `OnboardingHomeSpace`（对话式空间）。

### 新组件 OnboardingHomeSpace
- 访谈历史气泡流（user 反色 / assistant 卡片底，max-w-[85%]），底部对齐 + 统一 spring 入场。
- prepare 段：气泡流末尾附 todo 进度卡（AgentTodoProgressCard 复用），并保留输入框可继续插话。
- done 段：气泡流保留，附「导入工作空间」入口卡片（FolderOpen 图标 + 说明文案），
  点击走 openAddProjectDialog。画廊不再出现。
- 会话在 ~/giteam 下进行，done 后该目录仍不作为用户项目展示。

### LocalReposOverview 引用移除
- App.tsx 不再 import / 渲染画廊组件；文件本体保留（未删，避免影响其它未跟踪引用）。

### 侧栏 onboarding 兜底修正
- DesktopSidebar 新增 onboardingActive prop（= phase !== done）：
  认识期间「新对话」不再因 visibleRepos 为空而变成「打开工作区」；
  导入动作只由 done 后的首页入口卡片承担。

### 验证
- npm run build ✓ / node --test ✓（59 项）

### 本地状态清理（用户要求重新走流程）
- 删除 ~/giteam/onboarding/state.json（恢复 not_started）、profile.json、GITEAM.md。
- 清空 ~/.giteam/pi-agent/auth.json（{})、models.json（providers/instances 全清）。
- 删除 skills.managed 下本轮安装的 code-review / doc-gen / test-gen。
- 删除 pi-sessions/repos/giteam-5002115ea37fefdf（认识会话全部记录）及 catalog 对应条目。
- 删除 ~/giteam/.giteam（bootstrap 会重建）与 turn-snapshots 残留。

## 2026-12-07 收尾：interview 恢复链路 + prompt 能力表述 + 状态重置

### 状态机修复（App.tsx）
- bootstrap 早期 gate 失败（模型未配置完成）时，interview 恢复此前只会被 return 暂缓且永不重试；
  新增紧跟 model_setup effect 的兜底 effect：`phase === "interview" && onboardingSessionId` 且模型 gate
  通过时调用 `startOnboardingSession()`（内部幂等守卫防重复）。
- resume gate 失败改为 return 暂缓，不再把 phase 降级回 model_setup——避免「配置了模型却被打回配置页」。
- finalize 使用权威历史 todos（`readAgentTodosFromMessages(authorityMessages)`），不再依赖易丢的内存 ref。

### prompt 能力表述
- 运行时工具由 pi xdev 分发器动态暴露（如 manage_skill 可沉淀托管技能，已验证成功创建
  skills.managed/fullstack-dev-helper）；system prompt 明确告知 agent「以实际注入工具为准」，
  避免总结消息误称缺少能力、误导用户以为环境未准备。

### 状态重置（保留用户模型配置）
- ~/giteam/profile.json、GITEAM.md → 重写为 onboarding.rs 内嵌骨架常量（与 Rust 默认完全一致）。
- ~/giteam/onboarding/state.json 删除（read_state 缺省即 not_started）。
- ~/giteam/.giteam/{runs,turn-snapshots} 清空。
- ~/.giteam/pi-sessions/repos/giteam-5002115ea37fefdf 整目录删除（含 session JSONL/sqlite 索引）。
- catalog.json 过滤 appendSystemPrompt 含「入职 agent」的条目（188 → 187）。
- ~/.giteam/pi-agent/skills.managed/fullstack-dev-helper 删除（保留 audit.jsonl）。
- ~/.giteam/memory/repos/giteam-5002115ea37fefdf 删除（onboarding 期间产生的画像图谱）。
- **保留** ~/.giteam/pi-agent/models.json 与 auth.json（用户本次填写的 indemind 配置，明确不想重填 key）。

### 验证
- npm run build ✓ / node --test ✓（59 pass）/ cargo check ✓（24 warnings 为既有未使用函数，无错误）

## 2026-12-08 追加：首页对话流复用 AgentMessageStream + 收尾兜底

### 首页对话复用（第五轮）
用户反馈：首页对话区静态气泡无实时流式渲染、样式与对话区不统一；回复结束无动态收起；且收尾
后无「导入工作空间」引导。

- `OnboardingHomeSpace.tsx`：整体重写为内嵌 `AgentMessageStream`（App.tsx 传入完整 stream
  props，turnManifest/onOpen* 由首页按需置空）。流式 delta、live parts、markdown、样式从此
  与对话视图完全同源。
- 动态收起：`completed` 落地后先等 2.6s 让总结读完，`AnimatePresence` 收起 todo 进度卡，
  再 spring 入场「导入工作空间」入口；completed 时 composer 隐藏，导入卡是唯一后续动作。
- 准备段的 todo 进度卡固定在输入框上方，不再混入消息流。
- 消息容器改为自身 `overflow-y-auto`：不依赖 AgentMessageStream 内部滚动回调也能滚动。

### done 判定加固（事件驱动 todo 快照）
排查发现：pi JSONL 最后一条 assistant 已带 `stopReason: stop`，todo 全部 completed，但
state.json 停在 interview，`onboarding.done` 从未触发。直接 node 模拟完整链路（JSONL →
AgentMessage → `readAgentTodosFromMessages`）能解析出 5 条 completed todo，说明解析器无
问题。剩余嫌疑在 finalize 时机的 `getMessages` 快照兜底与 live→history 换键竞态。

加固：`tool.started` 事件里 `toolName === "todowrite"` 且当前是 onboarding 会话时，直接从
`event.input.todos` 落一份快照到 `onboardingTodosRef`。这条链路不依赖权威历史投影，即使
finalize 时 `getMessages` 拿到空投影/旧快照，也能保证 todo 非空、判定可推进。

新增诊断日志 `onboarding.complete.check session=... mirror=N authority=N used=N open=... phase=... failure=...`
用于后续问题定位。

### 验证
- `npm run build` 通过
- `node --test tests/*.test.mjs` 59 pass

## 2026-12-08 追加：阶段三环境预装确认 + 阶段四开始确认（question 闸口）

用户反馈：准备阶段只写了 profile/GITEAM.md/记忆就「准备完成」，没有帮用户安装相关环境的
环节；装完之后也没有一个明确的「可以开始工作了吗」的收口。

### 流程设计（agent 侧）
把 onboarding 从两阶段扩为四阶段，两个 question 交互作为流程闸口：

- **阶段一**：访谈式提问（不变）
- **阶段二**：准备动作——profile.json / GITEAM.md / memory_write（不变）
- **阶段三（新增）**：环境预装确认——agent 用 `question` 工具发起多选提问，选项按职业给
  建议（开发→运行时/包管理器/CLI，运维→容器/基础设施，法律→文书模板，游戏→引擎工具），
  加一项「暂不需要，我自己装」。用户选择要装的项追加进 todo 列表逐项执行；失败项记录后
  继续；没有安装类工具时明确说明，不硬装
- **阶段四**：开始确认——所有准备完成后用 `question` 工具发起单选「可以开始工作了吗」，
  选项至少含「开始工作」/「再聊聊，我还有需求要说」。选「开始工作」→ 发「准备完成」总结并
  提示可导入工作空间；选「再聊聊」→ 回访谈继续问，判断准备是否满足进入工作条件，满足就
  再次发起阶段四，不满足就按需回到阶段二/三补准备。循环可以多次，直到用户明确选「开始工作」。

约束：两个 question 闸口不可跳过，也不可在同一次 run 里重复发起同一个问题。

### 前端（首页展示）
- `OnboardingHomeSpace` 接入 `QuestionDock`：新增 `activeQuestions` /
  `onReplyQuestion` / `onDismissQuestion` props，question 卡片以 `AnimatePresence` +
  spring 从下方入场，答完消失；todo 进度卡仍在（question 卡优先显示在其上方）
- App.tsx 调用点把 `agentActiveQuestions` / `sendQuestionReply` / `sendQuestionReject`
  完整接进来，与对话视图同一套交互链路（`replyInteraction`）
- question 回答等待期 `DEFAULT_INTERACTION_TIMEOUT = 300s`；阶段四选「再聊聊」后 agent
  发起新一轮访谈提问，用户回复走正常 prompt 路径

### 验证
- `npm run build` 通过
- `node --test tests/*.test.mjs` 59 pass

## 第六轮：待办侧栏化 + 发送按钮统一 + 卡装环境根因与修复

### 用户反馈
- 列表区展开事件组后滚动条出现，列表宽度跳变
- 待办卡设计差，且不该放在输入框上方；应参考正常会话的位置
- 首页输入框的发送按钮样式与正常会话不统一
- 安装环境环节卡住；用户猜测是授权问题，但审批申请没弹出来

### 卡装环境根因（会话 54235a0d 日志定位）
- 授权不是根因：question 工具正常回包（用户选了「Rust 开发环境」），且该预设下安装命令
  实际已开始执行（rustup 下载日志在 toolResult 里）
- 真正卡因：rustup 下载慢，同步 shell 命令撞上 300s 超时被终止；agent 转后台后原 run 仍在
  执行，用户此时发消息被 `agent run already exists` 拒绝，表现为「卡住」
- 防御缺口确认存在：`OnboardingHomeSpace` 原先没有渲染权限卡，若后续真有命令需要审批，
  用户在首页完全看不到入口，会静默等到 300s 超时

### 前端改动（OnboardingHomeSpace.tsx 重写）
- 消息容器加 `[scrollbar-gutter:stable]` + `gt-subtle-scrollbar`，展开事件组不再引发宽度跳变
- 发送按钮换成 shadcn `Button size="icon" variant="default" rounded-full`，与正常会话同一套设计
- 待办进度卡移到右侧 sideRail：`absolute right-6 top-4 w-[276px]`，与 `AgentChatFrame`
  正常会话的进度侧栏同位同宽；入退场走 `AnimatePresence` + spring（340/34/0.9），完成时
  动态收起；消息流为空时保留居中形态避免纯白屏
- 补上权限卡渲染：新增 `permissions` / `onReplyPermission` props，首页最多显示 2 条授权
  （拒绝 / 本次允许 / 总是允许），与正常会话输入区上方的授权卡同一交互语义；App.tsx 调用点
  接入 `agentActivePermissions` 与 `sendPermissionReply`
- QuestionDock 与导入入口保持 spring 入退场；清理了上一轮遗留的孤儿 `</AnimatePresence>`

### prompt.ts 加固
- 阶段三新增两条约束：系统弹授权请求时必须停下等用户批准，不得重复发起或绕过；
  长下载/安装命令（rustup、Node、SDK、依赖）改用后台执行并分步轮询输出、逐段汇报进度，
  避免同步命令等满 300s 超时后中断

### 验证
- `npm run build` 通过
- `node --test tests/*.test.mjs` 59 pass

## 第八轮：选完模型仍跑 gpt-5.5 的时序竞态修复

### 现象
- 用户在模型面板选择新模型后进入认识阶段，composer 与实际请求仍使用 openai/gpt-5.5
- 新 onboarding 会话 JSONL header 实锤：`provider: "openai", modelId: "gpt-5.5"`——
  创建会话时就把旧 draft 传了进去

### 根因（两条链路叠加）
- 前端时序：`handleOnboardingModelSelected` 只调 `startOnboardingSession()`，
  模型 ref 依赖 `selectAgentDraftModel`（React setState）异步生效；闭包内读
  `agentDraftModel` 拿到的是 localStorage 残留的旧 draft（openai/gpt-5.5），
  createSession 因此带上旧模型
- 闸门缺口：`onboardingModelConfigured` 只校验 provider 有凭据（openai key 在
  auth.json 存在），旧 provider + 任意模型都能通过，无法发现模型未被更新

### 修复（App.tsx）
- `startOnboardingSession` 增加 `modelOverride?: string` 显式参数；创建分支里
  `modelOverride || activeAgentModel || agentDraftModel` 依次取值
- `handleOnboardingModelSelected` 改为：先 `normalizeModelRef`，有值时
  `selectAgentDraftModel(normalized)`，再 `startOnboardingSession(normalized || undefined)`
  ——面板选中的模型通过参数直达 createSession，不再赌 setState 生效时序
- 恢复分支模型 gate 不变：磁盘 state 残留脏数据时仍要求面板重新选择

### 环境重置（用户重新走流程）
- `~/giteam/onboarding/state.json` → `{phase:"model_setup", updatedAt:0, sessionId:""}`
  （三字段齐全，缺字段会让 Rust 反序列化失败静默回退 not_started）
- 删除 onboarding 会话 JSONL（session-1796703697897-1.jsonl，id 725d72b5）
- catalog.json 过滤该 sessionId 条目（189→188）
- session-index.sqlite 删除该会话行
- 保留 `~/.giteam/pi-agent/{models.json,auth.json}`（供应商凭据用户还要用）

### 验证
- `npm run build` 通过
- `node --test tests/*.test.mjs` 59 pass

## 第九轮：供应商重复条目 + 重连旧实例拉不到模型列表

### 现象一：每次重试流程，设置里多出一个供应商
- models.json 出现 `openai-compatible.indemind / indemind-2 / indemind-3 / indmind`
  四条——全部指向同一 baseUrl（192.168.50.17:3921/v1），只是名字/大小写不同

### 根因（providers.rs allocate_openai_compatible_provider_id）
- 新建实例 id 只按显示名 slug 生成，同名冲突追加 `-2/-3` 序号；完全不看 baseUrl。
  同一端点换 key 重试 → 每次都注册一个新实例

### 修复（Rust）
- 新增 `find_openai_compatible_provider_by_base_url`：模板入口（无实例 id）先按
  baseUrl 查已有实例复用，找不到再分配新 id；比较统一小写化（HTTP://…/V1 视为同址）
- 回归测试 `connect_openai_compatible_reuses_instance_for_same_base_url`：
  同端点三次提交（含大小写变体、换 key）必须只留一个实例，且最新 key 生效

### 现象二：拿已保存记录再次保存，拉不到模型列表、无法下一步
- 面板「步骤2→3」推进条件是 connectedProviders 快照 diff（connectedAtSelectRef）；
  旧实例本来就已连接，重连后列表不变 → diff 永远不触发 → 卡死在凭据卡

### 修复（前端）
- `submitAgentProviderAuthKey` 返回实际写入的实例 id（openai-compatible 重连
  可能复用已有实例，与传入 id 不同）
- `OnboardingModelSetup.submitConnect` 改为 await 连接结果，拿到实例 id 后显式
  `setActiveProvider + setStep(3)`；不再依赖快照 diff（diff 逻辑保留，用于首次连接）
- `submitOnboardingProviderAuthKey` 透传返回值

### 用户数据清理
- models.json / auth.json 删除 indemind-2、indemind-3、indmind 三个重复条目，
  保留 `openai-compatible.indemind`（65 条历史会话都挂在它上面）
- 删除今天 12:21 重试产生的会话（3f196913，openai/qwen——顺带证明上一轮
  modelOverride 修复已生效：新会话确实用了所选模型而不是残留 draft）
- state.json 保持 model_setup

### 验证
- `cargo test`：347 + 8 + 13 + 7 + 1 全过（含新回归测试）
- `npm run build` 通过；`node --test` 59 pass

## 第十轮修复（2026-12-08 晚）

### 用户反馈
1. onboarding 首页发送按钮与正常会话不同步
2. 消息区滚动条未隐藏
3. rustup 安装长时间未完成，日志一直停在 downloading installer
4. busy 时无法打断输入新内容；输入框比消息列表宽一截

### 根因
- OnboardingHomeSpace 自拼的发送按钮用 SendHorizonalIcon + size-8；正常会话
  PromptInputSubmit 是 ArrowUpIcon（size-8 圆形，icon-sm）——图标不一致是唯一差异
- 消息滚动容器挂的 gt-subtle-scrollbar 是半透明拇指样式，仍然可见；子会话等
  隐藏区域用的是 gt-hidden-scrollbar（width 0）
- rustup 已正确走后台 shell（bg-229809aa），进程活着但 curl 拉
  static.rust-lang.org/rustup-init 在国内网络卡死 5 分钟无字节进展——是网络
  问题不是授权问题；prompt.ts 之前只说了"用后台"没说"卡住要切镜像"
- onSend 在 busy 时被前端 `if (!text || activeSessionBusy) return` 挡掉，没有
  走 runAgentPrompt 内部的排队逻辑；composer 容器 max-w-3xl（768px），
  消息流容器 AgentMessageStream 内层是 max-w-[860px]

### 修复（OnboardingHomeSpace.tsx）
- 发送按钮 idle：ArrowUpIcon size-4（与 PromptInputSubmit 同图标）
- 发送按钮 busy：SquareIcon size-4 fill-current，onClick=onStop（与正常会话
  busy 显示停止按钮语义一致）
- 新增 onStop prop，宿主接 stopAgentPrompt（乐观清 busy + agentClient.abort，
  与正常会话同一函数）
- 输入框 busy 时不再 disabled，placeholder 动态提示「运行中，输入内容将排队…」
- submit 在 busy 时照常调 onSend：runAgentPrompt 内部 early-busy 分支会自动
  enqueueFollowUp，队列卡片由正常会话组件统一渲染（本轮 onboarding 未嵌入
  队列卡片，队列仍会执行，只是没有独立 UI 卡——可后续补）
- composer/消息区/权限/问题/导入入口宽度全部统一 max-w-[860px]
- 滚动容器 gt-subtle-scrollbar → gt-hidden-scrollbar（宽度 0，完全隐藏）

### 修复（prompt.ts 阶段三）
- 新增一条：后台命令超过 60 秒卡在同一阶段 → 停掉、切国内镜像重试
  （rustup 用 RUSTUP_UPDATE_ROOT / RUSTUP_DIST_SERVER=rsproxy.cn，Node 用
  npmmirror，Homebrew 用清华/中科大），重试仍卡住如实说明不要无限等待

### 用户数据清理
- 手动 kill 卡死的 zsh 68874 / curl 68923 进程（rustup 安装失败残留）

### 验证
- `npm run build` 通过（tsc + vite）
- 会话 JSONL 确认 modelId=openai/qwen provider=openai-compatible.indemind
  ——上一轮 startOnboardingSession(modelOverride) 修复生效，本次无需回退

## 第十二轮（2026-12-08 深夜）：「初次相识」纸张卡 + 首页渲染层可扩展架构

### 用户诉求
- 完成认识后，点击「开始工作」收尾，不应停留在已完成的消息流里；首页应回落为一个
  「初次相识」纸张卡。
- 纸张卡点击可展开认识内容页（历史问答 + 准备进度 + 导入入口），右上 X 可折叠回卡片；
  后续想补充/修改认识设定时，从首页卡片再次进入。
- 配色与对话页统一（QuestionDock 选中项描述文字在主色底上可读）。
- 前瞻要求：首页渲染模式后续会有会话、任务提醒、记忆约定、近期关注、邮件等多种卡，
  渲染层要按可扩展架构设计，而不是给「初次相识」单独硬编码。

### 架构判断
- 首页内容不再塞进 homeEditor（homeEditor 只保留 model_setup / interview / 准备段
  三个 onboarding 阶段态；done 后 homeEditor 不渲染任何认识内容）。
- 新增独立保活层 `firstMeetEditor`（absolute inset-0 z-[2]），作为「首页第一渲染卡」
  的挂载点。它与 agentEditor/homeEditor 同为常驻兄弟层，显隐只由
  `(mainMode === "agent") + (onboardingPhase === "done") + firstMeetOpen` 控制，
  切页/切阶段零重挂。
- 渲染层未来扩展模式：done 后首页卡片按「卡种」渲染（初次相识是第一个卡种），数据源
  是各自的 profile/事件快照（当前是 profile.json，后续任务提醒/记忆/邮件同理），渲染
  分发逻辑收敛在 firstMeetEditor 这一层，不再向 agentEditor/homeEditor 塞临时分支。
- `firstMeetOpen` 是卡片的展开态；「收起并回到首页」和右上 X 都折回纸张卡，数据不删，
  随时可以再进入补充。

### 实现
- 新组件 `OnboardingFirstMeetCard`：纸张质感卡（暖纸底 + 折角 + hover 阴影），
  整卡可点展开，右上 X 折叠；内容展示 profile 摘要（职业/语言 + 痛点/工具 chips）。
- 新命令 `onboarding_get_profile`（Rust，读 `~/giteam/profile.json`，字段全可缺省）；
  前端 `onboardingGetProfile()` 带空骨架回退 `EMPTY_PROFILE`。
- `OnboardingHomeSpace`：onContinue 改为可选 prop（只有完成 CTA 需要）；完成卡标题
  「认识与准备都已完成」，两个动作——「直接导入工作空间」和「收起并回到首页」；
  homeEditor 的准备段传入 `completed={false}`，done 分支整体移出 homeEditor。
- `App.tsx`：done 后拉一次 profile.json（依赖只挂 onboardingPhase，避免引用下方
  才声明的 activeAgentSessionId）；`firstMeetEditor` 在 editor 组装处追加为独立层。
- `QuestionDock`：选中项描述文字 `text-muted-foreground` → `text-primary-foreground/80`，
  与对话页主色按钮体系一致。

### 显隐矩阵（done 后）
- mainMode = agent + 折叠：首页显示纸张卡（pt-[12vh] 居中偏上）。
- mainMode = agent + 展开：显示 OnboardingHomeSpace 内容页（z-[2] 盖住卡片层）。
- mainMode = home：纸张卡/内容页全部 invisible，homeEditor/工作区列表不受影响。

### 验证
- `cd apps/desktop && npm run build` 通过（tsc + vite）。
- `cd apps/desktop/src-tauri && cargo check` 无新增错误（历史 unused 警告保持原样）。

## 第十三、十四轮（2026-12-08 深夜）：首页对话空间宽度体系与 done 收尾动效修复

### 用户反馈（第十四轮三问题）
1. 提醒卡片（QuestionDock）布局崩了：问题卡只有约 530px 宽、居中悬浮，远窄于内容列。
2. 输入框 pill 依旧比消息列表宽。
3. 最终确认问题点「开始」后，首页没有切换到「初次相识」内容纸。

### 根因与修复（OnboardingHomeSpace）
- 根容器 `items-center` 让 flex-col 子层按 fit-content 收缩，问题卡/权限卡承载层
  缺 `w-full` → 卡片收缩成内容宽度。移除 items-center，三层承载改为
  `w-full min-w-0 shrink-0` + 内部 860px 居中列。
- 外层又包了一层滚动容器 + 860px 居中列：AgentMessageStream 内部已有完整滚动结构
  与 `max-w-[860px] px-10` 内容列，双重嵌套导致消息文本约 700px、composer pill
  约 796px，滚动条也被限制在内层 780px 容器右缘。改为与 AgentChatFrame 同构：
  `<div className="relative min-h-0 w-full flex-1">{stream}</div>`，滚动与居中列
  完全交给流内部；`empty && preparing` 分支单独一个全高居中容器。
- composer 内容列 `px-8` → `px-10`：与流内部列一致，pill 边缘与消息文本边缘完全
  对齐（860 − 80 = 780px）。
- `bindStreamScroller` 补返回清理函数：`empty && preparing` 分支不挂流，unmount
  时不残留已卸载节点引用。

### 根因与修复（done 收尾链路）
- 状态落盘正常（`~/giteam/onboarding/state.json` phase=done 已写入），问题在 UI：
  done 后 `firstMeetOpen` 默认 false → 直接渲染纸张卡，既没有进入内容纸的过渡，
  也没有从对话空间收起成卡的过程；纸张卡此前只挂在 agent 模式，而点「开始」时
  用户在 home 模式，切层感知缺失。
- `firstMeetOpen` 语义修正为「内容纸默认展开、收起后落卡」：
  - 初始值直接读 `giteam.firstMeet.collapsed.v1` 偏好，冷启动不跳帧；
  - 「收起并回到首页」/右上 X 走 `collapseFirstMeet()`（写偏好 + 收起），
    再次点卡片走 `openFirstMeet()`（清偏好 + 展开）；
  - 纸张卡与展开内容纸统一归属 home 层（agent 页保持正常会话不被内容纸盖住）；
  - homeEditor 三元补 `onboardingPhase === "done" → null` 分支，done 后准备段
    不再重复渲染（消除与纸张卡层叠的隐患）。
- `firstMeetEditor` 两态改为 `AnimatePresence mode="wait"` 互斥渲染 + spring 过渡，
  收起成卡/展开成纸都有动效；`AnimatePresence` 由 `motion/react` 统一导出
  （App.tsx 原有 `motion` import 扩展，不再引 framer-motion）。

### 验证
- `cd apps/desktop && npm run build` 通过（tsc + vite）。
- 待人工核对：问题卡宽度 = pill 宽度 = 消息文本列宽度；滚动条贴窗口右缘且仅一条；
  点「开始」后内容纸保持展开，收起时动态折叠为纸张卡。

## 第十五轮：完成卡去说明化 + 导入后进工作区 + done 后输入不可用修复

### 用户反馈
1. 完成卡的大段说明文字（「收起这段对话后，首页会留下……」）是实现细节，不该给用户看；按钮配色与对话页不一致。
2. 点「导入工作空间」导入成功后没有进入该工作区，仍停留在认识内容纸。
3. 完成卡与输入框同宽同高，看起来像一个假输入框；done 后无法继续发内容。

### 修复
- 完成卡（OnboardingHomeSpace）：删除说明段，改为单行状态条——左侧「准备完成」小字
  （或一次性去向提示），右侧「导入工作空间」（outline xs）+「回到首页」（contrast xs）。
  高度低于 composer pill，不再伪装成输入框；列宽与消息列同源（860/px-10）。
- done 后 composer 不再隐藏：`{!completed}` 门控移除，认识收束后仍可继续对话
  （runAgentPrompt 走同一 onboarding 会话，可打断可补充）。
- 导入跳转（App.tsx）：新增 `enterImportedWorkspaceFromOnboarding()`，
  在 confirmAddProjectLocal / confirmShareImport 成功分支调用——选中工作区 ≠
  onboarding home 时切 navView=home + mainMode=agent，并在完成卡留一条
  「已进入工作区 X，认识会话保留在首页初次相识」提示（collapseFirstMeet 时清空）。
  去掉了此前的轮询定时器草稿，selectedRepo 加 ref 镜像供事件闭包读取。

### 验证
- `cd apps/desktop && npm run build` 通过。
- 待人工核对：导入完成 → 直接落到新工作区对话页；首页卡展开可见去向提示；
  done 后输入框可继续发送。

## 第十六、十七轮收尾 + 环境重置（2026-12-08 深夜）

### 第十六轮：初次相识卡片（用户反馈）
- done 后首页需要一张可点击的「初次相识」纸张卡，而不是直接停在对话空间；
- 卡片展开应是内容纸（认识会话），支持关闭，后续补充认识设定时可以再进来。

### 第十七轮：展开卡片内容串会话（用户反馈：点卡片显示的是项目第一个会话）
- 根因：`firstMeetExpanded` 读 App 顶层 `agentMessages = activeAgentSession.messages`，
  导入工作空间后 active 已切走，内容纸自然读到工作区会话。
- 修复：开/合定义为会话切换意图——`openFirstMeet()` 把 active 切回
  `onboardingFlow.read().sessionId`（冷启动重建会话壳 + 既有链路自动水合消息）；
  `collapseFirstMeet()` 从 `firstMeetReturnSessionRef` 恢复展开前的工作会话。
  不再引入影子消息通道，消息/审批/提问/todo 全部走既有 active 链路。

### 环境重置（保留模型凭据，按第七轮既定口径执行）
- `~/giteam/onboarding/state.json` → `{phase:"model_setup", updatedAt:0, sessionId:""}`；
- `~/giteam/profile.json`、`GITEAM.md` → Rust 骨架常量原文；
- 删除三份认识会话 JSONL（f8fd8ad9 / 2671f31d / 8476920b）及 .lock；
- `pi-sessions/repos/giteam-5002115ea37fefdf/session-index.sqlite` 全表清空；
- `catalog.json` 过滤上述三条（190 → 187）；
- `~/giteam/.giteam/runs`、`~/.giteam/turn-snapshots` 清空；
- `~/.giteam/pi-agent/skills.managed` 仅保留 audit.jsonl；
- `~/.giteam/memory/repos/giteam-5002115ea37fefdf` 删除；
- **保留** `~/.giteam/pi-agent/{models.json,auth.json}`（indemind 凭据与 65 条
  历史会话关联，用户明确不想重填 key）。
- 注意：`giteam.firstMeet.collapsed.v1` 是 App WebView localStorage，进程外无法清理；
  若首屏卡片状态不对，重启 App 后由 openFirstMeet 逻辑自愈。

### 验证
- 清理后复查：state=model_setup、home 仓库目录零会话、catalog 187 条无认识会话、
  memory 无 onboarding 图谱、models/auth 未动。
- 补充：session-index.sqlite 的 `sessions` 表列名是 path/id/cwd（无 session_id 前缀），
  首轮按 id/session_id 匹配未命中；已按表名直接清空（sessions 3 → 0）。

## 第十八轮：完成协议兜底 + 输入框与对话模块同源（2026-12-08 深夜）

### CTA 不出现（用户反馈）
- 现象：agent 输出「准备完成 ✅」总结后停在准备段，「导入工作空间」入口始终不出现。
- 根因：`maybeCompleteOnboarding` 硬性要求 todo 全部 completed；agent 漏把阶段四的
  收口 todo 标完成时，phase 永远停在 interview → done 分支不渲染 → CTA 永不出现。
- 修复：finalize 把权威消息历史传进收尾判定；`hasOpen` 但最后一条 assistant 正文
  以「准备完成」开头（阶段四既定协议标记）时视为收束，落 done 并打 debug 日志。
  失败轮不兜底——失败应留在会话里让 agent 重试，不能把失败伪装成完成。

### 输入框统一（用户反馈）
- 首页对话空间此前是自拼 pill input + ArrowUp 按钮：宽度体系、发送按钮配色、
  排队/停止语义都与对话模块不一致。
- 替换为对话模块同源的 `DeepAgentComposer`：模型/思考档/权限三项跟随同一套
  宿主状态（`agentConfiguredModelCandidates` / `activeAgentModel` /
  `applyAgentModel` / `applyAgentThinkingLevel` / `agentPermissionPreset`）；
  完全访问确认复用 `FullAccessRiskDialog`；主题 token 用同一套
  `readHostThemeTokens` + MutationObserver 同步。附件/斜杠/建议面板按需留空，
  引擎按未挂载能力渲染。自拼 input 的 draft/submit 状态机整体移除。

## 第十八轮回归重置（2026-12-08）

验证上一轮两处修复前，按既定口径重置认识流程数据：

- `~/giteam/onboarding/state.json` → `model_setup`
- `~/giteam/profile.json` / `GITEAM.md` → `onboarding.rs` 骨架常量原文
- 删除 `pi-sessions/repos/giteam-5002115ea37fefdf` 下认识会话 JSONL 与锁文件，清空其 `session-index.sqlite` 的 `sessions` 表
- `catalog.json` 过滤认识条目（removed 1 / kept 187）；清空 runs 与 turn-snapshots
- 删除 `memory/repos/giteam-5002115ea37fefdf`；`skills.managed` 仅留 `audit.jsonl`
- **保留** `pi-agent/models.json` 与 `auth.json`（indemind 凭据）

待验证项：① agent 输出「准备完成」总结后无需漏标 todo 即可触发「导入工作空间」CTA（协议兜底）；② 认识对话输入框与对话模块 `DeepAgentComposer` 同源，宽度/样式/发送按钮一致。

## 第十九轮：认识对话视图列对齐修复

**根因**：`AgentMessageStream` 的消息列左漂由 `AgentChatFrame` 在 Card 上挂
`container-type: inline-size` + `--chat-content-left`（纯 CSS calc，宽屏居中、
窄屏左漂、极窄钉 8px 下限）驱动；`OnboardingHomeSpace` 当时只给输入框写
`mx-auto max-w-860`，消息流拿不到变量退化为 `margin-left:auto`，于是消息列
左对齐、输入框居中，视觉上「内容区超出输入框宽度」。

**修复（对齐机制同源，不复制数值）**：
- `AgentChatFrame.tsx` 导出 `NAVIGATOR_WIDTH_RAIL`（原私有常量）。
- `OnboardingHomeSpace` 根容器挂 `containerType: "inline-size"` +
  `chatContentLeftCss(NAVIGATOR_WIDTH_RAIL)`，与对话帧同一份 calc。
- 输入框列、权限提示列、question 列、完成 CTA 列从 `ml-auto mr-auto max-w-[860px]`
  改为对话帧 footer 同款 `ml-[var(--chat-content-left)] w-[860px] max-w-full px-10`，
  五处内容列与消息流共享同一左缘，窄屏同样连续收窄。

`npm run build` 通过；`node --test tests/*.test.mjs` 63/63 通过。

## 第十九轮补充：左侧导航选中底色提亮

误调已回滚（`AgentMessageNavigator` 的 `BASE_OPACITY` 保持 0.3）。
实际目标：`DesktopSidebar` 的 `SessionRow` 选中滑块，浅色下
`color-mix(var(--text) 8%)` 偏深，降到 6% 提亮一档；hover（5%）与
active（7%）梯度关系不变。

### 二次提亮

6% 仍偏深。`SessionRow` 滑块改为消费既有 token `--selection-sidebar-bg`，
浅色值从 5% 降到 3%（dark 的 `#323234` 不动）。hover/active 的行内
5%/7% 梯度保留（hover 比选中块深一档是反馈强度设计，方向正常）。

## 第二十轮：访谈→准备段视图切换提前

**现象**：agent 已宣布「开始按计划准备环境」，界面仍停在访谈大字模式。

**根因**：视图分支用 `agentActiveTodos.length === 0` 判定「还在访谈」。
agent 收敛后往往先做只读勘察（看现状/查环境）再写 todo，这段时间无 todo，
视图卡在访谈模式，把准备宣言当问题展示。

**修复**：新增派生信号 `onboardingPreparationStarted`——todo 非空，或
权威 parts 中存在任一 `toolCall`（访谈期协议禁止工具，question 闸口只在
准备段出现，不受影响）。视图分支改用该信号，切换时机从「todo 写入」
提前到「首个工具调用」。
