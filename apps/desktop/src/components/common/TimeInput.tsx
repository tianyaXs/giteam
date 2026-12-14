// HH:MM 文本输入（受控）：数字过滤 → blur 归一化提交 → Enter 提交。
// 唯一实现，设置（主动检查时间）与自动化（单次任务时刻）共用——
// 交互语义与 automationCalendar 的时间校验一致：非法值归一化为 null，
// 由调用方决定「保留输入态标红」还是「回落到已保存值」。

import { cn } from "../../lib/utils";

/** 完整且合法的 HH:MM（00:00–23:59）→ 归一化两位形式；否则 null。 */
export function normalizeTimeValue(raw: string): string | null {
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** 输入过程格式化：只留数字、最多 4 位、自动补冒号（如 "930" → "9:30"）。 */
export function formatTimeDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

type TimeInputProps = {
  /** 输入中的原始草稿（受控）。 */
  value: string;
  onChange: (value: string) => void;
  /** blur 时回调归一化结果（null = 非法）；调用方据此提交或回落。 */
  onCommit: (normalized: string | null) => void;
  ariaLabel: string;
  placeholder?: string;
  /** 外部判定非法（如必填校验）；未提供则不标红。 */
  invalid?: boolean;
  className?: string;
};

export function TimeInput(props: TimeInputProps) {
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      spellCheck={false}
      aria-label={props.ariaLabel}
      aria-invalid={props.invalid ?? false}
      placeholder={props.placeholder ?? "09:00"}
      value={props.value}
      onChange={(event) => props.onChange(formatTimeDigits(event.target.value))}
      onBlur={() => props.onCommit(normalizeTimeValue(props.value))}
      onKeyDown={(event) => {
        // IME 组合中的回车是选词，不触发失焦提交。
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
      }}
      className={cn(
        "h-8 w-[104px] rounded-md bg-muted/30 px-2 text-right text-sm tabular-nums outline-none",
        "placeholder:text-muted-foreground/50 focus-visible:ring-2 focus-visible:ring-ring",
        props.invalid ? "text-destructive" : "text-foreground",
        props.className,
      )}
    />
  );
}
