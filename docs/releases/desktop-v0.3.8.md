# Giteam Desktop v0.3.8

发布标签：`desktop-v0.3.8`

## 本版重点

- **修复存量配置污染导致视觉模型无法发图（另一台机器复现的根因）**：0.3.5 之前的 seed/live-discovery 只往 `models.json` 写裸 `{id, name}`，pi 内核对缺 `input` 的条目按 provider 路由缺省回退（zai → `[text]`），glm-4.6v 等视觉模型被降级成纯文本、请求层直接丢图
- 修复改为打开设置页/选择器（`list_providers`）时自动回填：内置清单命中的按清单声明补齐（glm-4.6v → `[text, image]`），live-discovery 合入的 id 按路由缺省 + 乐观轨补齐；显式声明（含显式 `["text"]`）一律原样保留，不做收窄或放宽
- 修复源使用纯内置清单（`load_for_listing(auth, None)`），不再自引用被污染的 models.json 覆盖层；升级后无需重新连接 provider 即自动修复
- **修复输入法回车误发送**：macOS WKWebView 确认拼音的 Enter 先触发 `compositionend` 再触发 `keydown`，原 isComposing 守卫拦不住；改为组合窗口期（120ms）+ `keyCode 229` 兜底识别确认键，输入法选词确认不再直接发送
- **修复日历点某天创建任务被默认成每周重复**：点击日历空白格现在默认创建「单次」任务（该天该时只跑一次，跑完自动暂停），并把被点击的具体绝对日期带入表单；表单新增「单次」频率预设，编辑 `once_at` 任务时完整回显日期时间
- 自定义频率表单移除「每天/每周」死逻辑子选项（实际均按周处理）；列表/详情的单次调度文案改为 `单次 · YYYY-MM-DD HH:MM`

## 继承自 0.3.7 / 0.3.6 / 0.3.5（发布时不要退回）

- 流式回复与结束态块间距一致性（元素级 margin）；图片能力通知保持结构化 `runtime.notice` 事件；模态判定单一事实源 `model_supports_images`
- Windows 仍钉 `tianyaXs/pi_agent_rust@9daf269d`，保留 `windows_process_extensions_raw_attribute` feature gate；工具链 `nightly-2026-08-31`；`giteam-core` recursion_limit 512
- macOS runner `macos-15`；Linux `ubuntu-24.04` 并安装 pipewire / gbm / EGL / wayland
- 前端构建 `NODE_OPTIONS=--max-old-space-size=8192`；npm 钉 10.9.8；job timeout 90 分钟

## 说明

- 打开 **设置 → 关于** 即可安装，或在下方下载对应平台安装包
- Windows 建议安装 Git for Windows

## 发布

```bash
git tag desktop-v0.3.8 && git push origin desktop-v0.3.8
```
