# Giteam Desktop v0.3.4

发布标签：`desktop-v0.3.4`

## 本版重点

- 修复自定义 OpenAI 兼容端点（中转 / 内网网关）图片输入：连接与保存自定义供应商时把模态声明写入 models.json 条目，pi 内核不再把 image block 替换成「不支持图片」占位符
- 新用户开启 GLM 等中转模型后首次会话即可发送截图，无需手工编辑 models.json
- 老用户重连同一中转端点时自动回填缺失的 input 声明，已有显式声明优先保留
- 发送前把 giteam 的图片能力乐观判定同步进 pi 内核，模型切换 / 会话恢复后立即生效

## 继承自 0.3.3 / 0.3.1（发布时不要退回）

- Windows 仍钉 `tianyaXs/pi_agent_rust@9daf269d`，保留 `windows_process_extensions_raw_attribute` feature gate（0.3.0 的 E0658）
- 工具链 `nightly-2026-08-31`；`giteam-core` recursion_limit 512
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8
- 附件预览管线与 PDF 一步适配（0.3.3）

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows

## 发布

```bash
git tag desktop-v0.3.4 && git push origin desktop-v0.3.4
```
