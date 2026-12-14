import { motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { cn } from "../../lib/utils";

type OnboardingCarouselProps<T> = {
  /** 轮播项（原样传给 renderItem）。 */
  items: T[];
  /** 单卡宽度（px）；步距 = 卡宽 + gap。 */
  itemWidth: number;
  /** 单卡高度（px）；不传则由内容撑开。传值可保证所有卡片同一尺寸。 */
  itemHeight?: number;
  gap?: number;
  /** 受控索引：翻页、圆点、拖拽吸附都走 onIndexChange。 */
  index: number;
  onIndexChange: (index: number) => void;
  renderItem: (item: T, index: number) => ReactNode;
  /** 两端渐隐宽度（px）。 */
  fadeSize?: number;
  /** footer 左侧插槽（如返回），绝对定位不挤压居中控件。 */
  footerLeft?: ReactNode;
  /** footer 右侧插槽（如「更多」折叠开关）。 */
  footerRight?: ReactNode;
  className?: string;
};

/** 通用横向轮播：拖拽惯性 + 滚轮/触控板翻页 + 箭头/圆点，两端 mask 渐隐。 */
export function OnboardingCarousel<T>({
  items,
  itemWidth,
  itemHeight,
  gap = 20,
  index,
  onIndexChange,
  renderItem,
  fadeSize = 64,
  footerLeft,
  footerRight,
  className,
}: OnboardingCarouselProps<T>) {
  const count = items.length;
  const step = itemWidth + gap;
  const clamp = (value: number) => Math.max(0, Math.min(count - 1, value));
  // 滚轮意图识别：单帧达到一格阈值立即翻页（鼠标滚轮格 / 触控板快扫）；
  // 小幅事件持续累积且不随停顿清零——「一点一点慢慢滚」也能翻页。
  // 翻页后短冷却吞掉触控板惯性帧，避免一扫连翻。
  const wheelAccumRef = useRef(0);
  const wheelCooldownRef = useRef(0);
  // 拖拽抑制点击：drag 起点落在卡片上时，pointerdown/up 都在按钮内，
  // 松手后浏览器照常派发 click。onDragStart 置位，onDragEnd 后保留一小段窗口，
  // 由容器 onClickCapture 拦截（捕获阶段先于卡片自身 onClick）。
  const suppressClickRef = useRef(false);

  function handleWheel(event: React.WheelEvent) {
    const { deltaX, deltaY } = event;
    const now = Date.now();
    if (now - wheelCooldownRef.current < 380) return;
    // 本屏没有页面级滚动，横滚与纵滚都驱动翻页：
    // 触控板横滚走 deltaX，普通鼠标滚轮只有 deltaY，取绝对值更大的分量。
    const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
    if (delta === 0) return;
    const WHEEL_NOTCH = 40;
    const total = wheelAccumRef.current + delta;
    if (Math.abs(delta) >= WHEEL_NOTCH || Math.abs(total) >= WHEEL_NOTCH) {
      wheelAccumRef.current = 0;
      wheelCooldownRef.current = now;
      const next = clamp(index + (total > 0 ? 1 : -1));
      if (next !== index) onIndexChange(next);
      return;
    }
    wheelAccumRef.current = total;
  }

  return (
    <div className={className}>
      <div
        className="py-2"
        onWheel={handleWheel}
        onClickCapture={(event) => {
          if (!suppressClickRef.current) return;
          event.stopPropagation();
          event.preventDefault();
          suppressClickRef.current = false;
        }}
      >
        <div
          className="overflow-hidden"
          style={{
            WebkitMaskImage: `linear-gradient(to right, transparent 0, black ${fadeSize}px, black calc(100% - ${fadeSize}px), transparent 100%)`,
            maskImage: `linear-gradient(to right, transparent 0, black ${fadeSize}px, black calc(100% - ${fadeSize}px), transparent 100%)`,
          }}
        >
          <motion.div
            className="flex cursor-grab items-stretch active:cursor-grabbing"
            style={{ gap }}
            drag="x"
            dragConstraints={{ left: -(count - 1) * step, right: 0 }}
            dragElastic={0.14}
            dragMomentum
            dragTransition={{
              power: 0.24,
              timeConstant: 220,
              bounceStiffness: 420,
              bounceDamping: 34,
            }}
            onDragStart={() => {
              suppressClickRef.current = true;
            }}
            onDragEnd={(_, info) => {
              const projected = info.offset.x + info.velocity.x * 0.14;
              onIndexChange(clamp(index + Math.round(-projected / step)));
              // click 在 pointerup 之后派发：保留标记到下一个宏任务，让捕获拦截赶得上。
              window.setTimeout(() => {
                suppressClickRef.current = false;
              }, 0);
            }}
            animate={{ x: -index * step }}
            transition={{ type: "spring", stiffness: 320, damping: 34, mass: 0.9 }}
          >
            {items.map((item, itemIndex) => (
              <div
                key={itemIndex}
                className="shrink-0"
                style={{ width: itemWidth, height: itemHeight }}
              >
                {renderItem(item, itemIndex)}
              </div>
            ))}
          </motion.div>
        </div>
      </div>
      <div className="relative mt-4 flex items-center justify-center gap-5">
        {footerLeft ? (
          <div className="absolute left-0 flex items-center">{footerLeft}</div>
        ) : null}
        <button
          type="button"
          aria-label="上一项"
          disabled={index === 0}
          onClick={() => onIndexChange(clamp(index - 1))}
          className="flex size-8 items-center justify-center rounded-full border border-border/60 bg-card text-muted-foreground transition-all hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronLeft className="size-4" />
        </button>
        <div className="flex items-center gap-1.5">
          {items.map((_, dotIndex) => (
            <button
              key={dotIndex}
              type="button"
              aria-label={`第 ${dotIndex + 1} 页`}
              onClick={() => onIndexChange(dotIndex)}
              className={cn(
                "h-1.5 rounded-full bg-foreground transition-all",
                dotIndex === index
                  ? "w-5 opacity-70"
                  : "w-1.5 opacity-25 hover:opacity-50",
              )}
            />
          ))}
        </div>
        <button
          type="button"
          aria-label="下一项"
          disabled={index === count - 1}
          onClick={() => onIndexChange(clamp(index + 1))}
          className="flex size-8 items-center justify-center rounded-full border border-border/60 bg-card text-muted-foreground transition-all hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronRight className="size-4" />
        </button>
        {footerRight ? (
          <div className="absolute right-0 flex items-center">{footerRight}</div>
        ) : null}
      </div>
    </div>
  );
}
