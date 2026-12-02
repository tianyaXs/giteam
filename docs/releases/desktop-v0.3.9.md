# Giteam Desktop v0.3.9

发布标签：`desktop-v0.3.9`

## 本版重点

- **修复 Windows 打开即风扇狂转、界面卡顿无法正常使用**：0.2.58 UI 大改版引入的三处持续负载（永久 rAF 帆船动画、空闲屏保每 5 秒必败 IPC + 整窗 blur、宠物窗 25Hz 指针 IPC）与两组高频轮询叠加，Windows WebView2 上 CPU 满载。本版全部按平台分支治理：
  - 帆船导航动画：Windows 空闲自动休眠 rAF（`SAILING_IDLE_EPSILON`/`SAILING_WAKE_DISTANCE`/`SAILING_BOB_GRACE_MS`），滚动/浮动窗口期外零帧提交；macOS 永久 rAF 逐帧保留
  - 空闲水滴屏保：Windows 直接跳过内容保护链（原来每 5s 必败的 `viewport_capture` IPC + 整窗 blur 闪烁彻底移除）；macOS 失败路径加缓存不再重复 IPC
  - 宠物窗指针轮询 macOS 40ms / Windows 200ms；云端列表 macOS 5s / Windows 30s（对话框打开时 5s，点「连接手机」立即刷新）；服务状态 macOS 1.5s / Windows 6s
- **平台检测切换到 Tauri 官方 `plugin-os`**（`std::env::consts::OS` 编译期常量，经插件 init 脚本注入 `window.__TAURI_OS_PLUGIN_INTERNALS__`，同步属性非 IPC）：
  - 免疫 UA 缩减 / 企业策略覆盖 / 裸子串误判（`"win"` 撞 `"darwin"`）等全部 UA 层陷阱
  - 主窗口与宠物窗口共用一套注入，值必然一致
  - 需要主窗口与 `desktop-pet` capability 同时授权 `os:default`（均已配置）
  - **不保留浏览器开发模式回退**：插件注入缺席（壳异常/权限漏配）时 `desktopPlatform.ts` 显式抛错，失败点清晰可定位，杜绝静默误判
  - Rust 侧在桌面插件区（updater/process/deep-link 同区）注册 `tauri_plugin_os::init()`
- macOS 使用体验**逐帧保持不变**：所有 Windows 降级只影响 Windows 分支，macOS 路径完全走原逻辑

## 继承自 0.3.8 / 0.3.7 / 0.3.6 / 0.3.5（发布时不要退回）

- 视觉模型 input 回填；IME 确认键组合窗口期识别；日历单次任务默认与回显
- Windows 仍钉 `tianyaXs/pi_agent_rust@9daf269d`，保留 `windows_process_extensions_raw_attribute` feature gate；工具链 `nightly-2026-08-31`；`giteam-core` recursion_limit 512
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 150 分钟

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows
- Windows 老机器升级后风扇噪音与 UI 卡顿应显著改善

## 发布

```bash
git tag desktop-v0.3.9 && git push origin desktop-v0.3.9
```
