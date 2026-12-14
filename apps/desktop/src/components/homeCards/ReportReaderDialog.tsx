// 报告阅读面板：策展 / 系统报告类消息（body 为 markdown）的文档式阅读入口。
// 正文复用消息流同款 MarkdownLite 渲染链；文内 giteam://<kind>/<id> 链接是
// 引用（会话 / 历史报告等），由宿主路由跳转。标题是生产 agent 的留白：
// message.title 优先，缺省取 body 首个 `# ` 行（并从正文去掉防重复）。
import { MarkdownLite } from "../common/MarkdownLite";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import type { HomeMessage } from "../../lib/homeMessages";

type ReportReaderDialogProps = {
  message: HomeMessage | null;
  onClose: () => void;
  /** 文内引用点击（giteam://session/<id> / giteam://message/<id> / task）。 */
  onOpenRefLink: (href: string) => void;
};

/** 时间戳 → 「12月10日 14:30」。 */
function formatReportTime(createdAtMs: number): string {
  return new Date(createdAtMs).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** body 首行 `# 标题`：作为面板标题，并从渲染正文里去掉（防重复）。 */
function splitBodyTitle(body: string): { title: string | null; rest: string } {
  const match = body.match(/^#\s+(.+?)\s*(?:\n|$)/);
  if (!match) return { title: null, rest: body };
  return { title: match[1].trim(), rest: body.slice(match[0].length).trimStart() };
}

export function ReportReaderDialog({ message, onClose, onOpenRefLink }: ReportReaderDialogProps) {
  const rawBody = message?.body?.trim() || "";
  const { title: bodyTitle, rest } = rawBody ? splitBodyTitle(rawBody) : { title: null, rest: "" };
  const heading = message?.title?.trim() || bodyTitle || "报告";
  return (
    <Dialog open={Boolean(message) && rest.length > 0} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[85vh] w-[min(92vw,680px)] flex-col gap-0 overflow-hidden p-0"
        aria-label={heading}
      >
        {message ? (
          <DialogHeader className="shrink-0 border-b border-border px-6 pb-4 pt-5">
            <DialogTitle className="text-[15px]">{heading}</DialogTitle>
            <DialogDescription className="text-xs">
              {message.source} · {formatReportTime(message.createdAtMs)}
            </DialogDescription>
          </DialogHeader>
        ) : null}
        {/* 正文滚动区：阅读排版——放宽行距，块级间距交给 MarkdownLite 既有样式 */}
        {rest ? (
          <div className="gt-hidden-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <div className="max-w-[600px] text-[13.5px] leading-relaxed text-foreground/90">
              <MarkdownLite source={rest} onOpenRefLink={onOpenRefLink} />
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
