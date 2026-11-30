# Giteam Desktop v0.3.5

发布标签：`desktop-v0.3.5`

## 本版重点

- 修复内置视觉模型（kimi-for-coding / Kimi Coding）发图仍提示"看不到图"：旧版本只写 `{id, name}` 进 models.json，条目缺 `input` 声明导致模型能力被误判为纯文本
- 模态判定新增路由缺省轨：与 pi 内核 provider_metadata 一致（kimi-for-coding 路由 input=[text, image]，别名 kimi-coding 同样命中），deepseek 等纯文本官方端点判定不变
- 旧用户的 models.json 缺 `input` 行在保存/更新供应商时自动回填 `[text, image]`，已有显式声明优先保留
- 新用户种子模型目录（seed）与目录加载同样带 `input` 声明，新会话不再注入图片降级提示
- 修复侧栏会话标题泄露系统提示：图片降级通知（「系统提示：用户本次还发送了 N 张图片…」「当前端点不支持图像输入…」）不再进入标题派生，标题只取用户真实输入

## 继承自 0.3.4 / 0.3.3 / 0.3.1（发布时不要退回）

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
git tag desktop-v0.3.5 && git push origin desktop-v0.3.5
```
