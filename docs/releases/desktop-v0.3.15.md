# Giteam Desktop v0.3.15

发布标签：`desktop-v0.3.15`

## 新增功能

- 无（本版以修复与体验打磨为主）

## 体验改进

- **macOS 流畅度修复（App Nap 抑制）**
  - 记忆图谱的拖动、缩放不再「一顿一顿」，恢复满帧流畅
  - 从其他应用或桌面空间切回时不再出现白屏（两者同根：系统窗口节能判定误把渲染帧率压到约 10Hz）
- **标题编辑态视觉优化**
  - 多维表格与表格的标题点击进入编辑时，去除突兀的边框，编辑态与静态视觉统一

## 继承自 0.3.14 / 0.3.13（发布时不要退回）

- macOS 签名 keychain auto-lock 21600s；updater manifest 由 finalize job 合并三平台并透传 release body 到 `latest.json` notes（更新向导「更新内容」数据源）
- Windows 钉 `tianyaXs/pi_agent_rust@82e7e6f8`（HTTPS 修复 fork）；工具链 `nightly-2026-08-31`
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 150 分钟

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows

## 发布

```bash
git tag desktop-v0.3.15 && git push origin desktop-v0.3.15
```
