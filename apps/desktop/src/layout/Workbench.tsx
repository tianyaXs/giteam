import type { CSSProperties, ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ElasticSplitter } from "../components/elastic-panel-resize/ElasticSplitter";

export type PanelPlacement = "bottom" | "right" | "hidden";

const SIDEBAR_MIN_WIDTH = 292;
const SIDEBAR_MAX_WIDTH = 340;
const RIGHT_PANEL_MIN_WIDTH = 520;
const RIGHT_PANEL_MAX_WIDTH = 1120;

export function Workbench(props: {
  activityBar: ReactNode;
  sideBar: ReactNode;
  editor: ReactNode;
  panel: ReactNode;
  panelPlacement: PanelPlacement;
  sidebarWidth: number;
  rightPanelWidth?: number;
  sidebarCollapsed?: boolean;
  /** 面板可见性（对话模式且几何已落位）。与 sidebarCollapsed 分离：模式切换时
   *  旧页先淡出 → 几何瞬时落位 → 面板随新页整体浮入；手动开关时两者同步变化。 */
  sidebarVisible?: boolean;
  /** 模式切换通道：几何瞬时落位（duration 0）；false = 手动开关，扫动 + 不提前淡出。 */
  sidebarInstant?: boolean;
  /** 多面板通道：同屏多会话时扫动动画期间 editor 每帧变宽，各面板消息文本逐帧断行
   *  （全量 reflow×20 帧）必卡——几何跳过扫动瞬时落位（一次 reflow）；单面板保留扫动观感。
   *  用户裁决：多面板「没有滑动、一次到位」即可。 */
  sidebarSweepInstant?: boolean;
  sidebarResizing: boolean;
  rightPanelResizing?: boolean;
  onSidebarWidthChange: (width: number) => void;
  onRightPanelWidthChange?: (width: number) => void;
  onSidebarResizeStart?: () => void;
  onSidebarResizeEnd?: () => void;
  onRightPanelResizeStart?: () => void;
  onRightPanelResizeEnd?: () => void;
}) {
  const reduceMotion = useReducedMotion();
  // 几何扫动用设计系统 motion token（320ms + 强 ease-out 贝塞尔）：单调无过冲、缓入缓出，
  // 比物理 spring 更稳定平缓（spring 速度继承会在连续切换中产生回摆）。
  // 对齐 --gt-sidebar-motion-duration/ease。
  const modeSwitchEase: [number, number, number, number] = [0.22, 1, 0.36, 1];
  const sweepTransition = { duration: 0.32, ease: modeSwitchEase };
  // 按属性覆盖（官方 transition 语法）：几何走 tween 扫动，opacity 按通道分流——
  // 模式切换 200ms 与阅读面同步单元淡入淡出；手动收起延迟到扫动尾段（300ms）才隐去，
  // 手动展开立即以 160ms 显回；被覆盖后 opacity=0，消除面板落在轨条上的幻影投影
  const sidebarTransition = reduceMotion
    ? { duration: 0 }
    : {
        // 模式切换：几何瞬时落位（旧页已淡出，落位不可见），面板随新页 200ms 淡入；
        // 手动开关：320ms 扫动，收起尾段（300ms 后）才隐去、展开立即显回；
        // 多面板（sidebarSweepInstant）：几何同样瞬时落位——扫动逐帧 reflow 必卡
        width: props.sidebarInstant || props.sidebarSweepInstant ? { duration: 0 } : sweepTransition,
        marginRight: props.sidebarInstant || props.sidebarSweepInstant ? { duration: 0 } : sweepTransition,
        opacity: props.sidebarInstant
          ? { duration: 0.2, ease: modeSwitchEase }
          : props.sidebarCollapsed
            ? { duration: 0.16, ease: modeSwitchEase, delay: 0.3 }
            : { duration: 0.16, ease: modeSwitchEase },
      };
  const splitterTransition = reduceMotion
    ? { duration: 0 }
    : props.sidebarSweepInstant
      ? { duration: 0 }
      : { duration: 0.32, ease: modeSwitchEase };
  const cls =
    (props.panelPlacement === "right"
      ? "wb wb-panel-right"
      : props.panelPlacement === "hidden"
        ? "wb wb-panel-hidden"
        : "wb wb-panel-bottom") +
    (!props.activityBar ? " wb-no-activity" : "") +
    (props.sidebarCollapsed ? " wb-sidebar-collapsed" : "");
  const resolvedSidebarWidth = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(props.sidebarWidth)));
  const resolvedRightPanelWidth = Math.round(props.rightPanelWidth ?? 520);
  const hasActivity = Boolean(props.activityBar);
  const rightPanelOpen = props.panelPlacement === "right";
  const style = {
    "--wb-activity-width": hasActivity ? "84px" : "0px",
    "--wb-sidebar-width": `${resolvedSidebarWidth}px`,
    "--wb-sidebar-current-width": props.sidebarCollapsed ? "0px" : `${resolvedSidebarWidth}px`,
    "--wb-right-width": `${resolvedRightPanelWidth}px`,
    display: "flex",
    flexDirection: "row",
    width: "100vw",
    height: "100vh",
    overflow: "hidden"
  } as CSSProperties;

  return (
    <div className={cls} style={style}>
      <aside
        className="wb-activity"
        style={{
          display: hasActivity ? "block" : "none",
          // 84px：三色按钮约 x=16..70，右侧留出余量，避免贴导航右缘被切割
          flex: hasActivity ? "0 0 84px" : "0 0 0px",
          width: hasActivity ? 84 : 0,
          overflow: "visible",
          // 最底层 chrome：内容区收起时左缘落影于其上。
          // 不设 z-index：轨条不创建层叠上下文，tooltip(z-20) 才能直参与上层叠
        }}
      >
        {props.activityBar}
      </aside>
      <motion.aside
        className="wb-sidebar"
        initial={false}
        animate={{
          // 抽屉模型：面板本体位置永不动；只动画「占据的空间」（margin-right 负值），
          // 面板向右溢出压在内容区（z-3）之下——收起=被内容区左缘扫过覆盖，展开=被掀开露出。
          // opacity：由 sidebarVisible 驱动（对话模式且几何已落位才可见），
          // 幻影落影（收起态面板落在轨条上的影子）随之消除
          width: resolvedSidebarWidth,
          marginRight: props.sidebarCollapsed ? -resolvedSidebarWidth : 0,
          opacity: props.sidebarVisible ? 1 : 0,
        }}
        transition={sidebarTransition}
        style={{
          flex: "0 0 auto",
          width: resolvedSidebarWidth,
          minWidth: 0,
          // visible：左右软阴影与溢出面板不被裁切；内部滚动由 DesktopSidebar 负责
          overflow: "visible",
          zIndex: 2,
        }}
      >
        {props.sideBar}
      </motion.aside>
      <motion.div
        className={props.sidebarResizing ? "wb-splitter wb-splitter-left active" : "wb-splitter wb-splitter-left"}
        initial={false}
        // 收起态 x 归 0：恒驻位移会让 transform 盒超出容器（scrollable overflow）。
        animate={props.sidebarCollapsed ? { width: 0, opacity: 0, x: 0 } : { width: 32, opacity: 1, x: 0 }}
        transition={splitterTransition}
        style={{
          flex: "0 0 auto",
          width: props.sidebarCollapsed ? 0 : 32,
          minWidth: 0,
          marginLeft: props.sidebarCollapsed ? 0 : -16,
          marginRight: props.sidebarCollapsed ? 0 : -16,
          pointerEvents: props.sidebarCollapsed ? "none" : "auto"
        }}
      >
        {!props.sidebarCollapsed ? (
          <ElasticSplitter
            value={resolvedSidebarWidth}
            min={SIDEBAR_MIN_WIDTH}
            max={SIDEBAR_MAX_WIDTH}
            direction="grow-right"
            ariaLabel="调整侧栏宽度"
            onChange={props.onSidebarWidthChange}
            onDragStart={props.onSidebarResizeStart}
            onDragEnd={props.onSidebarResizeEnd}
          />
        ) : null}
      </motion.div>
      <section
        className="wb-editor"
        style={{
          flex: "1 1 auto",
          minWidth: 0,
          height: "100%",
          // 顶层遮盖片：压在抽屉（侧栏 z-2）与轨条（z-1）之上，
          // 其左缘即「覆盖/掀开」扫动的边界，落影随之始终一致
          position: "relative",
          zIndex: 3,
        }}
      >
        {props.editor}
      </section>
      <motion.div
        className={props.rightPanelResizing ? "wb-splitter wb-splitter-right active" : "wb-splitter wb-splitter-right"}
        aria-hidden={!rightPanelOpen}
        initial={false}
        // 关闭态 x 归 0：恒驻位移会让 transform 盒超出容器（scrollable overflow）。
        animate={rightPanelOpen ? { width: 32, opacity: 1, x: 0 } : { width: 0, opacity: 0, x: 0 }}
        transition={splitterTransition}
        style={{
          flex: "0 0 auto",
          width: rightPanelOpen ? 32 : 0,
          minWidth: 0,
          marginLeft: rightPanelOpen ? -16 : 0,
          marginRight: rightPanelOpen ? -16 : 0,
          pointerEvents: rightPanelOpen ? "auto" : "none"
        }}
      >
        {rightPanelOpen && props.onRightPanelWidthChange ? (
          <ElasticSplitter
            value={resolvedRightPanelWidth}
            min={RIGHT_PANEL_MIN_WIDTH}
            max={RIGHT_PANEL_MAX_WIDTH}
            direction="grow-left"
            ariaLabel="调整右侧面板宽度"
            onChange={props.onRightPanelWidthChange}
            onDragStart={props.onRightPanelResizeStart}
            onDragEnd={props.onRightPanelResizeEnd}
          />
        ) : null}
      </motion.div>
      <motion.section
        className="wb-panel"
        aria-hidden={!rightPanelOpen}
        initial={false}
        animate={rightPanelOpen
          ? { width: resolvedRightPanelWidth, opacity: 1, x: 0, scale: 1 }
          // 关闭态 x 归 0：自身 overflow:hidden 只裁内容，恒驻 x:28 的 transform 盒
          // 仍会超出 .wb 右缘（scrollable overflow），与保活层 y:16 同病。
          : { width: 0, opacity: 0, x: 0, scale: 1 }}
        transition={sidebarTransition}
        style={{
          display: "flex",
          flex: "0 0 auto",
          width: rightPanelOpen ? resolvedRightPanelWidth : 0,
          minWidth: 0,
          pointerEvents: rightPanelOpen ? "auto" : "none",
          overflow: "hidden",
          borderTop: 0,
          borderLeft: rightPanelOpen ? "1px solid var(--line)" : 0
        }}
      >
        {props.panel}
      </motion.section>
    </div>
  );
}
