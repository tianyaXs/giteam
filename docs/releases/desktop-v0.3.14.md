# Giteam Desktop v0.3.14

发布标签：`desktop-v0.3.14`

## 新增功能

- **供应商品牌图标**
  - 输入框的模型徽章显示当前模型服务商的品牌图标（OpenAI、Anthropic、Kimi、DeepSeek、Qwen 等），一眼识别正在使用的模型
  - 设置 → 模型：已添加的供应商列表与详情标题显示品牌 logo；自定义供应商属于 OpenAI 兼容协议，自动使用 OpenAI 图标；无法识别的供应商以首字符标识
- **自定义供应商管理**
  - 已添加的自定义供应商支持右键菜单删除，删除前弹窗二次确认，误触不会直接丢失配置
- **设置界面精简**
  - 供应商列表简化为「logo + 名称」，移除协议/模型数量副行
  - 模型行仅保留开关（开关状态已表达显示与否），移除「显示中 / 已隐藏」文字标记
  - 移除「全部显示 / 全部隐藏」批量按钮

## 体验改进

- 多窗口：切换或替换窗口中的会话时，始终定位到最新消息
- 「拉到最新」按钮：仅在真正离开最新位置时出现，点击必达底部；阅读历史时不会被自动拽回
- 滚动跟随整体重写：流式输出期间跟随更稳，阅读历史不被打断，滚回底部附近自动恢复跟随

## 继承自 0.3.13 / 0.3.12（发布时不要退回）

- macOS 签名 keychain auto-lock 21600s；updater manifest 由 finalize job 合并三平台并透传 release body 到 `latest.json` notes（更新向导「更新内容」数据源）
- Windows 钉 `tianyaXs/pi_agent_rust@82e7e6f8`（HTTPS 修复 fork）；工具链 `nightly-2026-08-31`
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 150 分钟

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows

## 发布

```bash
git tag desktop-v0.3.14 && git push origin desktop-v0.3.14
```
