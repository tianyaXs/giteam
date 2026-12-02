/**
 * 桌面端平台检测（主窗口 / 宠物窗口共用）。
 *
 * 实现：Tauri 官方 os 插件注入的 platform 常量（std::env::consts::OS）。
 * - Rust 编译期按目标三元组写死，运行时不可能变
 * - 插件 init 脚本写入 window.__TAURI_OS_PLUGIN_INTERNALS__，JS 读取是同步属性访问
 *   （非 IPC），首帧可用、零开销、主窗口/宠物窗口值一致
 * - 免疫 UA 缩减 / UA 策略覆盖 / 裸子串误判（如 "win" 撞 "darwin"）等 UA 层全部陷阱
 *
 * 需要 capabilities 授权 os:default（主窗口与 desktop-pet 均已配置）。
 * 不保留 UA 回退：桌面壳内插件必然就绪，纯浏览器环境不在支持范围；
 * 壳异常（插件未注册/capability 漏配）时显式抛错，便于排查。
 */
export type DesktopPlatform = "windows" | "macos" | "other";

const PLATFORM_INTERNALS = "__TAURI_OS_PLUGIN_INTERNALS__" as const;

type OsInternals = { platform?: string };

function readPlatform(): string {
  const internals = (window as unknown as Record<string, unknown>)[
    PLATFORM_INTERNALS
  ] as OsInternals | undefined;
  const value = internals?.platform;
  if (typeof value !== "string" || value.length === 0) {
    // plugin-os 缺席说明壳异常（插件未注册/capability 漏配），显式失败便于排查。
    throw new Error(
      "plugin-os internals missing: ensure tauri_plugin_os::init() and os:default capability"
    );
  }
  return value;
}

export function detectDesktopPlatform(): DesktopPlatform {
  // 官方枚举：linux/macos/ios/freebsd/.../windows（见 @tauri-apps/plugin-os 文档）。
  // 桌面业务只关心三分支：windows / macos / 其余（含 linux）。
  switch (readPlatform()) {
    case "windows":
      return "windows";
    case "macos":
      return "macos";
    default:
      return "other";
  }
}

/** Windows（WebView2）专用降级判定；macOS / Linux 恒为 false，走原生路径。 */
export function isWindowsDesktop(): boolean {
  return detectDesktopPlatform() === "windows";
}

// plugin-os 的 platform 是编译期常量，值在进程生命周期内不变；模块加载时算一次即可。
// 保持同步接口不变，调用方（App / IdleDroplets / PetWindowApp / AgentSailingNavigator）零改动。
const CACHED = detectDesktopPlatform();
export { CACHED as DETECTED_DESKTOP_PLATFORM };
