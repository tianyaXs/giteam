# Giteam Desktop v0.3.6

发布标签：`desktop-v0.3.6`

## 本版重点

- **根修：图片能力通知改为结构化 `runtime.notice` 事件**，由 UI 渲染为会话通知，不再拼进 system prompt。prompt 文本逐字节干净，0.3.5 的「标题泄露系统提示」从源头消除，不再依赖剥除兼容逻辑兜底新版本
- **模态判定收敛单一事实源** `providers.rs::model_supports_images`：清单映射与会话保险层禁止各自内联规则，消除 0.3.5 标题泄露背后的判定漂移根因
- 条目缺 `input` 的三级判定：声明优先 → 路由缺省（kimi-for-coding 路由 `[text, image]`，别名同样命中）→ giteam 乐观轨（第三方/自定义端点默认支持图片），与 DSH `declaredInput ?? base?.input ?? defaultInput` 继承链语义对齐，乐观缺省为产品决策
- 决策记录：[ADR-0004 模型图片输入能力三级判定与单一事实源](../adr/0004-model-input-modality-resolution.md)

## 继承自 0.3.5 / 0.3.4 / 0.3.3 / 0.3.1（发布时不要退回）

- Windows 仍钉 `tianyaXs/pi_agent_rust@9daf269d`，保留 `windows_process_extensions_raw_attribute` feature gate（0.3.0 的 E0658）
- 工具链 `nightly-2026-08-31`；`giteam-core` recursion_limit 512
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8
- 0.3.5 的标题剥除兼容逻辑保留，用于清洗历史会话遗留脏标题
- 自定义 OpenAI 兼容端点模态声明与重连回填（0.3.4）；附件预览管线与 PDF 一步适配（0.3.3）

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows

## 发布

```bash
git tag desktop-v0.3.6 && git push origin desktop-v0.3.6
```
