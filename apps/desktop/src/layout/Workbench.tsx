import type { CSSProperties, ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { ElasticSplitter } from "../components/elastic-panel-resize/ElasticSplitter";

export type PanelPlacement = "bottom" | "right" | "hidden";

const SIDEBAR_MIN_WIDTH = 292;
const SIDEBAR_MAX_WIDTH = 340;
/* 侧栏向右延伸段：盒宽比可见宽度多出的量（=内容壳左圆角半径）。多出的部分压在内容
   区之下（aside z-2 < section z-3），只在内容壳左圆角的凹区透出侧栏色——衔接处不露
   画布底板色；拖拽调宽时延伸段随侧栏整体活动。布局流用负 margin 拉回（内容区起点=
   可见宽度处），可见宽度与拖拽边界（292-340）语义不变。首页（底板语义、壳透明无圆角）
   不延伸——section 已透明，延伸段会整条透出成白带 */
const SIDEBAR_EXTEND = 14;
const RIGHT_PANEL_MIN_WIDTH = 520;
const RIGHT_PANEL_MAX_WIDTH = 1120;

// 扫动曲线：设计系统 motion token（320ms + 强 ease-out 贝塞尔），对齐
// --gt-sidebar-motion-duration/ease。单调无过冲、缓入缓出，比物理 spring 稳定平缓
// （spring 速度继承会在连续切换中产生回摆）。
const SWEEP_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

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
  /** 模式切换通道：几何瞬时落位；false = 手动开关，扫动 + 不提前淡出。 */
  sidebarInstant?: boolean;
  /** 多面板通道：同屏多会话时扫动动画期间 editor 每帧变宽，各面板消息文本逐帧断行
   *  （全量 reflow×20 帧）必卡——几何跳过扫动瞬时落位（一次 reflow）；单面板保留扫动观感。
   *  用户裁决：多面板「没有滑动、一次到位」即可。 */
  sidebarSweepInstant?: boolean;
  /** 侧栏向右延伸段（SIDEBAR_EXTEND）：对话/模块内容壳有左圆角需要凹区透侧栏色时开；
   *  首页底板（壳透明无圆角）关，否则延伸段在透明 section 下整条露出成白带 */
  sidebarExtend?: boolean;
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
  // 侧栏壳层（侧栏/左分割条/右栏）完全脱离 motion 插值管线，几何与显隐由 React
  // style 直写、扫动用 CSS transition。原因（结构性，调参救不了）：motion 的
  // duration:0「瞬时」终值并非同步写 DOM——被排进 motion 帧循环（animateSingleValue
  // 的 shouldSkip 分支走 frame.update(...)，rAF 下一帧落地），晚 React commit 一帧。
  // 展开瞬间撕出混合帧：面板头让位 padding 已消失（标题左移）而 marginRight 未切
  // （editor 未让位）——「面板向左抖一下再展开」的晃感即此。同一状态的派生写入必须
  // 走单一提交管线（VS Code 侧栏=根 class + CSS 派生、shadcn Sidebar=纯 CSS
  // transition 同思想），本处联动量小，React 同帧 style 即等价形态。
  // 瞬变通道（多面板终态 / reduce-motion）不带 transition=与 padding 同帧原子；
  // 单面板扫动用 CSS 布局渐变（与 motion 的 JS tween 同为逐帧 reflow，省每帧 JS 写入）。
  const instantShell = props.sidebarSweepInstant || Boolean(reduceMotion);
  const sweep = `width 0.32s ${SWEEP_EASE}, margin-right 0.32s ${SWEEP_EASE}`;
  // opacity 分流逐项对齐历史语义：模式切换 200ms 随新页整体浮入；手动收起延迟到
  // 扫动尾段（300ms）才隐去（消除面板落在轨条上的幻影投影）；手动展开立即显回。
  const sidebarTransitionCss = instantShell
    ? "none"
    : props.sidebarInstant
      ? `opacity 0.2s ${SWEEP_EASE}`
      : props.sidebarCollapsed
        ? `${sweep}, opacity 0.16s ${SWEEP_EASE} 0.3s`
        : `${sweep}, opacity 0.16s ${SWEEP_EASE}`;
  // splitter 的 margin 必须与 width 同曲线同步渐变：净占 = width + margin 左右，
  // 展开态恒 0（32-16×2）。margin 直写 + width 渐变会撕出一帧净占跳变——收起帧一
  // 净占 +32（editor 先右跳再滑回）、展开帧一 -32（editor 先左跳再滑回），
  // 即「动作中晃一下」的来源。同 duration 同 ease → 净占(t) 恒 0，editor 零扰动。
  const splitterTransitionCss = instantShell
    ? "none"
    : `width 0.32s ${SWEEP_EASE}, margin-left 0.32s ${SWEEP_EASE}, margin-right 0.32s ${SWEEP_EASE}, opacity 0.32s ${SWEEP_EASE}`;
  const cls =
    (props.panelPlacement === "right"
      ? "wb wb-panel-right"
      : props.panelPlacement === "hidden"
        ? "wb wb-panel-hidden"
        : "wb wb-panel-bottom") +
    (!props.activityBar ? " wb-no-activity" : "") +
    (props.sidebarCollapsed ? " wb-sidebar-collapsed" : "");
  const resolvedSidebarWidth = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(props.sidebarWidth)));
  const sidebarExtendWidth = props.sidebarExtend ? SIDEBAR_EXTEND : 0;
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
      {/* 层叠浮卡链：轨条画布 < 侧栏列（弧+影落轨条灰） < 内容列（弧+影落侧栏白）。
          内容列左伸叠在侧栏列上（App 壳 -left-3），弧线凹区露的是侧栏列自己的底色——
          完整面板的衔接不露画布灰；影从弧线在同色底上自然渐起，无直角切口。 */}
      <aside
        className="wb-sidebar"
        style={{
          flex: "0 0 auto",
          // 盒宽 = 可见宽 + 延伸段：延伸段压在内容区之下，供内容壳圆角凹区透出侧栏色
          width: resolvedSidebarWidth + sidebarExtendWidth,
          minWidth: 0,
          // visible：软阴影与溢出面板不被裁切；内部滚动由 DesktopSidebar 负责
          overflow: "visible",
          zIndex: 2,
          // 抽屉模型：面板本体位置永不动；只动画「占据的空间」（margin-right 负值），
          // 面板向右溢出压在内容区（z-3）之下——收起=被内容区左缘扫过覆盖，展开=被掀开露出。
          // 展开态让位延伸段（margin=-EXT）保持内容区起点=可见宽度处；收起连延伸段一起让位。
          // opacity 由 sidebarVisible 驱动（对话模式且几何已落位才可见）。
          // 首挂载无 before-change style，transition 不触发=等价 motion 的 initial={false}。
          marginRight: props.sidebarCollapsed
            ? -(resolvedSidebarWidth + sidebarExtendWidth)
            : -sidebarExtendWidth,
          opacity: props.sidebarVisible ? 1 : 0,
          transition: sidebarTransitionCss,
        }}
      >
        {props.sideBar}
      </aside>
      <div
        className={props.sidebarResizing ? "wb-splitter wb-splitter-left active" : "wb-splitter wb-splitter-left"}
        style={{
          flex: "0 0 auto",
          width: props.sidebarCollapsed ? 0 : 32,
          minWidth: 0,
          marginLeft: props.sidebarCollapsed ? 0 : -16,
          marginRight: props.sidebarCollapsed ? 0 : -16,
          opacity: props.sidebarCollapsed ? 0 : 1,
          pointerEvents: props.sidebarCollapsed ? "none" : "auto",
          transition: splitterTransitionCss,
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
      </div>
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
      <div
        className={props.rightPanelResizing ? "wb-splitter wb-splitter-right active" : "wb-splitter wb-splitter-right"}
        aria-hidden={!rightPanelOpen}
        style={{
          flex: "0 0 auto",
          width: rightPanelOpen ? 32 : 0,
          minWidth: 0,
          marginLeft: rightPanelOpen ? -16 : 0,
          marginRight: rightPanelOpen ? -16 : 0,
          opacity: rightPanelOpen ? 1 : 0,
          pointerEvents: rightPanelOpen ? "auto" : "none",
          transition: splitterTransitionCss,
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
      </div>
      <section
        className="wb-panel"
        aria-hidden={!rightPanelOpen}
        style={{
          display: "flex",
          flex: "0 0 auto",
          width: rightPanelOpen ? resolvedRightPanelWidth : 0,
          minWidth: 0,
          opacity: rightPanelOpen ? 1 : 0,
          pointerEvents: rightPanelOpen ? "auto" : "none",
          overflow: "hidden",
          borderTop: 0,
          borderLeft: rightPanelOpen ? "1px solid var(--line)" : 0,
          transition: sidebarTransitionCss,
        }}
      >
        {props.panel}
      </section>
    </div>
  );
}
