import { useCallback, useMemo, useState } from "react";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import type { QuestionAnswer, QuestionInfo, QuestionRequest } from "../lib/types";
import { Button } from "./ui/button";
import { Collapsible, CollapsibleContent } from "./ui/collapsible";
import { Input } from "./ui/input";
import { cn } from "../lib/utils";

/** 多选答案的硬上限，与后端 question 工具 options≤4 校验对齐。 */
const MAX_MULTI_SELECT = 4;

interface QuestionDockProps {
  request: QuestionRequest;
  onReply: (requestId: string, answers: QuestionAnswer[]) => void;
  onDismiss?: (requestId: string) => void;
  disabledReason?: string;
}

export function QuestionDock({ request, onReply, onDismiss, disabledReason }: QuestionDockProps) {
  const [currentTab, setCurrentTab] = useState(0);
  const [answers, setAnswers] = useState<QuestionAnswer[]>([]);
  const [customInputs, setCustomInputs] = useState<string[]>([]);
  const [selectedOption, setSelectedOption] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [collapsed, setCollapsed] = useState(!!disabledReason);

  const questions = useMemo(() => request.questions || [], [request.questions]);
  const singleQuestion = questions.length === 1;
  const isConfirmTab = !singleQuestion && currentTab === questions.length;
  const currentQuestion: QuestionInfo | undefined = questions[currentTab];
  const options = useMemo(() => currentQuestion?.options || [], [currentQuestion]);
  const isMultiSelect = currentQuestion?.multiple === true;
  const allowCustom = currentQuestion?.custom !== false;
  const isOtherOption = allowCustom && selectedOption === options.length;
  const currentAnswers = answers[currentTab] || [];
  const currentCustomInput = customInputs[currentTab] || "";
  const currentCustomValue = currentCustomInput.trim();
  const isCustomPicked = !!currentCustomValue && currentAnswers.includes(currentCustomValue);

  const updateAnswersForCurrent = useCallback((next: string[]) => {
    setAnswers((previous) => {
      const updated = [...previous];
      updated[currentTab] = next;
      return updated;
    });
  }, [currentTab]);

  const updateCustomInputForCurrent = useCallback((next: string) => {
    setCustomInputs((previous) => {
      const updated = [...previous];
      updated[currentTab] = next;
      return updated;
    });
  }, [currentTab]);

  const handlePick = useCallback((answer: string, isCustom = false) => {
    if (disabledReason) return;

    setAnswers((previous) => {
      const updated = [...previous];
      updated[currentTab] = [answer];
      return updated;
    });

    if (isCustom) {
      updateCustomInputForCurrent(answer);
    }

    if (singleQuestion) {
      onReply(request.id, [[answer]]);
      return;
    }

    setCurrentTab(currentTab + 1);
    setSelectedOption(0);
  }, [currentTab, disabledReason, onReply, request.id, singleQuestion, updateCustomInputForCurrent]);

  // 逐选项切换,语义同 ai-elements QuestionOption(multiple 模式)。
  const handleMultiToggle = useCallback((label: string) => {
    if (disabledReason) return;
    const optionLabels = new Set(options.map((option) => option.label));
    let next = currentAnswers.filter((value) => optionLabels.has(value));
    if (next.includes(label)) {
      next = next.filter((value) => value !== label);
    } else {
      next = [...next, label];
    }
    if (currentCustomValue && currentAnswers.includes(currentCustomValue)) {
      next.push(currentCustomValue);
    }
    if (next.length > MAX_MULTI_SELECT) {
      return;
    }
    updateAnswersForCurrent(next);
  }, [currentAnswers, currentCustomValue, disabledReason, options, updateAnswersForCurrent]);

  const handleCustomSubmit = useCallback(() => {
    const text = currentCustomValue;
    const previousCustom = customInputs[currentTab];

    if (!text) {
      if (previousCustom) {
        updateCustomInputForCurrent("");
        updateAnswersForCurrent(currentAnswers.filter((answer) => answer !== previousCustom));
      }
      setIsEditing(false);
      return;
    }

    if (isMultiSelect) {
      const withoutPrevious = previousCustom
        ? currentAnswers.filter((answer) => answer !== previousCustom)
        : currentAnswers;
      updateCustomInputForCurrent(text);
      updateAnswersForCurrent(withoutPrevious.includes(text) ? withoutPrevious : [...withoutPrevious, text]);
      setIsEditing(false);
      return;
    }

    handlePick(text, true);
    setIsEditing(false);
  }, [
    currentAnswers,
    currentCustomValue,
    currentTab,
    customInputs,
    handlePick,
    isMultiSelect,
    updateAnswersForCurrent,
    updateCustomInputForCurrent,
  ]);

  const handleSubmitAll = useCallback(() => {
    if (disabledReason) return;
    onReply(request.id, questions.map((_, index) => answers[index] || []));
  }, [answers, disabledReason, onReply, questions, request.id]);

  const handleDismiss = useCallback(() => {
    onDismiss?.(request.id);
  }, [onDismiss, request.id]);

  const goToQuestion = useCallback((index: number) => {
    setCurrentTab(index);
    setSelectedOption(0);
    setIsEditing(false);
  }, []);

  if (questions.length === 0) return null;

  const renderOptionContent = (option: { label: string; description?: string }, picked: boolean) => (
    <span className="flex min-w-0 flex-1 items-start justify-between gap-3 text-left">
      <span className="min-w-0">
        <span className={cn("block truncate text-sm", picked ? "font-medium" : "font-normal")}>
          {option.label}
        </span>
        {option.description ? (
          <span className="mt-1 block text-xs leading-5 text-muted-foreground">{option.description}</span>
        ) : null}
      </span>
      {picked ? <CheckIcon className="mt-0.5 size-4 shrink-0" /> : null}
    </span>
  );

  const customDescription = currentCustomValue || "输入你的答案...";
  const canSubmitCurrent = currentAnswers.length > 0;

  // 行式轻量卡：单层容器（细边框、无阴影、无分隔线），内部全部行式排版，
  // 分隔靠留白；唯一色锚是右下的主动作按钮（视觉语言对齐首页行式收件箱）。
  return (
    <div className="mx-3 mb-3 overflow-hidden rounded-xl border border-border/70 bg-background">
      <Collapsible open={!collapsed} onOpenChange={(open) => setCollapsed(!open)}>
        {/* 头行：纯文本态 + 裸圆点进度，不再用实心 Badge / outline 圆点按钮 */}
        <div className="flex items-center justify-between gap-3 py-2.5 pl-3 pr-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="text-[13px] font-medium text-foreground">
              {disabledReason ? "等待处理" : "需要确认"}
            </span>
            {!singleQuestion ? (
              <>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {Math.min(currentTab + 1, questions.length)}/{questions.length}
                </span>
                <div className="flex items-center gap-1.5">
                  {questions.map((_, index) => (
                    <button
                      key={index}
                      type="button"
                      aria-label={`第 ${index + 1} 个问题`}
                      onClick={() => goToQuestion(index)}
                      className={cn(
                        "size-2 rounded-full transition-colors",
                        index === currentTab
                          ? "bg-primary"
                          : answers[index]?.length
                            ? "bg-muted-foreground/50"
                            : "bg-muted-foreground/20 hover:bg-muted-foreground/35",
                      )}
                    />
                  ))}
                </div>
              </>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground hover:text-foreground"
            aria-label={collapsed ? "展开问题" : "收起问题"}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? <ChevronUpIcon className="size-4" /> : <ChevronDownIcon className="size-4" />}
          </Button>
        </div>

        <CollapsibleContent>
          <div className="flex flex-col gap-3 px-3 pb-2.5">
            {isConfirmTab ? (
              <div className="flex flex-col gap-1">
                <p className="text-[13px] font-medium text-foreground">确认您的选择</p>
                <p className="text-xs leading-5 text-muted-foreground">提交前快速检查每个问题的答案。</p>
                <div className="mt-1 flex flex-col">
                  {questions.map((question, index) => (
                    <button
                      key={index}
                      type="button"
                      onClick={() => goToQuestion(index)}
                      className="rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <p className="text-xs leading-5 text-muted-foreground">{question.question}</p>
                      <p className="mt-0.5 text-[13px] text-foreground">
                        {(answers[index] || []).length > 0 ? answers[index].join(", ") : "未选择"}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-1">
                  {currentQuestion?.header ? (
                    <p className="text-xs leading-5 text-muted-foreground">{currentQuestion.header}</p>
                  ) : null}
                  <p className="text-sm leading-6 text-foreground">{currentQuestion?.question}</p>
                  <p className="text-xs leading-5 text-muted-foreground/80">
                    {isMultiSelect ? `选择多个答案（最多 ${MAX_MULTI_SELECT} 项）` : "选择一个答案"}
                  </p>
                </div>

                {/* 行式选项：无外框，hover 淡底；选中 = muted 淡底 + 加重 + 勾。
                    交互契约不变（aria-checked、单选点选即自动前进）。 */}
                <div
                  className="flex flex-col items-stretch gap-0.5"
                  role={isMultiSelect ? "group" : "radiogroup"}
                >
                  {options.map((option, index) => {
                    const picked = currentAnswers.includes(option.label);
                    return (
                      <button
                        key={option.label}
                        type="button"
                        role={isMultiSelect ? "checkbox" : "radio"}
                        aria-checked={picked}
                        disabled={!!disabledReason}
                        className={cn(
                          "flex w-full items-start rounded-lg px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55",
                          picked
                            ? "bg-muted/60 text-foreground"
                            : "text-foreground/85 hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        )}
                        onClick={() => {
                          setSelectedOption(index);
                          if (isMultiSelect) {
                            handleMultiToggle(option.label);
                          } else {
                            handlePick(option.label);
                          }
                        }}
                      >
                        {renderOptionContent(option, picked)}
                      </button>
                    );
                  })}

                  {allowCustom && !isEditing ? (
                    <button
                      type="button"
                      role={isMultiSelect ? "checkbox" : "radio"}
                      aria-checked={isCustomPicked}
                      disabled={!!disabledReason}
                      className={cn(
                        "flex w-full items-start rounded-lg px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55",
                        isCustomPicked || isOtherOption
                          ? "bg-muted/60 text-foreground"
                          : "text-foreground/85 hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      )}
                      onClick={() => {
                        setSelectedOption(options.length);
                        if (isMultiSelect && currentCustomValue) {
                          updateAnswersForCurrent(
                            isCustomPicked
                              ? currentAnswers.filter((answer) => answer !== currentCustomValue)
                              : [...currentAnswers, currentCustomValue]
                          );
                          return;
                        }
                        setIsEditing(true);
                      }}
                    >
                      <span className="flex min-w-0 flex-1 items-start justify-between gap-3 text-left">
                        <span className="min-w-0">
                          <span className={cn("block truncate text-sm", isCustomPicked ? "font-medium" : "font-normal")}>
                            输入自己的答案
                          </span>
                          <span className="mt-1 block truncate text-xs leading-5 text-muted-foreground">
                            {customDescription}
                          </span>
                        </span>
                        {isCustomPicked ? <CheckIcon className="mt-0.5 size-4 shrink-0" /> : null}
                      </span>
                    </button>
                  ) : null}
                  {allowCustom && isEditing ? (
                    <Input
                      type="text"
                      value={currentCustomInput}
                      onChange={(event) => updateCustomInputForCurrent(event.target.value)}
                      onKeyDown={(event) => {
                        // IME 组合中的回车是选词，不是提交。
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleCustomSubmit();
                        } else if (event.key === "Escape") {
                          setIsEditing(false);
                        }
                      }}
                      onBlur={handleCustomSubmit}
                      autoFocus
                      placeholder="输入你的答案..."
                    />
                  ) : null}
                </div>
              </div>
            )}
          </div>

          {/* 底行：无边框分隔；「忽略」幽灵文本，主动作是全卡唯一实心色锚 */}
          <div className="flex items-center justify-between gap-3 px-3 pb-2.5">
            <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground" onClick={handleDismiss}>
              忽略
            </Button>
            {disabledReason ? (
              <span className="max-w-[60%] truncate text-xs text-right text-muted-foreground">{disabledReason}</span>
            ) : isConfirmTab ? (
              <Button size="sm" onClick={handleSubmitAll}>
                提交
              </Button>
            ) : singleQuestion ? (
              <Button size="sm" onClick={handleSubmitAll} disabled={!canSubmitCurrent}>
                提交
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => {
                  setCurrentTab(currentTab + 1);
                  setSelectedOption(0);
                  setIsEditing(false);
                }}
                disabled={currentTab >= questions.length - 1 && !canSubmitCurrent}
              >
                下一步
              </Button>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

export default QuestionDock;
