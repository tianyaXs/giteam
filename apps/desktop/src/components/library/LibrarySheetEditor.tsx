import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { createUniver, LocaleType, mergeLocales, CommandType, type FUniver } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import { defaultTheme, darkBlueTheme } from "@univerjs/presets";
import UniverPresetSheetsCoreZhCN from "@univerjs/preset-sheets-core/locales/zh-CN";
import "@univerjs/preset-sheets-core/lib/index.css";
import * as XLSX from "xlsx";
import { Eye, Loader2, Maximize2, Minimize2, Pencil, Save, Star, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { useInlineTitle } from "./useInlineTitle";

type LibrarySheetEditorProps = {
  path: string;
  /** 磁盘上的文件字节（base64；xlsx/csv）。 */
  base64: string;
  ext: string;
  /** true 时为只读预览模式：同一 Univer 网格渲染，setEditable(false)，隐藏保存动作。 */
  readOnly?: boolean;
  onEditRequest?: () => void;
  pinned?: boolean;
  onTogglePin?: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onSaved: () => void;
  onClose: () => void;
};

/** html.dark（useDesktopTheme 挂载点）→ Univer 主题令牌。 */
function useDomDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setDark(document.documentElement.classList.contains("dark"));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** 一行单元格值；aoa = 二维行数组。 */
type SheetRow = (string | number | boolean | null)[];
type SheetAoa = SheetRow[];

function workbookToAoas(base64: string): Array<{ name: string; rows: SheetAoa }> {
  const workbook = XLSX.read(base64ToUint8Array(base64), { type: "array" });
  return workbook.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "" }) as SheetAoa,
  }));
}

/** aoa → Univer cellData（首版只值往返：样式/图表/公式在保存时会丢失，§选型文档）。 */
function aoaToCellData(rows: SheetAoa): Record<number, Record<number, { v: string | number | boolean | null }>> {
  const cellData: Record<number, Record<number, { v: string | number | boolean | null }>> = {};
  rows.forEach((row, rowIndex) => {
    const cells: Record<number, { v: string | number | boolean | null }> = {};
    row.forEach((value, colIndex) => {
      if (value === "" || value === null || value === undefined) return;
      cells[colIndex] = { v: value };
    });
    if (Object.keys(cells).length) cellData[rowIndex] = cells;
  });
  return cellData;
}

/**
 * 资料库表格查看/编辑器（Univer preset，预览与编辑同一渲染体系）。
 * 数据流：xlsx/csv → SheetJS 解析 → Univer 渲染（编辑态 live）→ CommandExecuted 防抖自动保存 → SheetJS 写回。
 * 暗色主题对齐 html.dark；卸载时 dispose 释放 Univer 实例。
 */
export function LibrarySheetEditor({
  path,
  base64,
  ext,
  readOnly = false,
  onEditRequest,
  pinned = false,
  onTogglePin,
  expanded = false,
  onToggleExpand,
  onSaved,
  onClose,
}: LibrarySheetEditorProps) {
  const dark = useDomDark();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const univerApiRef = useRef<FUniver | null>(null);
  const workbookApiRef = useRef<{
    save: () => unknown;
    setEditable: (value: boolean) => void;
    onCommandExecuted?: (callback: (command: { id?: string; type?: number | string }) => void) => { dispose: () => void };
    dispose?: () => void;
  } | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [activePath, setActivePath] = useState(path);
  const fileName = activePath.split("/").pop() || activePath;
  const baseName = fileName.replace(/\.[^.]+$/, "");
  const title = useInlineTitle(activePath, fileName, (newRel) => {
    setActivePath(newRel);
    setError("");
  });
  const isCsv = ext === "csv";

  // 初始快照只算一次（挂载时导入；重编辑由父组件重挂载）。
  const initialSheets = useMemo(() => {
    try {
      return workbookToAoas(base64);
    } catch {
      return [{ name: "Sheet1", rows: [[""]] as SheetAoa }];
    }
  }, [base64]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    let disposed = false;
    try {
      const { univerAPI } = createUniver({
        locale: LocaleType.ZH_CN,
        locales: { [LocaleType.ZH_CN]: mergeLocales(UniverPresetSheetsCoreZhCN) },
        theme: dark ? darkBlueTheme : defaultTheme,
        presets: [UniverSheetsCorePreset({ container, header: !readOnly, toolbar: !readOnly, footer: readOnly ? false : {} })],
      });
      if (disposed) {
        univerAPI.dispose();
        return undefined;
      }
      univerApiRef.current = univerAPI;
      // csv 单表语义：只导入首表。
      const sheets = isCsv ? initialSheets.slice(0, 1) : initialSheets;
      const snapshot = {
        id: "library-sheet",
        sheetOrder: sheets.map((sheet, index) => `sheet-${index}`),
        sheets: Object.fromEntries(
          sheets.map((sheet, index) => [
            `sheet-${index}`,
            {
              id: `sheet-${index}`,
              name: sheet.name || `Sheet${index + 1}`,
              rowCount: Math.max(sheet.rows.length + 20, 100),
              columnCount: 40,
              cellData: aoaToCellData(sheet.rows),
            },
          ])
        ),
      };
      const workbook = univerAPI.createWorkbook(snapshot);
      workbook.setEditable(!readOnly);
      workbookApiRef.current = workbook as unknown as {
        save: () => unknown;
        setEditable: (value: boolean) => void;
        onCommandExecuted?: (callback: (command: { id?: string; type?: number | string }) => void) => { dispose: () => void };
      };
      setReady(true);
      setDirty(false);
      setSaveState("idle");
      return () => {
        disposed = true;
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        univerAPI.dispose();
        univerApiRef.current = null;
        workbookApiRef.current = null;
      };
    } catch (e) {
      setError(String(e));
      setReady(true);
      return undefined;
    }
    // dark 切换会重建 Univer（编辑内容会丢）——避免：dark 只在挂载时取值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSheets, isCsv, readOnly]);

  const save = useCallback(async () => {
    const workbook = workbookApiRef.current;
    if (!workbook) return;
    setSaving(true);
    setSaveState("saving");
    setError("");
    try {
      const snapshot = workbook.save() as {
        sheets: Record<string, { name?: string; cellData?: Record<string, Record<string, { v?: unknown }>> }>;
      };
      const sheetIds = Object.keys(snapshot.sheets);
      const newWorkbook = XLSX.utils.book_new();
      for (const sheetId of sheetIds) {
        const sheet = snapshot.sheets[sheetId];
        const rowCount = Object.keys(sheet.cellData || {}).length;
        const rows: SheetAoa = [];
        for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
          const cells = sheet.cellData?.[String(rowIndex)] || {};
          const colCount = Object.keys(cells).length;
          const row: SheetRow = [];
          for (let colIndex = 0; colIndex < Math.max(colCount, 1); colIndex += 1) {
            const value = cells[String(colIndex)]?.v;
            row.push(value === null || value === undefined ? "" : (value as string | number | boolean));
          }
          rows.push(row);
        }
        // 全空表给一格空值，避免 aoa_to_sheet 抛错。
        const sheetRows: SheetAoa = rows.length ? rows : [[""]];
        XLSX.utils.book_append_sheet(newWorkbook, XLSX.utils.aoa_to_sheet(sheetRows), sheet.name || sheetId);
      }
      const outBytes = XLSX.write(newWorkbook, {
        bookType: isCsv ? "csv" : "xlsx",
        type: "array",
      }) as ArrayBuffer;
      await invoke("library_write_binary", {
        path: activePath,
        base64Data: uint8ArrayToBase64(new Uint8Array(outBytes)),
      });
      setDirty(false);
      setSaveState("saved");
      onSaved();
    } catch (e) {
      setSaveState("error");
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }, [isCsv, onSaved, activePath]);

  const scheduleAutosave = useCallback(() => {
    if (readOnly) return;
    setDirty(true);
    setSaveState("saving");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void save();
    }, 900);
  }, [readOnly, save]);

  // Univer 官方：workbook.onCommandExecuted 监听变更 → 防抖自动保存（编辑态本身已 live）。
  useEffect(() => {
    if (readOnly || !ready) return undefined;
    const workbook = workbookApiRef.current;
    if (!workbook?.onCommandExecuted) return undefined;
    const disposable = workbook.onCommandExecuted((command) => {
      // 官方姿势：只认 MUTATION（数据变更），UI 操作（选区/滚动/焦点）天然不是 MUTATION。
      if (command?.type !== CommandType.MUTATION) return;
      scheduleAutosave();
    });
    return () => disposable.dispose();
  }, [readOnly, ready, scheduleAutosave]);

  useEffect(() => {
    if (readOnly) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readOnly, save]);

  // 卸载时立刻落盘未保存修改。
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, []);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2.5 border-b border-[var(--chrome-line)] px-3 py-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/15">
          <Eye className="size-3.5 text-sky-500" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate px-0.5 text-[12px] font-medium" title={activePath}>
            {baseName}
          </div>
          <div className="truncate px-0.5 text-[10px] text-[var(--text-tertiary)]">
            {isCsv ? "CSV 表格" : "Excel 表格"} ·{" "}
            {readOnly
              ? "只读预览 · 与编辑同一引擎"
              : saving || saveState === "saving"
                ? "自动保存中…"
                : saveState === "saved"
                  ? "已保存"
                  : saveState === "error"
                    ? "保存失败"
                    : dirty
                      ? "有未保存更改"
                      : "编辑即自动保存 · ⌘S"}
          </div>
        </div>
        {title.error ? <span className="truncate text-[11px] text-red-400">{title.error}</span> : null}
        {error ? <span className="truncate text-[11px] text-red-400">{error}</span> : null}
        {readOnly ? (
          <button
            type="button"
            onClick={onEditRequest}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
          >
            <Pencil className="size-3" aria-hidden />
            编辑
          </button>
        ) : (
          <button
            type="button"
            disabled={!ready || saving || Boolean(error)}
            onClick={() => void save()}
            className={cn(
              "flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)]",
              "hover:bg-[var(--nav-item-hover-bg)] disabled:opacity-50"
            )}
          >
            {saving ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
            保存
          </button>
        )}
        {onTogglePin ? (
          <button
            type="button"
            onClick={onTogglePin}
            aria-label={pinned ? "取消收藏" : "收藏"}
            title={pinned ? "取消收藏" : "收藏"}
            className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
          >
            <Star className={cn("size-3.5", pinned && "fill-[var(--warning)] text-[var(--warning)]")} aria-hidden />
          </button>
        ) : null}
        {onToggleExpand ? (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={expanded ? "还原预览宽度" : "展开全宽预览"}
            title={expanded ? "还原预览宽度" : "展开全宽预览"}
            className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
          >
            {expanded ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            if (!readOnly && dirty) void save().finally(() => onClose());
            else onClose();
          }}
          aria-label={readOnly ? "关闭预览" : "关闭编辑"}
          className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="px-4 pb-1 pt-3">
        {title.editingTitle ? (
          <input
            autoFocus
            value={title.title}
            onChange={(e) => title.changeTitle(e.target.value)}
            onBlur={() => void title.commit()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void title.commit();
              if (e.key === "Escape") title.stopEdit();
            }}
            aria-label="表格大标题"
            className="w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[18px] font-semibold tracking-tight outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={title.startEdit}
            title="点击修改标题"
            // 幽灵边框占位：与编辑态 input 同几何（border+px+py），进编辑只有边框透明→可见，零位移。
            className="block max-w-full truncate rounded-md border border-transparent px-1 py-0.5 text-left text-[18px] font-semibold tracking-tight hover:bg-[var(--nav-item-hover-bg)]"
          >
            {baseName}
          </button>
        )}
      </div>
      <div ref={containerRef} className="relative min-h-0 flex-1" />
      {!ready ? (
        <div className="absolute inset-0 top-24 flex items-center justify-center bg-[var(--bg)]/60 text-[var(--text-tertiary)]">
          <Loader2 className="size-4 animate-spin" />
        </div>
      ) : null}
    </div>
  );
}
