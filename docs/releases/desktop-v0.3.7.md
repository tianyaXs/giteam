# Giteam Desktop v0.3.7

发布标签：`desktop-v0.3.7`

## 本版重点

- **修复流式回复与结束态排版不一致**：输出过程中块间距明显小于完成后，结束一瞬间整体“撑开”
- 根因是 Streamdown 的 streaming 模式给每个顶层 markdown 块套 `display:contents` wrapper，父级 `space-y-4` 的 margin 落在不生成盒模型的 wrapper 上而失效；结束后切回 static，wrapper 消失、margin 突然生效
- 修复改为把块级间距声明在块元素自身（对齐 DSH 的元素级 margin 思路），streaming / static 两种 DOM 结构都命中，相邻块 margin 折叠后仍为 1rem；标题沿用 Streamdown 的 `mt-6 mb-2`
- 同步补齐自定义 `FlatFenceBlock` 覆盖掉的官方代码块间距；table / blockquote / hr 组件映射自带间距，不重复覆盖

## 继承自 0.3.6 / 0.3.5 / 0.3.4 / 0.3.3 / 0.3.1（发布时不要退回）

- 图片能力通知保持结构化 `runtime.notice` 事件；模态判定保持单一事实源 `model_supports_images`（0.3.6）
- Windows 仍钉 `tianyaXs/pi_agent_rust@9daf269d`，保留 `windows_process_extensions_raw_attribute` feature gate（0.3.0 的 E0658）
- 工具链 `nightly-2026-08-31`；`giteam-core` recursion_limit 512
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8
- 自定义 OpenAI 兼容端点模态声明与重连回填（0.3.4）；附件预览管线与 PDF 一步适配（0.3.3）

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows

## 发布

```bash
git tag desktop-v0.3.7 && git push origin desktop-v0.3.7
```
