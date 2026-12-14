import { memo, useCallback, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "../../lib/utils";

/** 悬浮滚动文本：溢出时 hover 用 WAAPI 驱动横向循环滚动，两端遮罩淡入淡出；
 *  不溢出/减少动态时保持普通截断。布局类（flex-1/min-w-0 等）由调用方传入，
 *  文本色/字号同样走 className（会话行标题与首页消息行共用）。
 *  用 Web Animations API 而非 framer-motion：translateX 循环动画走合成器，
 *  切会话等主线程长任务期间照跑不丢帧（framer 主线程动画会被饿死且抢 rAF，
 *  表现为「切会话时悬浮其他会话行卡」）。 */
export const ScrollingText = memo(function ScrollingText({
  text,
  className,
  title,
}: {
  text: string;
  className?: string;
  /** 原生 tooltip（截断时用户仍可读到元信息，如来源与时间）。 */
  title?: string;
}) {
  const reduceMotion = useReducedMotion();
  const containerRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);
  const overflowRef = useRef(0);
  const animRef = useRef<Animation | null>(null);
  const [masked, setMasked] = useState(false);

  // 回位：cancel 循环动画前用 computed transform 读当前 x（循环分段+停顿下
  // progress 不线性，矩阵才是准确位置），从当前位置平滑归零，结束后撤遮罩。
  const stopScrolling = useCallback(() => {
    const content = contentRef.current;
    const anim = animRef.current;
    if (!content) return;
    if (!anim) {
      setMasked(false);
      return;
    }
    animRef.current = null;
    const computed = getComputedStyle(content).transform;
    const currentX = computed && computed !== "none" ? new DOMMatrixReadOnly(computed).m41 : 0;
    anim.cancel();
    if (Math.abs(currentX) < 1) {
      setMasked(false);
      return;
    }
    const back = content.animate(
      [{ transform: `translateX(${currentX}px)` }, { transform: "translateX(0px)" }],
      { duration: 200, easing: "ease-out" }
    );
    back.onfinish = () => setMasked(false);
  }, []);

  const handleMouseEnter = () => {
    if (reduceMotion) return;
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;
    // 容器级 truncate（省略号）不会丢弃 scrollable overflow，scrollWidth 仍等于完整文本宽度。
    const overflow = Math.ceil(container.scrollWidth - container.clientWidth);
    if (overflow <= 0) return;
    animRef.current?.cancel();
    overflowRef.current = overflow;
    setMasked(true);
    // 速度约 30px/s：滚动段时长随溢出宽度变化，到末端停顿 → 回程 → 循环前再停 1.2s。
    const scrollMs = Math.min(6, Math.max(1.4, overflow / 30)) * 1000;
    const endPause = 450;
    const loopPause = 1200;
    const total = scrollMs * 2 + endPause + loopPause;
    const at = (ms: number) => ms / total;
    animRef.current = content.animate(
      [
        { transform: "translateX(0px)" },
        { transform: `translateX(${-overflow}px)`, offset: at(scrollMs), easing: "linear" },
        {
          transform: `translateX(${-overflow}px)`,
          offset: at(scrollMs + endPause),
          easing: "ease-in-out"
        },
        { transform: "translateX(0px)", offset: at(scrollMs * 2 + endPause), easing: "linear" },
        { transform: "translateX(0px)" }
      ],
      // easing 标注在各关键帧上=应用于该帧到下一帧的段；首段去程 ease-in-out。
      { duration: total, iterations: Infinity }
    );
  };

  const handleMouseLeave = () => stopScrolling();

  return (
    <span
      ref={containerRef}
      className={cn(
        "relative block truncate text-left",
        masked && "[mask-image:linear-gradient(to_right,transparent,black_10px,black_calc(100%-10px),transparent)]",
        className,
      )}
      // 滚动期间关闭容器省略号，避免"..."与滚过的文字叠画；静止时恢复。
      style={{ textOverflow: masked ? "clip" : "ellipsis" }}
      title={title}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <span ref={contentRef} className="inline-block whitespace-nowrap align-top">
        {text}
      </span>
    </span>
  );
});

export default ScrollingText;
