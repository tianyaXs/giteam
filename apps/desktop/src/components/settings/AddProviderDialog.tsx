import { X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { OnboardingModelSetup, type OnboardingModelSetupProps } from "../onboarding/OnboardingModelSetup";

type AddProviderDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
} & Omit<OnboardingModelSetupProps, "mode" | "onSelectModel"> & {
    /** 弹窗场景：选定默认模型后由外层关闭弹窗。 */
    onSelectModel: (modelRef: string) => void;
  };

/**
 * 设置页「新增供应商」弹窗：内嵌认识阶段前的模型配置流程
 * （选服务商 → 凭据卡 → 模型列表），供应商 logo 复用 ProviderMark。
 */
export function AddProviderDialog({ open, onOpenChange, onSelectModel, ...setupProps }: AddProviderDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/*
        无遮罩浮窗：应用画面完全可见不变暗，浮层分离全靠描边+大投影，
        且 z 必须整体高于设置弹窗（overlay z-2400 / content z-2401）。
        overlay 用 hidden 隐藏视觉层；radix modal 交互行为保留
        （弹窗外点击已被 onInteractOutside 拦下，Esc/关闭键显式关闭）。
      */}
      <DialogContent
        overlayClassName="hidden"
        className="z-[2501] h-[min(780px,92svh)] w-[min(1000px,94vw)] max-w-none overflow-hidden p-0 ring-1 ring-black/10 shadow-[0_24px_64px_rgba(15,18,28,0.30)] dark:ring-white/10 dark:shadow-[0_24px_80px_rgba(0,0,0,0.60)]"
        onInteractOutside={(event) => event.preventDefault()}
      >
        {/* 遮罩点击不关闭：凭据输入到一半误触丢失成本高，走关闭键/Esc 显式关闭。 */}
        <DialogTitle className="sr-only">新增供应商</DialogTitle>
        <DialogDescription className="sr-only">
          选择模型服务商，填写参数并连接，然后选择默认模型。
        </DialogDescription>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label="关闭"
          className="absolute right-4 top-4 z-[2] flex size-8 items-center justify-center rounded-full border border-border/60 bg-card/80 text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="size-4" />
        </button>
        <OnboardingModelSetup
          {...setupProps}
          mode="settings"
          onSelectModel={(ref) => {
            onSelectModel(ref);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
