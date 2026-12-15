# Giteam Desktop v0.3.13

发布标签：`desktop-v0.3.13`

## 本版重点

- **修复资产关联图谱容器不可见时崩溃**（Sigma `Container has no width`）
  - 初始化前二次守护：effect 的零尺寸检查与延迟建场景之间容器被隐藏（tab 切走、面板收起）时不再创建 WebGL 场景；恢复尺寸由既有 ResizeObserver 机制重建
  - 场景存活期容器隐藏时以官方 `allowInvalidContainer` 开关空转（width 置 1），不再 throw；容器恢复尺寸后渲染自动继续
- **修复历史会话打不开（模型配置不可用时自动降级）**
  - 冷启动恢复会话时，pi 按会话记录的 provider/model 校验；该模型被删除（重置模型配置、删除自定义 provider）或凭据已清时校验 throw，`messages` 等只读路径整链失败，历史会话全部落空状态
  - 现在模型/供应商缺失（`Model/Provider ... not found`）或凭据缺失（`No API key found for provider ...`）时自动降级：`provider/model` 置空用当前默认配置重建，`session_path` 不变——历史完整可读，发消息走默认模型
  - 会话记录不洗：保留原模型信息，重新配置同名 provider 后恢复自动回到原模型；降级幂等且留 `eprintln` 痕
  - 回归测试：`model_unavailable_error_matches_sdk_validation_text`（真实 SDK 错误样本 + 反例防误判）

## 继承自 0.3.12 / 0.3.11（发布时不要退回）

- macOS 签名 keychain auto-lock 21600s；updater manifest 由 finalize job 合并三平台并透传 release body 到 `latest.json` notes（更新向导「更新内容」数据源）
- Windows 钉 `tianyaXs/pi_agent_rust@82e7e6f8`（HTTPS 修复 fork）；工具链 `nightly-2026-08-31`
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 150 分钟

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows

## 发布

```bash
git tag desktop-v0.3.13 && git push origin desktop-v0.3.13
```
