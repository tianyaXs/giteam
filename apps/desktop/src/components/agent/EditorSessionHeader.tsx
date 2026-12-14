import { CardHeader, CardTitle } from "../ui/card";
import { clipAgentSessionTitle } from "../../lib/agentSessions";
import { cn } from "../../lib/utils";

type EditorSessionHeaderProps = {
  title: string;
  className?: string;
};

export function EditorSessionHeader({ title, className }: EditorSessionHeaderProps) {
  const displayTitle = clipAgentSessionTitle(title) || title;
  return (
    <CardHeader
      className={cn(
        // min-w-0 + overflow-hidden：flex 子项默认 min-width:auto 会按内容撑开，
        // truncate 失效，长标题会横向溢出整个客户端窗口。
        "h-10 min-w-0 shrink-0 flex-row items-center gap-0 overflow-hidden border-b border-border/60 bg-background p-0 px-6",
        className
      )}
      data-tauri-drag-region
    >
      <CardTitle
        className="min-w-0 flex-1 truncate font-medium leading-5 text-foreground"
        title={title}
      >
        {displayTitle}
      </CardTitle>
    </CardHeader>
  );
}
