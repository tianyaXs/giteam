import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LibraryBitableAgGrid, type BitableRowMenuAction } from "./LibraryBitableAgGrid";
import {
  ArrowDownWideNarrow,
  Calendar,
  CheckSquare,
  Columns3,
  Eye,
  Filter,
  Hash,
  ListFilter,
  Maximize2,
  Minimize2,
  Plus,
  Rows3,
  Star,
  Table2,
  Trash2,
  Type,
  X,
} from "lucide-react";

import { cn } from "../../lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import {
  applyBitableView,
  formatBitableCell,
  groupBitableRows,
  parseBitableDoc,
  summarizeBitableColumn,
  visibleBitableColumns,
  type BitableColumn,
  type BitableDoc,
  type BitableFilter,
  type BitableRow,
  type BitableViewState,
} from "../../lib/bitableModel";
import { useInlineTitle } from "./useInlineTitle";

const OPTION_COLORS: Array<{ key: string; bg: string; text: string }> = [
  { key: "gray", bg: "var(--nav-item-hover-bg)", text: "var(--text-secondary)" },
  { key: "blue", bg: "rgba(59,130,246,0.16)", text: "#60a5fa" },
  { key: "green", bg: "rgba(34,197,94,0.16)", text: "#4ade80" },
  { key: "yellow", bg: "rgba(251,191,36,0.18)", text: "#fbbf24" },
  { key: "red", bg: "rgba(239,68,68,0.16)", text: "#f87171" },
  { key: "purple", bg: "rgba(168,85,247,0.16)", text: "#c084fc" },
  { key: "cyan", bg: "rgba(6,182,212,0.16)", text: "#22d3ee" },
  { key: "pink", bg: "rgba(236,72,153,0.16)", text: "#f472b6" },
];

function colorStyle(color: string): { bg: string; fg: string } {
  const hit = OPTION_COLORS.find((entry) => entry.key === color) || OPTION_COLORS[0];
  return { bg: hit.bg, fg: hit.text };
}

function genId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function useDomDark(): boolean {
  const [dark, setDark] = useState(
    () =>
      document.documentElement.classList.contains("dark") ||
      document.documentElement.getAttribute("data-theme") === "dark"
  );
  useEffect(() => {
    const read = () =>
      document.documentElement.classList.contains("dark") ||
      document.documentElement.getAttribute("data-theme") === "dark";
    const observer = new MutationObserver(() => setDark(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

const TYPE_ICONS: Record<BitableColumn["type"], typeof Type> = {
  text: Type,
  number: Hash,
  select: ListFilter,
  date: Calendar,
  checkbox: CheckSquare,
};

const TYPE_LABELS: Record<BitableColumn["type"], string> = {
  text: "文本",
  number: "数字",
  select: "单选",
  date: "日期",
  checkbox: "勾选",
};

const FILTER_OPS: Array<{ id: BitableFilter["op"]; label: string }> = [
  { id: "contains", label: "包含" },
  { id: "equals", label: "等于" },
  { id: "notEmpty", label: "非空" },
  { id: "empty", label: "为空" },
];

type OpenPanel = "filter" | "sort" | "group" | "columns" | null;

type LibraryBitableEditorProps = {
  path: string;
  /** 磁盘上的 JSON 原文。 */
  content: string;
  pinned?: boolean;
  onTogglePin?: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onSaved?: () => void;
  onClose: () => void;
};

/**
 * 多维表格（.gtable）：预览即编辑（自动保存写回 JSON 磁盘真相）。
 * 工具栏：筛选 / 排序 / 分组 / 显示的列；视图 = 表格（AG Grid 数据层组头行）/ 看板。
 * 看板卡片移动用「移动到」菜单（Tauri macOS 吞 HTML5 DnD，Pointer 拖拽为 P2）。
 */
export function LibraryBitableEditor({
  path,
  content,
  pinned = false,
  onTogglePin,
  expanded = false,
  onToggleExpand,
  onSaved,
  onClose,
}: LibraryBitableEditorProps) {
  const dark = useDomDark();
  const [doc, setDoc] = useState<BitableDoc>(() => parseBitableDoc(content));
  const docRef = useRef(doc);
  docRef.current = doc;
  const [activePath, setActivePath] = useState(path);
  const [error, setError] = useState("");
  const [columnMenu, setColumnMenu] = useState<{ columnId: string; x: number; y: number } | null>(null);
  const [columnRename, setColumnRename] = useState("");
  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<Set<string>>(() => new Set());
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ path: string; content: string } | null>(null);
  const fileName = activePath.split("/").pop() || activePath;
  const title = useInlineTitle(activePath, fileName, (newRel) => {
    setActivePath(newRel);
    const next = {
      ...docRef.current,
      name: newRel.split("/").pop()?.replace(/\.gtable$/, "") || docRef.current.name,
    };
    docRef.current = next;
    setDoc(next);
    setError("");
  });

  const flushSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (!pending) return;
    void invoke("library_write_text", { path: pending.path, content: pending.content })
      .then(() => onSaved?.())
      .catch((e) => setError(String(e)));
  }, [onSaved]);

  /** 同步写 docRef + setState，再防抖落盘（AG Grid 编辑回调内数据须立刻可读）。 */
  const commitDoc = useCallback(
    (recipe: (current: BitableDoc) => BitableDoc) => {
      const next = recipe(docRef.current);
      docRef.current = next;
      setDoc(next);
      pendingSaveRef.current = { path: activePath, content: JSON.stringify(next, null, 2) };
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const pending = pendingSaveRef.current;
        pendingSaveRef.current = null;
        if (!pending) return;
        void invoke("library_write_text", { path: pending.path, content: pending.content })
          .then(() => {
            onSaved?.();
          })
          .catch((e) => {
            setError(String(e));
          });
      }, 700);
    },
    [onSaved, activePath]
  );

  useEffect(() => () => flushSave(), [flushSave]);

  useEffect(() => {
    if (!expandedRowId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpandedRowId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expandedRowId]);

  useEffect(() => {
    if (!columnMenu) return;
    const column = doc.columns.find((col) => col.id === columnMenu.columnId);
    setColumnRename(column?.name ?? "");
  }, [columnMenu, doc.columns]);

  const updateView = useCallback(
    (patch: Partial<BitableViewState>) => {
      commitDoc((current) => ({ ...current, view: { ...current.view, ...patch } }));
    },
    [commitDoc]
  );

  const kanbanColumns = useMemo(() => doc.columns.filter((col) => col.type === "select"), [doc.columns]);
  const kanbanColumn = useMemo(
    () => kanbanColumns.find((col) => col.id === doc.view?.kanbanColumnId) || kanbanColumns[0] || null,
    [kanbanColumns, doc.view?.kanbanColumnId]
  );
  const groupColumn = useMemo(
    () => doc.columns.find((col) => col.id === doc.view?.groupByColumnId) || null,
    [doc.columns, doc.view?.groupByColumnId]
  );
  const visibleColumns = useMemo(() => visibleBitableColumns(doc.columns, doc.view), [doc.columns, doc.view]);
  /** 排序/筛选/分组配置签名：配置变了才允许重排；编辑单元格值时冻结当前行序（飞书/Airtable 常见做法）。 */
  const viewConfigKey = useMemo(
    () =>
      JSON.stringify({
        sort: doc.view?.sort ?? null,
        filter: doc.view?.filter ?? null,
        groupBy: doc.view?.groupByColumnId ?? null,
      }),
    [doc.view?.sort, doc.view?.filter, doc.view?.groupByColumnId]
  );
  const [frozenOrder, setFrozenOrder] = useState<{ key: string; ids: string[] } | null>(null);
  const viewRows = useMemo(() => {
    const applied = applyBitableView(doc.rows, doc.columns, doc.view);
    if (!frozenOrder || frozenOrder.key !== viewConfigKey) return applied;
    const byId = new Map(applied.map((row) => [row.id, row]));
    const ordered: BitableRow[] = [];
    const seen = new Set<string>();
    for (const id of frozenOrder.ids) {
      const row = byId.get(id);
      if (!row) continue;
      ordered.push(row);
      seen.add(id);
    }
    for (const row of applied) {
      if (!seen.has(row.id)) ordered.push(row);
    }
    return ordered;
  }, [doc.rows, doc.columns, doc.view, frozenOrder, viewConfigKey]);

  const groups = useMemo(() => groupBitableRows(viewRows, groupColumn), [viewRows, groupColumn]);

  const mode = doc.view?.mode === "kanban" && kanbanColumn ? "kanban" : "table";
  const activeFilter = doc.view?.filter ?? null;
  const activeSort = doc.view?.sort ?? null;
  const activeFilterColumn = activeFilter ? doc.columns.find((col) => col.id === activeFilter.columnId) ?? null : null;
  const expandedRow = expandedRowId ? doc.rows.find((row) => row.id === expandedRowId) ?? null : null;

  const emptyRowCells = useCallback(
    (groupKey?: string): BitableRow["cells"] => {
      const cells: BitableRow["cells"] = {};
      if (groupColumn && groupKey && groupKey !== "__empty__" && groupKey !== "__all__") {
        cells[groupColumn.id] = groupColumn.type === "number" ? Number(groupKey) : groupKey;
      }
      return cells;
    },
    [groupColumn]
  );

  const addRow = useCallback(() => {
    const lastGroupKey = groups[groups.length - 1]?.key;
    commitDoc((current) => ({
      ...current,
      rows: [...current.rows, { id: genId("r"), cells: emptyRowCells(groupColumn ? lastGroupKey : undefined) }],
    }));
  }, [commitDoc, emptyRowCells, groupColumn, groups]);

  const addRowInGroup = useCallback(
    (groupKey: string) => {
      commitDoc((current) => ({
        ...current,
        rows: [...current.rows, { id: genId("r"), cells: emptyRowCells(groupKey) }],
      }));
    },
    [commitDoc, emptyRowCells]
  );

  const insertRowRelative = useCallback(
    (anchorId: string, where: "above" | "below") => {
      commitDoc((current) => {
        const index = current.rows.findIndex((row) => row.id === anchorId);
        if (index < 0) return current;
        const anchor = current.rows[index];
        const groupKey =
          groupColumn && anchor
            ? anchor.cells[groupColumn.id] === null ||
              anchor.cells[groupColumn.id] === undefined ||
              anchor.cells[groupColumn.id] === ""
              ? "__empty__"
              : String(anchor.cells[groupColumn.id])
            : undefined;
        const nextRow: BitableRow = { id: genId("r"), cells: emptyRowCells(groupKey) };
        const rows = [...current.rows];
        rows.splice(where === "above" ? index : index + 1, 0, nextRow);
        return { ...current, rows };
      });
    },
    [commitDoc, emptyRowCells, groupColumn]
  );

  const duplicateRow = useCallback(
    (rowId: string) => {
      commitDoc((current) => {
        const index = current.rows.findIndex((row) => row.id === rowId);
        if (index < 0) return current;
        const source = current.rows[index];
        const copy: BitableRow = { id: genId("r"), cells: { ...source.cells } };
        const rows = [...current.rows];
        rows.splice(index + 1, 0, copy);
        return { ...current, rows };
      });
    },
    [commitDoc]
  );

  const updateCell = useCallback(
    (rowId: string, columnId: string, value: BitableRow["cells"][string]) => {
      // 有排序时先冻结当前行序，避免「输入后格子飞走 / 看起来像写进别的行」。
      if (docRef.current.view?.sort) {
        setFrozenOrder((prev) =>
          prev && prev.key === viewConfigKey ? prev : { key: viewConfigKey, ids: viewRows.map((row) => row.id) }
        );
      }
      commitDoc((current) => ({
        ...current,
        rows: current.rows.map((row) =>
          row.id === rowId ? { ...row, cells: { ...row.cells, [columnId]: value } } : row
        ),
      }));
    },
    [commitDoc, viewConfigKey, viewRows]
  );

  const addColumn = useCallback(() => {
    commitDoc((current) => ({
      ...current,
      columns: [...current.columns, { id: genId("c"), name: "新列", type: "text" }],
    }));
  }, [commitDoc]);

  const addSelectColumnAndKanban = useCallback(() => {
    const columnId = genId("c");
    commitDoc((current) => ({
      ...current,
      columns: [
        ...current.columns,
        {
          id: columnId,
          name: "状态",
          type: "select",
          options: [
            { id: genId("o"), label: "待办", color: "gray" },
            { id: genId("o"), label: "进行中", color: "blue" },
            { id: genId("o"), label: "已完成", color: "green" },
          ],
        },
      ],
      view: { ...current.view, mode: "kanban", kanbanColumnId: columnId },
    }));
  }, [commitDoc]);

  const updateColumn = useCallback(
    (columnId: string, patch: Partial<BitableColumn>) => {
      commitDoc((current) => ({
        ...current,
        columns: current.columns.map((col) => (col.id === columnId ? { ...col, ...patch } : col)),
      }));
    },
    [commitDoc]
  );

  const deleteColumn = useCallback(
    (columnId: string) => {
      commitDoc((current) => {
        if (current.columns.length <= 1) return current;
        return {
          ...current,
          columns: current.columns.filter((col) => col.id !== columnId),
          rows: current.rows.map((row) => {
            const cells = { ...row.cells };
            delete cells[columnId];
            return { ...row, cells };
          }),
          view: {
            ...current.view,
            hiddenColumnIds: current.view?.hiddenColumnIds?.filter((id) => id !== columnId),
            filter: current.view?.filter?.columnId === columnId ? null : current.view?.filter,
            sort: current.view?.sort?.columnId === columnId ? null : current.view?.sort,
            groupByColumnId: current.view?.groupByColumnId === columnId ? undefined : current.view?.groupByColumnId,
            kanbanColumnId: current.view?.kanbanColumnId === columnId ? undefined : current.view?.kanbanColumnId,
          },
        };
      });
    },
    [commitDoc]
  );

  const deleteRows = useCallback(
    (rowIds: readonly string[]) => {
      const target = new Set(rowIds);
      commitDoc((current) => ({ ...current, rows: current.rows.filter((row) => !target.has(row.id)) }));
      if (expandedRowId && target.has(expandedRowId)) setExpandedRowId(null);
    },
    [commitDoc, expandedRowId]
  );

  const handleRowAction = useCallback(
    (action: BitableRowMenuAction, rowId: string) => {
      switch (action) {
        case "expand":
          setExpandedRowId(rowId);
          break;
        case "insertAbove":
          insertRowRelative(rowId, "above");
          break;
        case "insertBelow":
          insertRowRelative(rowId, "below");
          break;
        case "duplicate":
          duplicateRow(rowId);
          break;
        case "delete":
          deleteRows([rowId]);
          break;
      }
    },
    [insertRowRelative, duplicateRow, deleteRows]
  );

  /** 网格回调统一 useCallback：内联箭头每次渲染换引用会让 AG Grid colDefs/rendererParams 失忆重建。 */
  const toggleGroupCollapse = useCallback((groupKey: string) => {
    setCollapsedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }, []);

  const appendRow = useCallback(() => {
    if (groupColumn) addRowInGroup(groups[groups.length - 1]?.key || "__empty__");
    else addRow();
  }, [groupColumn, groups, addRowInGroup, addRow]);

  const openColumnMenu = useCallback((columnId: string, x: number, y: number) => {
    setColumnMenu({ columnId, x, y });
  }, []);

  const setViewMode = useCallback(
    (next: "table" | "kanban") => {
      if (next === "kanban" && !kanbanColumn) {
        addSelectColumnAndKanban();
        return;
      }
      updateView({ mode: next, kanbanColumnId: doc.view?.kanbanColumnId || kanbanColumn?.id });
    },
    [addSelectColumnAndKanban, doc.view?.kanbanColumnId, kanbanColumn, updateView]
  );

  const cycleSort = useCallback(
    (columnId: string) => {
      setFrozenOrder(null);
      if (activeSort?.columnId !== columnId) {
        updateView({ sort: { columnId, direction: "asc" } });
      } else if (activeSort.direction === "asc") {
        updateView({ sort: { columnId, direction: "desc" } });
      } else {
        updateView({ sort: null });
      }
    },
    [activeSort, updateView]
  );

  const firstTextColumn = doc.columns.find((col) => col.type === "text") || doc.columns[0];
  const displayTitle = doc.name || fileName.replace(/\.gtable$/, "");

  const renderOptionTag = useCallback((column: BitableColumn, optionId: unknown) => {
    const option = (column.options || []).find((entry) => entry.id === optionId);
    if (!option) return <span className="text-[var(--text-tertiary)]">—</span>;
    const style = colorStyle(option.color);
    return (
      <span className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ background: style.bg, color: style.fg }}>
        {option.label}
      </span>
    );
  }, []);

  const renderFieldEditor = (column: BitableColumn, row: BitableRow) => {
    const value = row.cells[column.id];
    const Icon = TYPE_ICONS[column.type];
    return (
      <label key={column.id} className="flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
          <Icon className="size-3 opacity-70" aria-hidden />
          {column.name}
        </span>
        {column.type === "checkbox" ? (
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => updateCell(row.id, column.id, e.target.checked)}
            className="size-4 accent-[var(--primary)]"
          />
        ) : column.type === "select" ? (
          <Select
            value={typeof value === "string" ? value : ""}
            onValueChange={(next) => updateCell(row.id, column.id, next || null)}
          >
            <SelectTrigger className="w-full rounded-md px-2 py-1.5 text-[13px]" aria-label={column.name}>
              <SelectValue placeholder="（空）" />
            </SelectTrigger>
            <SelectContent>
              {(column.options || []).map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <input
            type={column.type === "number" ? "number" : column.type === "date" ? "date" : "text"}
            value={value === null || value === undefined ? "" : String(value)}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") updateCell(row.id, column.id, null);
              else if (column.type === "number") updateCell(row.id, column.id, Number(raw));
              else updateCell(row.id, column.id, raw);
            }}
            className="rounded-md border border-[var(--chrome-line)] bg-transparent px-2 py-1.5 text-[13px] outline-none"
          />
        )}
      </label>
    );
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2.5 border-b border-[var(--chrome-line)] px-3 py-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15">
          <Table2 className="size-3.5 text-emerald-500" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate px-0.5 text-[12px] font-medium" title={activePath}>
            {displayTitle}
          </div>
        </div>
        {title.error ? <span className="truncate text-[11px] text-red-400">{title.error}</span> : null}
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
            flushSave();
            onClose();
          }}
          aria-label="关闭"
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
              // IME 组合中间态的 Enter 是选候选词，不是提交（项目铁律，QuestionDock 同款守卫）。
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") void title.commit();
              if (e.key === "Escape") title.stopEdit();
            }}
            aria-label="表格大标题"
            className="w-full rounded-md border border-[var(--nav-icon-active)] bg-transparent px-1 py-0.5 text-[18px] font-semibold leading-[1.4] tracking-tight outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={title.startEdit}
            title="点击修改标题"
            // 幽灵边框占位：与编辑态 input 同几何（border+px+py+leading），进编辑只有边框透明→可见，零位移。
            className="block max-w-full truncate rounded-md border border-transparent px-1 py-0.5 text-left text-[18px] font-semibold leading-[1.4] tracking-tight hover:bg-[var(--nav-item-hover-bg)]"
          >
            {displayTitle}
          </button>
        )}
      </div>

      <div className="relative flex flex-wrap items-center gap-1 px-3 py-1.5">
        <div className="flex overflow-hidden rounded-md border border-[var(--chrome-line)]">
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={cn(
              "flex items-center gap-1 px-2 py-1 text-[11px]",
              mode === "table" ? "bg-[var(--nav-item-hover-bg)] text-[var(--text)]" : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
            )}
          >
            <Table2 className="size-3" aria-hidden />
            表格
          </button>
          <button
            type="button"
            onClick={() => setViewMode("kanban")}
            className={cn(
              "flex items-center gap-1 px-2 py-1 text-[11px]",
              mode === "kanban" ? "bg-[var(--nav-item-hover-bg)] text-[var(--text)]" : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
            )}
            title={kanbanColumn ? "看板视图" : "将添加单选列并切换到看板"}
          >
            <Columns3 className="size-3" aria-hidden />
            看板
          </button>
        </div>
        <button
          type="button"
          onClick={addColumn}
          title="添加列"
          className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
        >
          <Plus className="size-3" aria-hidden />
          添加列
        </button>

        <div className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setOpenPanel(openPanel === "filter" ? null : "filter")}
            className={cn(
              "flex items-center gap-1 rounded-md px-2 py-1 text-[11px]",
              activeFilter || openPanel === "filter"
                ? "bg-[var(--primary)]/10 text-[var(--primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
            )}
          >
            <Filter className="size-3" aria-hidden />
            筛选{activeFilter && activeFilterColumn ? ` · ${activeFilterColumn.name}` : ""}
          </button>
          <button
            type="button"
            onClick={() => setOpenPanel(openPanel === "sort" ? null : "sort")}
            className={cn(
              "flex items-center gap-1 rounded-md px-2 py-1 text-[11px]",
              activeSort || openPanel === "sort"
                ? "bg-[var(--primary)]/10 text-[var(--primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
            )}
          >
            <ArrowDownWideNarrow className="size-3" aria-hidden />
            排序{activeSort ? " · 1" : ""}
          </button>
          <button
            type="button"
            onClick={() => setOpenPanel(openPanel === "group" ? null : "group")}
            className={cn(
              "flex items-center gap-1 rounded-md px-2 py-1 text-[11px]",
              groupColumn || openPanel === "group"
                ? "bg-[var(--primary)]/10 text-[var(--primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
            )}
          >
            <Rows3 className="size-3" aria-hidden />
            分组{groupColumn ? ` · ${groupColumn.name}` : ""}
          </button>
          <button
            type="button"
            onClick={() => setOpenPanel(openPanel === "columns" ? null : "columns")}
            className={cn(
              "flex items-center gap-1 rounded-md px-2 py-1 text-[11px]",
              (doc.view?.hiddenColumnIds?.length ?? 0) > 0 || openPanel === "columns"
                ? "bg-[var(--primary)]/10 text-[var(--primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
            )}
          >
            <Eye className="size-3" aria-hidden />
            显示的列
            {(doc.view?.hiddenColumnIds?.length ?? 0) > 0 ? ` · 隐 ${doc.view?.hiddenColumnIds?.length}` : ""}
          </button>
          <span className="ml-1 text-[11px] tabular-nums text-[var(--text-tertiary)]">{viewRows.length} 行</span>
        </div>

        {openPanel ? (
          <>
            <div className="fixed inset-0 z-[59]" onMouseDown={() => setOpenPanel(null)} />
            <div className="absolute right-3 top-full z-[60] mt-1 w-60 rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] p-2 shadow-xl">
              {openPanel === "filter" ? (
                <div className="flex flex-col gap-2">
                  <div className="text-[11px] font-medium text-[var(--text-secondary)]">筛选条件</div>
                  {/* radix Select：WKWebView 原生 <select> 弹出菜单不随 React 重渲染刷新（真机
                      「下拉只有不筛选一项」根因），全部下拉统一走 DOM 内渲染的 radix 弹层。 */}
                  <Select
                    value={activeFilter?.columnId ?? "none"}
                    onValueChange={(columnId) => {
                      // radix SelectItem 不允许空 value，「不筛选」用哨兵 none 映射回 null。
                      updateView({ filter: columnId !== "none" ? { columnId, op: "contains", value: "" } : null });
                    }}
                  >
                    <SelectTrigger className="w-full rounded-md px-2 py-1 text-[12px]" aria-label="筛选列">
                      <SelectValue placeholder="选择列…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">不筛选</SelectItem>
                      {doc.columns.map((col) => (
                        <SelectItem key={col.id} value={col.id}>
                          {col.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {activeFilter && activeFilterColumn ? (
                    <>
                      <Select
                        value={activeFilter.op}
                        onValueChange={(op) => updateView({ filter: { ...activeFilter, op: op as BitableFilter["op"] } })}
                      >
                        <SelectTrigger className="w-full rounded-md px-2 py-1 text-[12px]" aria-label="筛选操作">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FILTER_OPS.map((op) => (
                            <SelectItem key={op.id} value={op.id}>
                              {op.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {activeFilter.op === "contains" || activeFilter.op === "equals" ? (
                        activeFilterColumn.type === "select" ? (
                          <Select
                            value={activeFilter.value ?? ""}
                            onValueChange={(value) => updateView({ filter: { ...activeFilter, value } })}
                          >
                            <SelectTrigger className="w-full rounded-md px-2 py-1 text-[12px]" aria-label="筛选值">
                              <SelectValue placeholder="选择选项…" />
                            </SelectTrigger>
                            <SelectContent>
                              {(activeFilterColumn.options ?? []).map((opt) => (
                                <SelectItem key={opt.id} value={opt.id}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <input
                            autoFocus
                            type={activeFilterColumn.type === "number" ? "number" : activeFilterColumn.type === "date" ? "date" : "text"}
                            value={activeFilter.value ?? ""}
                            placeholder="输入筛选值…"
                            onChange={(e) => updateView({ filter: { ...activeFilter, value: e.target.value } })}
                            className="w-full rounded-md border border-[var(--chrome-line)] bg-transparent px-2 py-1 text-[12px] outline-none"
                          />
                        )
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          updateView({ filter: null });
                          setOpenPanel(null);
                        }}
                        className="flex items-center gap-1 self-start rounded-md px-1.5 py-0.5 text-[11px] text-[var(--danger)] hover:bg-[var(--nav-item-hover-bg)]"
                      >
                        <X className="size-3" aria-hidden />
                        清除筛选
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}

              {openPanel === "sort" ? (
                <div className="flex flex-col gap-1.5">
                  <div className="text-[11px] font-medium text-[var(--text-secondary)]">排序方式</div>
                  <Select
                    value={activeSort?.columnId ?? "none"}
                    onValueChange={(columnId) =>
                      updateView({ sort: columnId !== "none" ? { columnId, direction: activeSort?.direction ?? "asc" } : null })
                    }
                  >
                    <SelectTrigger className="w-full rounded-md px-2 py-1 text-[12px]" aria-label="排序列">
                      <SelectValue placeholder="选择列…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">不排序</SelectItem>
                      {doc.columns.map((col) => (
                        <SelectItem key={col.id} value={col.id}>
                          {col.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {activeSort ? (
                    <>
                      <div className="flex gap-1">
                        {(["asc", "desc"] as const).map((dir) => (
                          <button
                            key={dir}
                            type="button"
                            onClick={() => updateView({ sort: { ...activeSort, direction: dir } })}
                            className={cn(
                              "flex-1 rounded-md px-2 py-1 text-[11px]",
                              activeSort.direction === dir
                                ? "bg-[var(--primary)]/10 text-[var(--primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
                            )}
                          >
                            {dir === "asc" ? "升序" : "降序"}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          updateView({ sort: null });
                          setOpenPanel(null);
                        }}
                        className="flex items-center gap-1 self-start rounded-md px-1.5 py-0.5 text-[11px] text-[var(--danger)] hover:bg-[var(--nav-item-hover-bg)]"
                      >
                        <X className="size-3" aria-hidden />
                        清除排序
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}

              {openPanel === "group" ? (
                <div className="flex flex-col gap-1">
                  <div className="mb-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {mode === "kanban" ? "看板分组列（单选）" : "表格分组列"}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === "kanban") updateView({ kanbanColumnId: undefined });
                      else updateView({ groupByColumnId: undefined });
                      setOpenPanel(null);
                    }}
                    className={cn(
                      "rounded-md px-2 py-1 text-left text-[12px] hover:bg-[var(--nav-item-hover-bg)]",
                      !(mode === "kanban" ? kanbanColumn : groupColumn) && "text-[var(--primary)]"
                    )}
                  >
                    不分组
                  </button>
                  {(mode === "kanban" ? kanbanColumns : doc.columns.filter((col) => col.type === "select" || col.type === "text")).map(
                    (col) => {
                      const selected = mode === "kanban" ? kanbanColumn?.id === col.id : groupColumn?.id === col.id;
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => {
                            if (mode === "kanban") updateView({ kanbanColumnId: col.id });
                            else updateView({ groupByColumnId: col.id });
                            setOpenPanel(null);
                          }}
                          className={cn(
                            "flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-[12px] hover:bg-[var(--nav-item-hover-bg)]",
                            selected && "text-[var(--primary)]"
                          )}
                        >
                          {(() => {
                            const Icon = TYPE_ICONS[col.type];
                            return <Icon className="size-3" aria-hidden />;
                          })()}
                          {col.name}
                        </button>
                      );
                    }
                  )}
                  {mode === "kanban" && kanbanColumns.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        addSelectColumnAndKanban();
                        setOpenPanel(null);
                      }}
                      className="mt-1 flex items-center gap-1 rounded-md px-2 py-1.5 text-left text-[12px] text-[var(--primary)] hover:bg-[var(--nav-item-hover-bg)]"
                    >
                      <Plus className="size-3" aria-hidden />
                      添加单选列并启用看板
                    </button>
                  ) : null}
                </div>
              ) : null}

              {openPanel === "columns" ? (
                <div className="flex flex-col gap-1">
                  <div className="mb-0.5 text-[11px] font-medium text-[var(--text-secondary)]">显示的列</div>
                  {doc.columns.map((col) => {
                    const hidden = doc.view?.hiddenColumnIds?.includes(col.id) ?? false;
                    return (
                      <label
                        key={col.id}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[12px] hover:bg-[var(--nav-item-hover-bg)]"
                      >
                        <input
                          type="checkbox"
                          checked={!hidden}
                          onChange={() => {
                            const current = doc.view?.hiddenColumnIds ?? [];
                            updateView({
                              hiddenColumnIds: hidden ? current.filter((id) => id !== col.id) : [...current, col.id],
                            });
                          }}
                          className="accent-[var(--primary)]"
                        />
                        {col.name}
                      </label>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </div>

      {error ? <div className="border-b border-[var(--chrome-line)] px-3 py-1 text-[11px] text-red-400">{error}</div> : null}

      {mode === "table" ? (
        <div className="flex min-h-0 flex-1 flex-col border-t border-[var(--chrome-line)]">
          {activeFilter && viewRows.length === 0 ? (
            <div className="px-3 py-10 text-center text-[12px] text-[var(--text-tertiary)]">没有符合筛选条件的行</div>
          ) : (
            <LibraryBitableAgGrid
              doc={doc}
              rows={viewRows}
              columns={visibleColumns}
              dark={dark}
              groupByColumn={groupColumn}
              collapsedGroupKeys={collapsedGroupKeys}
              onToggleGroupCollapse={toggleGroupCollapse}
              onUpdateCell={updateCell}
              onAppendRow={appendRow}
              onHeaderSort={cycleSort}
              onHeaderMenu={openColumnMenu}
              onDeleteRows={deleteRows}
              onRowAction={handleRowAction}
            />
          )}
        </div>
      ) : (
        (() => {
          const col = kanbanColumn;
          if (!col) return null;
          const boardGroups = groupBitableRows(viewRows, col);
          return (
            <div className="min-h-0 flex-1 overflow-auto" data-lenis-prevent>
              <div className="flex gap-3 px-3 py-3">
                {boardGroups.map((group) => {
                  const style = group.option ? colorStyle(group.option.color) : colorStyle("gray");
                  return (
                    <div key={group.key} className="flex w-60 shrink-0 flex-col gap-2">
                      <div className="flex items-center gap-1.5 px-1">
                        <span
                          className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{ background: style.bg, color: style.fg }}
                        >
                          {group.label}
                        </span>
                        <span className="text-[11px] tabular-nums text-[var(--text-tertiary)]">{group.rows.length}</span>
                      </div>
                      {group.rows.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => setExpandedRowId(row.id)}
                          className="rounded-lg border border-[var(--chrome-line)] bg-[var(--bg)] px-2.5 py-2 text-left shadow-sm transition-colors hover:border-[var(--primary)]/40 hover:bg-[var(--nav-item-hover-bg)]"
                        >
                          <div className="mb-1.5 flex items-start justify-between gap-1">
                            <div className="min-w-0 flex-1 truncate text-[12px] font-medium">
                              {formatBitableCell(firstTextColumn, row.cells[firstTextColumn.id]) || "（无标题）"}
                            </div>
                          </div>
                          {visibleColumns
                            .filter(
                              (other) =>
                                other.id !== firstTextColumn.id &&
                                other.id !== col.id &&
                                formatBitableCell(other, row.cells[other.id]) !== ""
                            )
                            .slice(0, 3)
                            .map((other) => (
                              <div key={other.id} className="mb-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                                <span className="shrink-0 text-[var(--text-tertiary)]">{other.name}</span>
                                {other.type === "select"
                                  ? renderOptionTag(other, row.cells[other.id])
                                  : formatBitableCell(other, row.cells[other.id])}
                              </div>
                            ))}
                          <div
                            className="mt-2"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <Select
                              value={typeof row.cells[col.id] === "string" ? String(row.cells[col.id]) : ""}
                              onValueChange={(next) => updateCell(row.id, col.id, next || null)}
                            >
                              <SelectTrigger className="w-full rounded-md px-1.5 py-1 text-[11px]" aria-label="移动到">
                                <SelectValue placeholder="未设置" />
                              </SelectTrigger>
                              <SelectContent>
                                {(col.options || []).map((target) => (
                                  <SelectItem key={target.id} value={target.id}>
                                    移动到 · {target.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => addRowInGroup(group.key)}
                        className="flex items-center gap-1 self-start rounded-md px-2 py-1 text-[11px] text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
                      >
                        <Plus className="size-3" aria-hidden />
                        新建
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()
      )}

      <div className="flex shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-t border-[var(--chrome-line)] px-3 py-1.5 text-[10px] tabular-nums text-[var(--text-tertiary)]">
        <span className="shrink-0">
          {viewRows.length} 行{viewRows.length !== doc.rows.length ? ` / 共 ${doc.rows.length} 行` : ""}
        </span>
        {visibleColumns.map((col) => (
          <span key={col.id} className="shrink-0 truncate" title={col.name}>
            {col.name}: {summarizeBitableColumn(viewRows, col)}
          </span>
        ))}
      </div>

      {expandedRow ? (
        <>
          <div className="absolute inset-0 z-[65] bg-black/30" onMouseDown={() => setExpandedRowId(null)} />
          <aside className="absolute inset-y-0 right-0 z-[66] flex w-[min(360px,92%)] flex-col border-l border-[var(--chrome-line)] bg-[var(--bg)] shadow-2xl">
            <div className="flex items-center gap-2 border-b border-[var(--chrome-line)] px-3 py-2.5">
              <div className="min-w-0 flex-1 truncate text-[13px] font-medium">
                {formatBitableCell(firstTextColumn, expandedRow.cells[firstTextColumn.id]) || "记录详情"}
              </div>
              <button
                type="button"
                onClick={() => setExpandedRowId(null)}
                aria-label="关闭详情"
                className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)] hover:text-[var(--text)]"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
              {doc.columns.map((column) => renderFieldEditor(column, expandedRow))}
            </div>
            <div className="flex items-center gap-2 border-t border-[var(--chrome-line)] px-3 py-2">
              <button
                type="button"
                onClick={() => {
                  duplicateRow(expandedRow.id);
                }}
                className="rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--nav-item-hover-bg)]"
              >
                创建副本
              </button>
              <button
                type="button"
                onClick={() => deleteRows([expandedRow.id])}
                className="rounded-md px-2 py-1 text-[11px] text-[var(--danger)] hover:bg-[var(--nav-item-hover-bg)]"
              >
                删除
              </button>
            </div>
          </aside>
        </>
      ) : null}

      {columnMenu ? (
        <>
          <div className="fixed inset-0 z-[60]" onMouseDown={() => setColumnMenu(null)} />
          <div
            className="fixed z-[61] w-52 rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] p-1 shadow-xl"
            style={{ left: Math.min(columnMenu.x, window.innerWidth - 220), top: Math.min(columnMenu.y, window.innerHeight - 360) }}
          >
            {(() => {
              const column = doc.columns.find((col) => col.id === columnMenu.columnId);
              if (!column) return null;
              return (
                <>
                  <div className="px-2 pb-1 pt-1.5 text-[10px] text-[var(--text-tertiary)]">列名</div>
                  <input
                    autoFocus
                    value={columnRename}
                    onChange={(e) => setColumnRename(e.target.value)}
                    onBlur={() => {
                      const name = columnRename.trim();
                      if (name && name !== column.name) updateColumn(column.id, { name });
                    }}
                    onKeyDown={(e) => {
                      // IME 组合中间态的 Enter 是选候选词，不是提交（项目铁律，QuestionDock 同款守卫）。
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === "Enter") {
                        const name = columnRename.trim();
                        if (name && name !== column.name) updateColumn(column.id, { name });
                        setColumnMenu(null);
                      }
                      if (e.key === "Escape") setColumnMenu(null);
                    }}
                    className="mb-1 w-full rounded-md border border-[var(--chrome-line)] bg-transparent px-2 py-1.5 text-[12px] outline-none"
                  />
                  <div className="px-2 py-1 text-[10px] text-[var(--text-tertiary)]">字段类型</div>
                  {(Object.keys(TYPE_LABELS) as Array<BitableColumn["type"]>).map((type) => (
                    <button
                      key={type}
                      type="button"
                      disabled={type === column.type}
                      className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-[var(--nav-item-hover-bg)] disabled:opacity-40"
                      onClick={() => {
                        updateColumn(
                          column.id,
                          type === "select" && !column.options
                            ? { type, options: [{ id: genId("o"), label: "选项 1", color: "blue" }] }
                            : { type }
                        );
                        setColumnMenu(null);
                      }}
                    >
                      {(() => {
                        const Icon = TYPE_ICONS[type];
                        return <Icon className="size-3 text-[var(--text-tertiary)]" aria-hidden />;
                      })()}
                      {TYPE_LABELS[type]}
                    </button>
                  ))}
                  {column.type === "select" && column.options ? (
                    <>
                      <div className="px-2 py-1 text-[10px] text-[var(--text-tertiary)]">选项</div>
                      {(column.options || []).map((option) => (
                        <div key={option.id} className="flex flex-col gap-1 px-2 py-1">
                          <div className="flex items-center gap-1">
                            <input
                              value={option.label}
                              onChange={(e) => {
                                const label = e.target.value;
                                updateColumn(column.id, {
                                  options: (column.options || []).map((entry) =>
                                    entry.id === option.id ? { ...entry, label } : entry
                                  ),
                                });
                              }}
                              className="min-w-0 flex-1 rounded-md border border-[var(--chrome-line)] bg-transparent px-1.5 py-1 text-[11px] outline-none"
                            />
                            <button
                              type="button"
                              aria-label="删除选项"
                              className="text-[var(--text-tertiary)] hover:text-[var(--danger)]"
                              onClick={() =>
                                updateColumn(column.id, {
                                  options: (column.options || []).filter((entry) => entry.id !== option.id),
                                })
                              }
                            >
                              <Trash2 className="size-3" aria-hidden />
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {OPTION_COLORS.map((swatch) => (
                              <button
                                key={swatch.key}
                                type="button"
                                title={swatch.key}
                                aria-label={`颜色 ${swatch.key}`}
                                onClick={() =>
                                  updateColumn(column.id, {
                                    options: (column.options || []).map((entry) =>
                                      entry.id === option.id ? { ...entry, color: swatch.key } : entry
                                    ),
                                  })
                                }
                                className={cn(
                                  "size-3.5 rounded-full border border-transparent",
                                  option.color === swatch.key && "ring-2 ring-[var(--primary)] ring-offset-1 ring-offset-[var(--bg)]"
                                )}
                                style={{ background: swatch.text }}
                              />
                            ))}
                          </div>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-[var(--nav-item-hover-bg)]"
                        onClick={() => {
                          const colors = OPTION_COLORS.map((entry) => entry.key);
                          updateColumn(column.id, {
                            options: [
                              ...(column.options || []),
                              {
                                id: genId("o"),
                                label: `选项 ${(column.options?.length || 0) + 1}`,
                                color: colors[(column.options?.length || 0) % colors.length],
                              },
                            ],
                          });
                        }}
                      >
                        <Plus className="size-3 text-[var(--text-tertiary)]" aria-hidden />
                        加选项
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    disabled={doc.columns.length <= 1}
                    className="mt-1 flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[12px] text-[var(--danger)] hover:bg-[var(--nav-item-hover-bg)] disabled:opacity-40"
                    onClick={() => {
                      deleteColumn(column.id);
                      setColumnMenu(null);
                    }}
                  >
                    <Trash2 className="size-3" aria-hidden />
                    删除列
                  </button>
                </>
              );
            })()}
          </div>
        </>
      ) : null}
    </div>
  );
}
