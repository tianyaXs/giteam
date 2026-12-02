# Giteam Desktop v0.3.10

发布标签：`desktop-v0.3.10`

## 本版重点

- **修复新会话首轮提问丢失**：此前首个 user prompt 会被后台记忆抽取管线吸收（中转出现两次请求，第一次发给抽取、第二次才是真正提问），首轮回复答非所问。e7496a3 连续 user 消息合并、首轮 prompt 直接进入当轮 agent 运转，不再等待抽取完成
- **记忆改为 agent 自主驱动**（参考 dsh「单一运转 agent」原则）：
  - 砍掉后台记忆抽取管线：stage1 worker、抽取队列、抽取子代理、`memory.extraction` 事件、UI 沉淀进度条与前端轮询全部移除
  - agent 通过 `memory_write` 工具在正常回合内自主判断哪些内容值得沉淀，记忆存储事件由当前运转的 agent 承担
  - 同一轮里用户 prompt 与 agent 主动写入的记忆共享一次 LLM 请求，不再出现额外请求
- **删除死抽取管线约 4200 行**（`stage1.rs`、4 个抽取 examples、`SubagentHost` 抽取方法、抽取事件变体、UI 抽取组件）：无死路径、单一真相源，逻辑干净
- **修复重启后历史消息卡片碎片化**：历史 JSONL 行不携带 turnId，相邻 assistant 现在允许合并（`mayMergeAdjacentAssistants` 空 turnId 对空 turnId 放行，user 行会打断合并保证不跨回合误并），重启后不再拆成多个小卡片
- macOS 使用体验**逐帧保持不变**：所有改动对 macOS 路径无平台差异影响

## 继承自 0.3.9 / 0.3.8 / 0.3.7 / 0.3.6 / 0.3.5（发布时不要退回）

- Windows 打开即风扇狂转修复：帆船动画空闲休眠 rAF、空闲屏保跳过内容保护链、宠物窗指针轮询降频、云端列表与服务状态定时刷新降频
- 平台检测走 Tauri 官方 `plugin-os` 编译期常量，不保留浏览器开发者模式回退
- 视觉模型 input 回填；IME 确认键组合窗口期识别；日历单次任务默认与回显
- Windows 仍钉 `tianyaXs/pi_agent_rust@9daf269d`，保留 `windows_process_extensions_raw_attribute` feature gate；工具链 `nightly-2026-08-31`；`giteam-core` recursion_limit 512
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 150 分钟

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows
- 新会话首轮提问不再丢失；重启后历史消息不再碎片化

## 发布

```bash
git tag desktop-v0.3.10 && git push origin desktop-v0.3.10
```
