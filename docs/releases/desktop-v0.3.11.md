# Giteam Desktop v0.3.11

发布标签：`desktop-v0.3.11`

## 本版重点

- **统计模块上线**：导航新增统计页，汇总 token 消耗与会话数据；成熟组件栈实现，页面整体带 Lenis 惯性滚动，交互丝滑；费用暂不计费展示（计费标准待定，后续再补）
- **统计页视觉细节**：卡片悬浮顶部描边在深色主题下改为中性亮色，不再发暗；导航统计图标重绘（StatsBars）
- **子会话查看重设计**：右栏子会话纸张抽屉，运行中可实时查看事件流
  - 「查看」与自动展开是同一进程视图：同 sessionId 面板复用，不再重建壳清空已流入内容
  - 运行中打开非阻塞：首帧立即渲染种子提问 + 已流入的实时步骤，权威快照后台对账合并（此前 getMessages 在 run 期间拿不到内容会卡骨架屏）
  - 步骤计数只数真实工具调用，思考不再计入；快照与伪桶按 toolCallId 去重，无重复行、无无名 "tool" 行
  - 段头标题与步骤计数同口径：思考不参与段名投票，工具段不再误叫「已思考」
  - 内容增高自动贴底跟随（带惯性）；读者上滚暂停、回底恢复；隐藏滚动条避免出现/消失时内容宽度抖动变形
- **子会话面板布局修复**：右侧展开不再缺提问部分、布局错位
- **子任务看门狗可视化**：看门狗杀掉的子任务（wall/stall 超时）失败摘要明确标注原因，不再误显为工具错误

## 继承自 0.3.10 / 0.3.9 / 0.3.8 / 0.3.7 / 0.3.6 / 0.3.5（发布时不要退回）

- **macOS 签名 keychain auto-lock 21600s**（0.3.10 首跑失败根因：60 分钟编译 + 3600s auto-lock，codesign 前锁链挂起等 GUI 授权直到 150 分钟 job 超时——本版沿用修复后的 workflow，勿回退）
- Windows 打开即风扇狂转修复：帆船动画空闲休眠 rAF、空闲屏保跳过内容保护链、宠物窗指针轮询降频、云端列表与服务状态定时刷新降频
- 平台检测走 Tauri 官方 `plugin-os` 编译期常量；记忆 agent 自主驱动（memory_write 工具）；首轮提问不再丢失；重启后历史消息卡片合并
- Windows 仍钉 `tianyaXs/pi_agent_rust@9daf269d`；工具链 `nightly-2026-08-31`；`giteam-core` recursion_limit 512
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 150 分钟
- updater manifest 由 finalize job 合并三平台（`includeUpdaterJson: false`），避免并发上传 latest.json 404

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows
- 子会话运行中点「查看」应立即见提问与实时步骤，与自动展开同一视图

## 发布

```bash
git tag desktop-v0.3.11 && git push origin desktop-v0.3.11
```
