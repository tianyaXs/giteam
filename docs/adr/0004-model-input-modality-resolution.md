# ADR-0004: 模型图片输入能力采用「声明 + 路由缺省 + 乐观」三级判定并收敛单一事实源

**Date**: 2026-12-01  
**Status**: accepted  
**Deciders**: Giteam maintainers

## Context

桌面端 0.3.3–0.3.5 连续出现图片输入能力判定问题：第三方中转端点上传图片被误拒（0.3.3 前）、kimi-for-coding 条目缺 `input` 导致误拒（0.3.4/0.3.5）、以及最严重的——判断「不支持图片」的提示词被直接拼进 system prompt，随后又被标题剥除逻辑当成任务标题留在模型列表里（0.3.5 标题泄露）。根因有两层：

1. **判定漂移**：能力判定逻辑分散在清单映射（`providers.rs::declared_input_types`）与会话保险层（`service.rs::session_supports_images`）两处，各自维护规则，随迭代漂移。
2. **缺省语义缺失**：pi models.json 条目允许省略 `input` 字段（旧版 kimi 条目、新用户手工导入），此时两处判定各自给出不一致的缺省值。

对照 DSH（deepseek-harness）的实现，其模型目录用三级继承解析输入模态：`declaredInput ?? base?.input ?? defaultInput`（参考 `packages/llm/llm-pi-ai/src/catalog.ts`），条目声明优先、路由级缺省兜底、最终全局缺省收尾。能力不足时抛结构化 `LlmError('UNSUPPORTED_CONTENT')`，不污染 prompt 文本。

## Decision

### 1. 判定收敛到单一事实源

所有「模型是否支持图片输入」的判定必须经过 `providers.rs::model_supports_images(declared_input, provider, base_url)`，禁止调用方内联规则：

- `Some(声明)` → 照声明判（物化/回填 models.json 场景）；
- `None` → 路由缺省轨（`pi::provider_metadata::provider_routing_defaults` 含 `Image` 即命中，覆盖 kimi-for-coding 及其别名）+ giteam 乐观轨（自定义 provider 或第三方 endpoint 按支持处理）。

清单映射需要「乐观叠加显式声明」时，由调用方把声明结果与本函数（传 `None`）OR 起来，语义保持 0.3.4 以来的行为。

### 2. 缺 input 继承路由缺省（DSH 语义）

条目缺 `input` 不再视为「只有 text」：先回查 pi 路由缺省（`provider_metadata` 的 `input`），再落到 giteam 乐观缺省。这与 DSH 的 `declaredInput ?? base?.input ?? defaultInput` 继承链等价——DSH 的第三级全局缺省是 `[text]`，giteam 的产品决策是把乐观（第三方/自定义默认支持图片）并入第三级，因为用户明确要求「默认允许图片」。

### 3. 能力拒绝走结构化事件，不进 prompt

判断「不支持图片」的通知必须走 `runtime.notice` 结构化事件（`service.rs`，0.3.6 根修），由 UI 渲染为会话通知；prompt 文本逐字节保持干净。这是 DSH `LlmError('UNSUPPORTED_CONTENT')` 的对应物——能力不足是运行时事件，不是模型可读指令。标题剥除兼容层继续保留，用于清洗 0.3.5 及更早版本遗留的历史会话标题。

## Alternatives Considered

### Alternative 1: 只修 service 保险层，不动清单映射

- **Pros**: 改动最小。
- **Cons**: 两处判定继续漂移，同一条模型在不同路径得出不同能力，正是 0.3.5 标题泄露的结构性根因。
- **Why not**: 修标不修因。

### Alternative 2: 全量硬声明——物化时把所有条目 `input` 写死为清单值，不设缺省轨

- **Pros**: 数据完全显式，无隐式行为。
- **Cons**: pi 官方清单更新（如 kimi-for-coding 后来声明 image）时，旧条目无法享受；新用户连接未知第三方端点会被拒图，违背「默认允许图片」的产品要求。
- **Why not**: 与用户明确的乐观默认冲突。

## Consequences

### Positive

- 能力判定单一出口，回归测试直接锁定函数行为（`providers.rs::tests::model_supports_images_single_source_of_truth`）。
- 条目缺 `input` 的遗留数据与新用户场景语义一致且可预期：路由有声明听路由，否则乐观。
- prompt 不再承载元指令，标题泄露从源头消除。

### Negative

- 乐观轨意味着对个别确实不支持图片的第三方端点首次发图会失败一次，再由 service 层去图纯文本重试兜底——一次额外往返换取零配置可用性。

### Risks

- **风险**：pi 路由缺省数据未来变更（如某路由撤销 `Image`），行为随之变化。**缓解**：路由缺省来自 pi SDK 常量而非本地表，随 pi 版本一起测试；`model_supports_images` 单测锁定关键条目。
- **风险**：历史 0.3.5 会话中已物化的脏标题无法自动恢复。**缓解**：保留标题剥除兼容逻辑清洗已知模式。

## References

- `crates/giteam-core/src/pi_agent/providers.rs`（`model_supports_images` 单一事实源）
- `crates/giteam-core/src/pi_agent/service.rs`（`session_supports_images` 保险层、`runtime.notice` 结构化通知）
- DSH 参考实现：`deepseek-harness/packages/llm/llm-pi-ai/src/catalog.ts`（三级继承链）
- 0.3.5 修复记录：`docs/releases/desktop-v0.3.5.md`
