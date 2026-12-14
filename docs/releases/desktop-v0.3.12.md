# Giteam Desktop v0.3.12

发布标签：`desktop-v0.3.12`

## 本版重点

- **全新首页与新手引导**
  - 访谈式新手引导：首次启动走完模型配置（ProviderMark 厂商标识、模型选择），完成后直达首页
  - 首页 AI 策展仪表盘：问候区、项目卡、AI 建议、巡检报告（可打开阅读，支持 `giteam://` 引用跳转）
  - 系统检查 agent：定时巡检项目并产出报告；主动巡检设置（总开关 + 四源授权，默认全关）落盘 `proactive-settings.json`
- **插件系统上线**
  - 插件市场一键安装与管理面板（AgentPluginGrid），marketplace 清单与本地安装合并展示
  - 安装期并发 clone 竞争修复（唯一 temp + 按名互斥）；清单字段类型差异降级处理不再炸整份安装
  - 插件技能接入扫描面（`skill_paths` → installed_plugin_skill_dirs），装完即可用
- **内嵌浏览器**
  - 右栏浏览器标签页（主窗口子 webview 内嵌渲染），agent 可用 `browser_use` 工具自主导航/点击/读取
  - 引擎换成 chromiumoxide CDP 控制器，治本点击超时；URL 打开走 5 层透传进面板
- **Computer Use**
  - `computer_use` 自动挡 + `guide` 引导挡：agent 可在授权后操作电脑，动作绿标 / 引导蓝标
  - 坐标 0~1000 归一化；权限 fail-closed（无辅助功能权限时静默失败即拒绝）
- **同屏多会话面板**
  - 工作区支持多会话面板并列（设置可开关，默认关闭保持旧单窗口模式）
  - 单击侧栏开新面板；拖拽支持分屏停靠与交换，指示框与落点所见即所得；Escape 取消拖拽
- **中途插话（steer）**
  - agent 运行中发送的消息经 pi `register_message_fetchers` 真·中轮注入当前轮，不再等本轮结束
  - bash 只读白名单 fail-closed；限额类错误不再重试
- **性能根治**
  - 「点会话列表卡几秒」系列根治：水合门状态机、消息落地同步化、多写者 updater 纪律、GitChangesPanel memo 闭合、流式 delta 节流
  - 启动屏不透明背景：弃用 backdrop-filter（淡出期 blur 对加载内容逐帧重采样导致旋转 logo 掉帧）
- **稳定性修复**
  - 自动化调度：线程 panic 曾永久瘫痪调度且零痕迹——catch_unwind 重建、日志落盘 `automation-scheduler.log`、过期一次性任务重算后补跑
  - Windows HTTPS 10057：pi fallback 用 winsock select 等 writable + SO_ERROR 弃用假成功的 peer_addr
  - control server（手机/云端路径）挂 tokio runtime，修 web_search 等 reqwest 调用 panic 卡死
  - bash 前台命令自实现：不再依赖 pi trap（Windows cmd/pwsh 下 trap 注入失败的根因）
  - pi 空文本块清洗：发往 kimi/minimax 前过滤空 text 块，修 HTTP 400
  - 自定义 provider 图片输入乐观解锁 + 服务端 image 拒收自动降级重试（不再静默丢图）
  - 模型选择器手机/桌面双向同步（control server 文件桥接 + 防循环）
  - 云端桥接韧性：tunnel 常驻单例 + supervisor 重扫、双进程让位、HttpCancel 真中断
  - 消息流分页：首载尾部 50 条，残留全量路径保持不变
  - 卸载/关闭弹窗后整窗卡死：radix dismissable-layer 双实例 body pointer-events 竞争收敛
  - 保活层非激活态位移归零，修「打开会话整页上移」

## 继承自 0.3.11 / 0.3.10（发布时不要退回）

- macOS 签名 keychain auto-lock 21600s（60 分钟 auto-lock 曾在签名前锁链挂起直到 job 超时）
- updater manifest 由 finalize job 合并三平台（`includeUpdaterJson: false`）；本版起 finalize 透传 release body 到 `latest.json` notes，更新向导「更新内容」不再为空
- Windows 仍钉 `tianyaXs/pi_agent_rust@82e7e6f8`（HTTPS 修复 fork）；工具链 `nightly-2026-08-31`
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 150 分钟

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows
- 内嵌浏览器与 Computer Use 均需在审批中显式放行；权限数据落 `.giteam/permissions.json`（团队共享）

## 发布

```bash
git tag desktop-v0.3.12 && git push origin desktop-v0.3.12
```
