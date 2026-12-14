import { AnimatePresence, motion } from "motion/react";
import { PencilLine, Sparkles, X } from "lucide-react";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import type { OnboardingProfile } from "../../lib/onboarding";

type OnboardingFirstMeetCardProps = {
  /** profile.json 快照：agent 写了什么就展示什么，全空时显示引导文案。 */
  profile: OnboardingProfile;
  /** 打开内容页（展开后的对话空间）。 */
  onOpen: () => void;
  /** 折叠回首页（不删除，下次进入仍可见）。 */
  onClose: () => void;
};

/** 与首页其它动效同源的 spring。 */
const cardSpring = { type: "spring" as const, stiffness: 340, damping: 34, mass: 0.9 };

/** 纸张折角几何：右上角折一个 28px 的三角形，同主题色，无独立元素。 */
function foldCorner() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute right-0 top-0 size-7 rounded-tr-2xl bg-gradient-to-bl from-muted/90 to-muted/20 [clip-path:polygon(100%_0,0_0,100%_100%)]"
    />
  );
}

function summaryLine(profile: OnboardingProfile): string {
  const occupation = profile.occupations[0]?.trim() || "";
  const language = profile.preferences.language?.trim() || "";
  if (occupation && language) return `${occupation} · ${language}`;
  if (occupation) return occupation;
  if (language) return language;
  return "认识尚未完成，继续补充后会更了解你。";
}

function profileChips(profile: OnboardingProfile): string[] {
  const chips = [
    ...profile.painPoints.slice(0, 3),
    ...profile.tools.slice(0, 2),
  ];
  return chips.filter((chip) => chip.trim().length > 0).slice(0, 4);
}

/**
 * 首页第一渲染卡「初次相识」：
 * - 纸张质感（暖纸底 + 折角 + 细腻阴影），不是普通按钮；
 * - 折角本身是打开手势的视觉锚点，整卡可点；
 * - 右上 X 折叠回首页，卡片保留，可从侧栏或再次进入；
 * - 内容来自 agent 在认识阶段写入的 profile.json。
 */
export function OnboardingFirstMeetCard({
  profile,
  onOpen,
  onClose,
}: OnboardingFirstMeetCardProps) {
  const chips = profileChips(profile);
  return (
    <motion.div
      initial={{ opacity: 0, y: 20, rotateX: -6 }}
      animate={{ opacity: 1, y: 0, rotateX: 0 }}
      exit={{ opacity: 0, y: 12, rotateX: 4, transition: { duration: 0.2, ease: "easeIn" } }}
      transition={cardSpring}
      className="relative w-full max-w-[860px] px-8 pt-4"
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onOpen();
          }
        }}
        className={cn(
          "group relative w-full overflow-hidden rounded-2xl border border-border/60 bg-card px-5 py-4 text-left",
          "cursor-pointer shadow-sm transition-all duration-200 hover:border-foreground/25 hover:shadow-md",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        )}
      >
        {foldCorner()}
        <AnimatePresence>
          <motion.button
            key="fold-close"
            type="button"
            aria-label="折叠初次相识"
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
            className={cn(
              "absolute right-2 top-2 flex size-6 items-center justify-center rounded-md",
              "text-muted-foreground/0 transition-colors group-hover:text-muted-foreground",
              "hover:bg-muted hover:text-foreground"
            )}
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.94 }}
          >
            <X className="size-3.5" />
          </motion.button>
        </AnimatePresence>
        <div className="flex items-start gap-4 pr-8">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted">
            <Sparkles className="size-5 text-muted-foreground transition-colors group-hover:text-foreground" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              初次相识
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-normal text-muted-foreground">
                认识档案
              </span>
            </p>
            <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
              {summaryLine(profile)}
            </p>
            {chips.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {chips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 hidden shrink-0 gap-1 text-xs text-muted-foreground group-hover:flex"
            tabIndex={-1}
          >
            <PencilLine className="size-3.5" />
            继续
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
