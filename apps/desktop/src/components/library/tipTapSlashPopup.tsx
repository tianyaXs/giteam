import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { autoUpdate, computePosition, flip, shift, offset } from "@floating-ui/dom";
import { ReactRenderer } from "@tiptap/react";
import { exitSuggestion, type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import type { Editor } from "@tiptap/core";
import { cn } from "../../lib/utils";
import { setSlashRenderInjector, type SlashItem } from "./tipTapSlashCommand";

/**
 * 斜杠命令弹层（Multica createSuggestionPopupRender 同构）：
 *
 * 定位在命令层（injector）做，不在 React 组件里做——这是本文件的核心架构点。
 * suggestion 的 onUpdate props 是展开旧对象构造的（clientRect 引用不变），
 * 组件内 useEffect([props.clientRect)] 只会在 mount 跑一次；而 mount 时 items=[]
 * （initialItems 默认空）组件 return null 无 DOM，定位 effect 早退 → 弹层永远
 * 停在 left-0 top-0（lab/真机双实证的「钉左上角」根因）。Multica 的做法：
 * injector 的 onStart/onUpdate 直接对 DOM 壳 computePosition + autoUpdate，
 * 与 React 渲染/ref 时序完全解耦。
 *
 * - 弹层壳 = 命令层 createElement 挂 body（fixed z 序、定位、出场动画都在这层）。
 * - ReactRenderer 只渲染列表内容（项/高亮/键盘导航仍是声明式）。
 * - 外点/focus 离开/窗口失焦 → exitSuggestion（Multica installOutsideListeners 同构）。
 * - onMouseDown preventDefault 防点击抢焦点（Multica 同款铁律）。
 */

type PopupHandle = {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
};

const SlashPopup = forwardRef<PopupHandle, SuggestionProps<SlashItem>>(function SlashPopup(props, ref) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const items = props.items;

  // 高亮重置只跟随查询变化：props 引用每次 updateProps 必换（range/clientRect/command
  // 都是新对象），不能作信号——否则键盘导航引发的更新会把刚设的高亮洗回 0。
  // query 不变则 items（filter 纯函数输出）内容不变，无需镜像 items state。
  const prevQueryRef = useRef(props.query);
  useEffect(() => {
    if (prevQueryRef.current === props.query) return;
    prevQueryRef.current = props.query;
    setSelectedIdx(0);
  }, [props]);

  // 选中项滚入视野。
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const el = list.children[selectedIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

  const pick = (item: SlashItem) => props.command(item);

  useImperativeHandle(
    ref,
    () => ({
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        if (event.key === "ArrowDown") {
          setSelectedIdx((i) => (i + 1) % Math.max(items.length, 1));
          return true;
        }
        if (event.key === "ArrowUp") {
          setSelectedIdx((i) => (i - 1 + Math.max(items.length, 1)) % Math.max(items.length, 1));
          return true;
        }
        if (event.key === "Enter" && !event.shiftKey) {
          const item = items[selectedIdx];
          if (item) pick(item);
          return true;
        }
        return false;
      },
    }),
    [items, selectedIdx, props]
  );

  if (items.length === 0) return null;

  return (
    <div ref={listRef} className="p-1" role="listbox">
      {items.map((item, i) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={i === selectedIdx}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left",
              i === selectedIdx ? "bg-[var(--nav-item-hover-bg)]" : "hover:bg-[var(--nav-item-hover-bg)]"
            )}
            onMouseDown={(e) => e.preventDefault() /* 防焦点抢夺，保选区 */}
            onClick={() => pick(item)}
          >
            {/* 圆角图标底座（Multica 同款） */}
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-[var(--chrome-line)] bg-[var(--bg-panel)] text-[var(--text-secondary)]">
              <Icon className="size-3.5" aria-hidden />
            </span>
            <span className="flex-1 truncate text-[12.5px] text-[var(--text)]">{item.label}</span>
            {item.hint ? (
              <span className="shrink-0 font-mono text-[11px] text-[var(--text-tertiary)]">{item.hint}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
});

/** injector 会话（onStart 建/onExit 清；扩展层钩子每次重注入闭包，必须挂模块级）。 */
let renderer: ReactRenderer<PopupHandle> | null = null;
let popup: HTMLDivElement | null = null;
let removeOutsideListeners: (() => void) | null = null;
let removeAutoUpdate: (() => void) | null = null;

function cleanup(): void {
  removeOutsideListeners?.();
  removeOutsideListeners = null;
  removeAutoUpdate?.();
  removeAutoUpdate = null;
  renderer?.destroy();
  renderer = null;
  popup?.remove();
  popup = null;
}

/** 定位：锚 = props.clientRect()（decoration rect，带 anchor fallback）；autoUpdate 跟随滚动/换行。 */
function updatePosition(el: HTMLDivElement, clientRect: (() => DOMRect | null) | null | undefined): void {
  if (!clientRect) return;
  const virtualEl = { getBoundingClientRect: () => clientRect() ?? new DOMRect() };
  void computePosition(virtualEl, el, {
    placement: "bottom-start",
    strategy: "fixed",
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
  }).then(({ x, y }) => {
    if (popup !== el) return;
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
  });
}

function trackPosition(el: HTMLDivElement, clientRect: (() => DOMRect | null) | null | undefined): void {
  removeAutoUpdate?.();
  removeAutoUpdate = null;
  if (!clientRect) return;
  const virtualEl = { getBoundingClientRect: () => clientRect() ?? new DOMRect() };
  removeAutoUpdate = autoUpdate(virtualEl, el, () => updatePosition(el, clientRect), {
    ancestorScroll: true,
    elementResize: true,
    layoutShift: true,
  });
}

/** 是否点击在弹层/编辑器内（外点退出判定）。 */
function isInsideSuggestionSurface(target: EventTarget | null, editor: Editor): boolean {
  if (!(target instanceof Node)) return false;
  return editor.view.dom.contains(target) || !!popup?.contains(target);
}

function installOutsideListeners(editor: Editor): void {
  removeOutsideListeners?.();
  const doc = editor.view.dom.ownerDocument;
  const exit = () => exitSuggestion(editor.view);
  const onPointerDown = (event: PointerEvent) => {
    if (isInsideSuggestionSurface(event.target, editor)) return;
    exit();
  };
  const onFocusIn = (event: FocusEvent) => {
    if (isInsideSuggestionSurface(event.target, editor)) return;
    exit();
  };
  const onWindowBlur = () => exit();
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("focusin", onFocusIn, true);
  window.addEventListener("blur", onWindowBlur);
  removeOutsideListeners = () => {
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("focusin", onFocusIn, true);
    window.removeEventListener("blur", onWindowBlur);
  };
}

export function installSlashRender(editor: Editor) {
  setSlashRenderInjector(() => ({
    onStart: (props: SuggestionProps<SlashItem>) => {
      cleanup();
      renderer = new ReactRenderer(SlashPopup, { props, editor });
      const doc = editor.view.dom.ownerDocument;
      popup = doc.createElement("div");
      popup.className =
        "library-tt-slash fixed left-0 top-0 z-[90] w-60 overflow-hidden rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] p-1 shadow-xl";
      popup.appendChild(renderer.element);
      doc.body.appendChild(popup);
      installOutsideListeners(editor);
      trackPosition(popup, props.clientRect);
      updatePosition(popup, props.clientRect);
    },
    onUpdate: (props: SuggestionProps<SlashItem>) => {
      renderer?.updateProps(props);
      if (popup) {
        trackPosition(popup, props.clientRect);
        updatePosition(popup, props.clientRect);
      }
    },
    onKeyDown: (props: SuggestionKeyDownProps) => {
      if (props.event.key === "Escape" || props.event.key === "Esc") {
        // Esc 只关弹层：preventDefault+stopPropagation 防止同一按键再关宿主层
        // （Multica MUL-5429 同款：radix/Base UI 的 dismiss 监听 document 气泡相不
        // 看 defaultPrevented，不停传播会把宿主 Dialog 一起关掉丢草稿）。
        props.event.preventDefault();
        props.event.stopPropagation();
        cleanup();
        return true;
      }
      return Boolean(renderer?.ref?.onKeyDown(props));
    },
    onExit: () => {
      cleanup();
    },
  }));
}
