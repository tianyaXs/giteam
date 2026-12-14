// 设置 · 主动检查调度：一体化频率卡（成熟组件 SegmentedControl 组装）。
//
// 语义（与后端 proactive.rs ProactiveSettings 一致）：
// - 短间隔档（30 分钟 ~ 12 小时）：间隔语义，无锚点（anchor=null）；
// - 「每天」：锚点 {kind:"daily", time}——固定时刻跑，错过开机补跑；
// - 「每周」：锚点 {kind:"weekly", weekday, time}——weekday 1=周一…7=周日。
//
// 布局：title/description 之下，档位用 SegmentedControl 横排（项目通用分段
// 控件，滑块动画）；参数区同卡联动，全部收拢式控件——间隔 = 子级滑块分段
// （与主档位同款滑动语言），周几 = Select 弹出，时刻 = TimeInput。选项不
// 平铺：列表按钮又满又哑，滑块/弹出才有交互感。切档时参数区 height+opacity
// 过渡收合展开（AnimatePresence），卡体跟着丝滑伸缩。
// 每天 = 时间一行；每周 = 周几 + 时间两行。不再散出第二三张卡片。

import { useId, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "../../lib/utils";
import { SegmentedControl } from "../ui/segmented";
import { TimeInput } from "../common/TimeInput";
import type { ScheduleAnchor } from "../../lib/homeMessages";
import { Field, FieldGroup, FieldLabel } from "../ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

type ProactiveLocale = "zh-CN" | "zh-TW" | "en-US";

const WEEKDAY_OPTIONS: Array<[ProactiveLocale, Array<[string, number]>]> = [
  ["zh-CN", [["周一", 1], ["周二", 2], ["周三", 3], ["周四", 4], ["周五", 5], ["周六", 6], ["周日", 7]]],
  ["zh-TW", [["週一", 1], ["週二", 2], ["週三", 3], ["週四", 4], ["週五", 5], ["週六", 6], ["週日", 7]]],
  ["en-US", [["Mon", 1], ["Tue", 2], ["Wed", 3], ["Thu", 4], ["Fri", 5], ["Sat", 6], ["Sun", 7]]],
];

const COPY = {
  "zh-CN": {
    title: "检查频率",
    description: "多久自主检查一次；每天/每周按固定时刻跑，错过则下次启动补跑。",
    intervalTab: "按间隔",
    dailyTab: "每天",
    weeklyTab: "每周",
    interval: "间隔",
    dailyTime: "时间",
    weeklyDay: "周几",
    weeklyTime: "时间",
  },
  "zh-TW": {
    title: "檢查頻率",
    description: "多久自主檢查一次；每天/每週按固定時刻跑，錯過則下次啟動補跑。",
    intervalTab: "按間隔",
    dailyTab: "每天",
    weeklyTab: "每週",
    interval: "間隔",
    dailyTime: "時間",
    weeklyDay: "週幾",
    weeklyTime: "時間",
  },
  "en-US": {
    title: "Check frequency",
    description: "How often the background check runs. Daily/weekly run at a fixed time; missed runs catch up on next launch.",
    intervalTab: "Interval",
    dailyTab: "Daily",
    weeklyTab: "Weekly",
    interval: "Interval",
    dailyTime: "Time",
    weeklyDay: "Day",
    weeklyTime: "Time",
  },
} as const;

/** 间隔类的候选跨度（分钟；落盘 intervalMin 单一真相源）。 */
const INTERVAL_STEPS = [
  { value: "30", label: "30 分钟" },
  { value: "60", label: "1 小时" },
  { value: "360", label: "6 小时" },
  { value: "720", label: "12 小时" },
];

const DAILY_MIN = 1440;
const WEEKLY_MIN = 10080;
const DEFAULT_TIME = "09:00";
const DEFAULT_INTERVAL = 60;

/** intervalMin → 三类档位名（未知值归入间隔类，参数区会显示最接近候选）。 */
function tabForInterval(intervalMin: number): "interval" | "daily" | "weekly" {
  if (intervalMin === DAILY_MIN) return "daily";
  if (intervalMin === WEEKLY_MIN) return "weekly";
  return "interval";
}

/** 档位切换时锚点就地变形：每天↔每周互转保留时刻，间隔类清锚点。 */
export function anchorForInterval(
  intervalMin: number,
  previous: ScheduleAnchor | null | undefined,
): ScheduleAnchor | null {
  if (intervalMin === DAILY_MIN) {
    return { kind: "daily", time: previous?.time || DEFAULT_TIME };
  }
  if (intervalMin === WEEKLY_MIN) {
    const weekday = previous?.kind === "weekly" ? previous.weekday : 1;
    return { kind: "weekly", weekday, time: previous?.time || DEFAULT_TIME };
  }
  return null;
}

type ProactiveScheduleCardProps = {
  intervalMin: number;
  anchor: ScheduleAnchor | null;
  /** 变更回调（intervalMin 与 anchor 整包提交）。 */
  onChange: (value: { intervalMin: number; anchor: ScheduleAnchor | null }) => void;
  language: ProactiveLocale;
};

/** 一体化频率卡：三类档位（间隔/每天/每周）+ 参数区同卡内聚。 */
export function ProactiveScheduleCard(props: ProactiveScheduleCardProps) {
  const copy = COPY[props.language];
  // SegmentedControl 滑块 layoutId 每实例唯一：多实例同屏时滑块不跨卡串扰。
  const uid = useId();
  // 时刻输入的暂存草稿（null = 显示已保存值；typing 中不回读落盘值防闪烁）。
  const [timeDraft, setTimeDraft] = useState<string | null>(null);
  const anchor = props.anchor;
  const tab = tabForInterval(props.intervalMin);

  const commitTime = (normalized: string | null) => {
    setTimeDraft(null);
    if (!anchor) return;
    // 非法提交回落为合法值（已保存时刻，或默认），不落半态。
    const time = normalized ?? (anchor.time || DEFAULT_TIME);
    props.onChange({
      intervalMin: props.intervalMin,
      anchor:
        anchor.kind === "weekly"
          ? { kind: "weekly", weekday: anchor.weekday, time }
          : { kind: "daily", time },
    });
  };

  const switchTab = (next: "interval" | "daily" | "weekly") => {
    if (next === tab) return;
    const intervalMin = next === "daily" ? DAILY_MIN : next === "weekly" ? WEEKLY_MIN : DEFAULT_INTERVAL;
    props.onChange({ intervalMin, anchor: anchorForInterval(intervalMin, anchor) });
  };

  const weekdays = WEEKDAY_OPTIONS.find(([locale]) => locale === props.language)?.[1]
    ?? WEEKDAY_OPTIONS[0][1];
  // 间隔类参数：当前 intervalMin 不在候选里时显示最接近的更小候选（手改 JSON 兜底）。
  const intervalValue = String(
    INTERVAL_STEPS.some((step) => Number(step.value) === props.intervalMin)
      ? props.intervalMin
      : INTERVAL_STEPS.find((step) => Number(step.value) <= props.intervalMin)?.value ?? INTERVAL_STEPS[0].value,
  );

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-black/[0.08] bg-card px-4 py-3",
        "shadow-[var(--gt-elev-card)] dark:border-border/80 dark:shadow-none",
      )}
    >
      <div className="min-w-0 gap-0.5">
        <div className="font-semibold leading-6">{copy.title}</div>
        <div className="text-[13px] leading-5 text-muted-foreground">{copy.description}</div>
      </div>
      <SegmentedControl
        group={`${uid}-schedule`}
        value={tab}
        onChange={switchTab}
        options={[
          { value: "interval", label: copy.intervalTab },
          { value: "daily", label: copy.dailyTab },
          { value: "weekly", label: copy.weeklyTab },
        ]}
      />
      {/* 切档动效：旧参数区收合淡出 → 新参数区展开淡入，卡体高度丝滑伸缩。
          key={tab} 驱动 AnimatePresence；initial={false} 首帧不播动画。 */}
      <AnimatePresence initial={false} mode="wait">
        <motion.div
          key={tab}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.16, ease: [0.4, 0, 0.2, 1] }}
          className="overflow-hidden"
        >
          <FieldGroup className="gap-2.5">
            {tab === "interval" ? (
              <Field orientation="horizontal">
                <FieldLabel>{copy.interval}</FieldLabel>
                <SegmentedControl
                  group={`${uid}-step`}
                  value={intervalValue}
                  onChange={(value) => props.onChange({ intervalMin: Number(value), anchor: null })}
                  options={INTERVAL_STEPS}
                />
              </Field>
            ) : null}
            {tab === "daily" && anchor?.kind === "daily" ? (
              <Field orientation="horizontal">
                <FieldLabel>{copy.dailyTime}</FieldLabel>
                <TimeInput
                  value={timeDraft ?? anchor.time}
                  onChange={setTimeDraft}
                  onCommit={commitTime}
                  ariaLabel={copy.dailyTime}
                />
              </Field>
            ) : null}
            {tab === "weekly" && anchor?.kind === "weekly" ? (
              <>
                <Field orientation="horizontal">
                  <FieldLabel>{copy.weeklyDay}</FieldLabel>
                  <Select
                    value={String(anchor.weekday)}
                    onValueChange={(value) =>
                      props.onChange({
                        intervalMin: props.intervalMin,
                        anchor: { kind: "weekly", weekday: Number(value), time: anchor.time },
                      })
                    }
                  >
                    <SelectTrigger className="h-8 w-[104px] rounded-md text-sm" aria-label={copy.weeklyDay}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {weekdays.map(([label, day]) => (
                          <SelectItem key={day} value={String(day)}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field orientation="horizontal">
                  <FieldLabel>{copy.weeklyTime}</FieldLabel>
                  <TimeInput
                    value={timeDraft ?? anchor.time}
                    onChange={setTimeDraft}
                    onCommit={commitTime}
                    ariaLabel={copy.weeklyTime}
                  />
                </Field>
              </>
            ) : null}
          </FieldGroup>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
