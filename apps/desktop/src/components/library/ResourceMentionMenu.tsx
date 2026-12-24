import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FileText, Folder, MessageSquare, Package, Search } from "lucide-react";
import { cn } from "../../lib/utils";
import {
  candidateToGraphRef,
  libraryRowToRefCandidate,
  sessionToGraphRef,
  workspacePathToGraphRef,
} from "../../lib/resourceRefs";
import type { GraphContextRef } from "../../lib/graphContextRefs";
import type { LibraryFileRow } from "./LibraryView";

export type ResourceMentionOption = {
  key: string;
  group: "library" | "session" | "workspace";
  typeLabel: string;
  title: string;
  subtitle?: string;
  toRef: () => GraphContextRef;
};

export type ResourceMentionSessionItem = {
  id: string;
  title: string;
  updatedAt: number;
  repoPath?: string;
};

type ResourceMentionMenuProps = {
  query: string;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onActiveOptionChange?: (option: ResourceMentionOption | null) => void;
  onOptionCountChange?: (count: number) => void;
  onPick: (option: ResourceMentionOption) => void;
  onClose: () => void;
  sessions?: ResourceMentionSessionItem[];
  currentSessionId?: string;
  workspaceRoot?: string;
  workspaceFiles?: string[];
  workspaceDirs?: string[];
};

/** 全局缓存资料索引（打开 @ 时后台静默刷新；索引非真相源，仅服务搜索）。 */
let cachedRows: LibraryFileRow[] = [];
let cachedRoot = "";
let inflight: Promise<void> | null = null;

export function refreshResourceIndex(): Promise<void> {
  if (!inflight) {
    inflight = (async () => {
      try {
        cachedRoot = ((await invoke<string>("library_root")) || "").trim();
        if (cachedRoot) {
          cachedRows = await invoke<LibraryFileRow[]>("library_list", { group: "all", limit: 2000 });
        }
      } catch {
        /* 资料库未初始化时静默 */
      } finally {
        inflight = null;
      }
    })();
  }
  return inflight;
}

const GROUP_LABELS: Record<ResourceMentionOption["group"], string> = {
  library: "资料与产物",
  workspace: "工作区",
  session: "会话",
};

/**
 * 输入框 `@` 全资源引用面板（对齐参考形态：搜索 + 分组列表 + ↑↓/Enter/Esc）。
 * 覆盖：资料文件与产物（giteam://file/）、当前工作区文件与目录（绝对路径）、历史会话。
 */
export function ResourceMentionMenu({
  query,
  activeIndex,
  onActiveIndexChange,
  onActiveOptionChange,
  onOptionCountChange,
  onPick,
  sessions = [],
  currentSessionId = "",
  workspaceRoot = "",
  workspaceFiles = [],
  workspaceDirs = [],
}: ResourceMentionMenuProps) {
  const [rows, setRows] = useState<LibraryFileRow[]>(cachedRows);
  const [root, setRoot] = useState(cachedRoot);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void refreshResourceIndex().then(() => {
      if (cancelled) return;
      setRows(cachedRows);
      setRoot(cachedRoot);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const options = useMemo<ResourceMentionOption[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = (text: string) => !q || text.toLowerCase().includes(q);

    // 1. 资料文件与产物：产物优先（用户 @ 常找交付物），其次按最近修改。
    const rowsMatching = rows
      .filter((row) => !row.deleted)
      .filter((row) => matches(row.name) || matches(row.path))
      .sort((a, b) => Number(b.provenance === "agent") - Number(a.provenance === "agent") || b.mtimeMs - a.mtimeMs)
      .slice(0, 12)
      .map((row) => libraryRowToRefCandidate(row, root))
      .map((candidate) => ({
        key: candidate.key,
        group: "library" as const,
        typeLabel: candidate.typeLabel,
        title: candidate.label,
        subtitle: candidate.row.path,
        toRef: () => candidateToGraphRef(candidate),
      }));

    // 2. 当前工作区文件与目录（复用工作区候选快照）。
    const wsOptions: ResourceMentionOption[] = [];
    if (workspaceRoot) {
      if (q) {
        for (const rel of workspaceDirs) {
          if (wsOptions.length >= 6) break;
          if (matches(rel)) {
            wsOptions.push({
              key: `dir:${rel}`,
              group: "workspace",
              typeLabel: "目录",
              title: rel.split("/").pop() || rel,
              subtitle: rel,
              toRef: () => workspacePathToGraphRef(rel, workspaceRoot, true),
            });
          }
        }
      }
      for (const rel of workspaceFiles) {
        if (wsOptions.length >= 8) break;
        if (matches(rel)) {
          wsOptions.push({
            key: `file:${rel}`,
            group: "workspace",
            typeLabel: "工作区文件",
            title: rel.split("/").pop() || rel,
            subtitle: rel,
            toRef: () => workspacePathToGraphRef(rel, workspaceRoot, false),
          });
        }
      }
    }

    // 3. 历史会话（排除当前会话与系统会话，最近更新优先）。
    const sessionOptions: ResourceMentionOption[] = sessions
      .filter((session) => session.id !== currentSessionId)
      .filter((session) => matches(session.title || "未命名会话"))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 6)
      .map((session) => ({
        key: `session:${session.id}`,
        group: "session" as const,
        typeLabel: "会话",
        title: session.title.trim() || "未命名会话",
        subtitle: session.repoPath,
        toRef: () => sessionToGraphRef(session),
      }));

    return [...rowsMatching, ...wsOptions, ...sessionOptions];
  }, [query, rows, root, sessions, currentSessionId, workspaceRoot, workspaceFiles, workspaceDirs]);

  // 选项数变化时把 activeIndex 夹回有效范围（ComposerPanel 只负责步进）。
  const clampedIndex = options.length ? Math.min(activeIndex, options.length - 1) : 0;
  const activeOption = options[clampedIndex] ?? null;

  useEffect(() => {
    if (activeIndex > clampedIndex) onActiveIndexChange(clampedIndex);
  }, [activeIndex, clampedIndex, onActiveIndexChange]);

  useEffect(() => {
    onActiveOptionChange?.(activeOption);
    return () => onActiveOptionChange?.(null);
  }, [activeOption, onActiveOptionChange]);

  useEffect(() => {
    onOptionCountChange?.(options.length);
  }, [options.length, onOptionCountChange]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-mention-index="${clampedIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [clampedIndex]);

  if (options.length === 0) {
    return (
      <div className="absolute bottom-full left-0 z-50 mb-2 w-[min(560px,90%)] rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] px-3 py-3 text-[12px] text-[var(--text-tertiary)] shadow-xl">
        没有匹配的资料、产物、工作区文件或会话
      </div>
    );
  }

  let lastGroup: ResourceMentionOption["group"] | null = null;

  return (
    <div
      ref={listRef}
      className="absolute bottom-full left-0 z-50 mb-2 w-[min(560px,90%)] overflow-hidden rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] shadow-xl"
      role="listbox"
      aria-label="引用资料、产物、工作区文件或会话"
    >
      <div className="flex items-center gap-1.5 border-b border-[var(--chrome-line)] px-3 py-2 text-[11px] text-[var(--text-tertiary)]">
        <Search className="size-3" aria-hidden />
        <span className="truncate">引用资料 / 产物 / 工作区文件 / 会话{query ? `：“${query}”` : ""}（↑↓ 选择 · Enter 插入 · Esc 关闭）</span>
      </div>
      <div className="max-h-72 overflow-y-auto p-1">
        {options.map((option, index) => {
          const isArtifact = option.typeLabel === "产物";
          const active = index === clampedIndex;
          const showGroup = option.group !== lastGroup;
          lastGroup = option.group;
          return (
            <div key={option.key}>
              {showGroup ? (
                <div className="px-2.5 pb-0.5 pt-1.5 text-[10px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
                  {GROUP_LABELS[option.group]}
                </div>
              ) : null}
              <button
                type="button"
                role="option"
                aria-selected={active}
                data-mention-index={index}
                onMouseEnter={() => onActiveIndexChange(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onPick(option);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left",
                  active ? "bg-[var(--nav-item-hover-bg)]" : "hover:bg-[var(--nav-item-hover-bg)]/60"
                )}
              >
                {option.group === "session" ? (
                  <MessageSquare className="size-3.5 shrink-0 text-[var(--text-tertiary)]" aria-hidden />
                ) : option.typeLabel === "目录" ? (
                  <Folder className="size-3.5 shrink-0 text-[var(--text-tertiary)]" aria-hidden />
                ) : isArtifact ? (
                  <Package className="size-3.5 shrink-0 text-[var(--primary)]" aria-hidden />
                ) : (
                  <FileText className="size-3.5 shrink-0 text-[var(--text-tertiary)]" aria-hidden />
                )}
                <span className="min-w-0 flex-1 truncate text-[12px]">{option.title}</span>
                {option.subtitle && option.subtitle !== option.title ? (
                  <span className="max-w-[40%] shrink-0 truncate text-[10px] text-[var(--text-tertiary)]">{option.subtitle}</span>
                ) : null}
                <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px]", isArtifact ? "bg-[var(--primary)]/10 text-[var(--primary)]" : "text-[var(--text-tertiary)]")}>
                  {option.typeLabel}
                </span>
              </button>
            </div>
          );
        })}
      </div>
      <div className="border-t border-[var(--chrome-line)] px-3 py-1 text-[10px] text-[var(--text-tertiary)]">
        {options.length} 项 · 选中后作为上下文 chip 附在输入框上方，发送时注入定位信息
      </div>
    </div>
  );
}
