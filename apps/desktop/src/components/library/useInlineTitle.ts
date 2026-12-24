import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

/** 文件名 → 展示标题：剥掉最后一个扩展名（「AutoFill.md」→「AutoFill」；无后缀原样）。 */
function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

/**
 * 编辑器顶栏就地标题（免命名新建后的改名闭环）。
 * 编辑态只露不含扩展名的展示标题（用户裁决：列表/标题不露后缀）；
 * 提交非空新标题 → 自动补回原扩展名 → `library_rename` 落盘，成功后 `onRenamed(newRel)` 更新编辑器内路径。
 */
export function useInlineTitle(
  path: string,
  /** 完整文件名（可带扩展名）；内部剥后缀作为编辑初值。 */
  fallback: string,
  onRenamed: (newRel: string) => void
): {
  editingTitle: boolean;
  title: string;
  error: string;
  startEdit: () => void;
  stopEdit: () => void;
  changeTitle: (value: string) => void;
  commit: () => Promise<void>;
} {
  const [editingTitle, setEditingTitle] = useState(false);
  const [title, setTitle] = useState(() => stripExt(fallback));
  const [error, setError] = useState("");

  useEffect(() => {
    if (!editingTitle) setTitle(stripExt(fallback));
  }, [fallback, editingTitle]);

  const startEdit = useCallback(() => setEditingTitle(true), []);
  const stopEdit = useCallback(() => setEditingTitle(false), []);
  const changeTitle = useCallback((value: string) => setTitle(value), []);

  const commit = useCallback(async () => {
    const trimmed = title.trim();
    if (!trimmed || trimmed === stripExt(fallback)) {
      setTitle(stripExt(fallback));
      setEditingTitle(false);
      return;
    }
    try {
      // 编辑的是不含扩展名的展示标题：自动补回原扩展名，避免改完丢类型。
      const ext = fallback.match(/\.[^.]+$/)?.[0] || "";
      const newName = trimmed.endsWith(ext) ? trimmed : `${trimmed}${ext}`;
      const newRel = await invoke<string>("library_rename", { path, newName });
      setError("");
      setEditingTitle(false);
      onRenamed(newRel);
    } catch (e) {
      setError(String(e));
    }
  }, [fallback, onRenamed, path, title]);

  return { editingTitle, title, error, startEdit, stopEdit, changeTitle, commit };
}
