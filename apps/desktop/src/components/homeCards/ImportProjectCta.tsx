import { Plus } from "lucide-react";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

/** 无项目时的导入引导（实体层行动入口）。 */
export function ImportProjectCta({ onAddProject }: { onAddProject: () => void }) {
  return (
    <button
      type="button"
      onClick={onAddProject}
      className={cn(
        "group flex w-full flex-col items-center gap-3 rounded-xl border border-dashed border-border/70",
        "px-6 py-10 text-center transition-colors hover:border-foreground/30 hover:bg-muted/30",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground transition-colors group-hover:text-foreground">
        <Plus className="size-5" aria-hidden />
      </span>
      <span>
        <span className="block text-sm font-medium text-foreground">导入第一个工作空间</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          本地文件夹或远程仓库都可以，AI 会帮你接上。
        </span>
      </span>
      <Button variant="outline" size="sm" tabIndex={-1}>
        <Plus className="size-3.5" aria-hidden />
        导入项目
      </Button>
    </button>
  );
}
