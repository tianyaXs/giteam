import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { AgGridReact } from "ag-grid-react";
import {
  AllCommunityModule,
  ModuleRegistry,
  colorSchemeDark,
  themeQuartz,
  type CellClickedEvent,
  type CellContextMenuEvent,
  type CellEditRequestEvent,
  type ColDef,
  type ICellEditorParams,
} from "ag-grid-community";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  CopyPlus,
  Maximize2,
  Plus,
  Trash2,
} from "lucide-react";

import type { BitableCellValue, BitableColumn, BitableDoc, BitableOption, BitableRow } from "../../lib/bitableModel";
import { aggregateBitableColumn } from "../../lib/bitableModel";
import { cn } from "../../lib/utils";

ModuleRegistry.registerModules([AllCommunityModule]);

export type BitableRowMenuAction = "expand" | "insertAbove" | "insertBelow" | "duplicate" | "delete";

export type BitableGridProps = {
  doc: BitableDoc;
  /** 展示行序列（排序/筛选/冻结序应用后）。 */
  rows: readonly BitableRow[];
  columns: readonly BitableColumn[];
  dark: boolean;
  readOnly?: boolean;
  /** 分组列（表格视图）；缺省=扁平表。 */
  groupByColumn?: BitableColumn | null;
  /** 分组行 id → 折叠集合（受控）。 */
  collapsedGroupKeys?: ReadonlySet<string>;
  onToggleGroupCollapse?: (groupKey: string) => void;
  onUpdateCell: (rowId: string, columnId: string, value: BitableRow["cells"][string]) => void;
  onAppendRow: () => void;
  onHeaderSort: (columnId: string) => void;
  onHeaderMenu: (columnId: string, x: number, y: number) => void;
  onDeleteRows: (rowIds: readonly string[]) => void;
  onRowAction?: (action: BitableRowMenuAction, rowId: string) => void;
};

const COLUMN_TYPE_ICONS: Record<BitableColumn["type"], string> = {
  text: "𝐓",
  number: "#",
  select: "◉",
  date: "📅",
  checkbox: "☑",
};

/** 与 LibraryBitableEditor 工具栏同一套语义色（飞书单选标签配色）。 */
const OPTION_PALETTE: Record<string, { bg: string; fg: string }> = {
  gray: { bg: "rgba(148,163,184,0.16)", fg: "#94a3b8" },
  blue: { bg: "rgba(59,130,246,0.16)", fg: "#60a5fa" },
  green: { bg: "rgba(34,197,94,0.16)", fg: "#4ade80" },
  yellow: { bg: "rgba(251,191,36,0.18)", fg: "#fbbf24" },
  red: { bg: "rgba(239,68,68,0.16)", fg: "#f87171" },
  purple: { bg: "rgba(168,85,247,0.16)", fg: "#c084fc" },
  cyan: { bg: "rgba(6,182,212,0.16)", fg: "#22d3ee" },
  pink: { bg: "rgba(236,72,153,0.16)", fg: "#f472b6" },
};

function optionPalette(color: string) {
  return OPTION_PALETTE[color] || OPTION_PALETTE.gray;
}

/**
 * defaultColDef 必须模块级恒定引用：v37 运行时把它列在 COLUMN_OPTION_REACTIONS.rebuild 组
 * （main.esm.mjs 取证），引用一变即全列模型 rebuild → 行 DOM 全部销毁重建（悬浮/选中态闪断）。
 * JSX 内联对象会在每次渲染换引用，编辑态打字流（每键 commitDoc → 重渲染）即触发。
 */
const DEFAULT_COL_DEF: ColDef<GridRow> = { flex: 1 };

/**
 * AG Grid Theming API 主题：参数映射到应用 CSS 变量（暗色随 --bg/--text 整体翻转），
 * 暗色下叠 colorSchemeDark part（browserColorScheme 同步）。参数名经 v37 类型定义逐一核对
 * （SharedThemeParams/CoreParams；行边框真名 rowBorder，悬浮色 rowHoverColor 存在但默认态即所需，
 *  未显式设置）。
 */
function buildTheme(dark: boolean) {
  const params = {
    accentColor: "var(--primary)",
    backgroundColor: "var(--bg)",
    foregroundColor: "var(--text)",
    borderColor: "var(--chrome-line)",
    headerTextColor: "var(--text-secondary)",
    headerBackgroundColor: "var(--bg)",
    oddRowBackgroundColor: "transparent",
    selectedRowBackgroundColor: "var(--nav-item-hover-bg)",
    rowBorder: { style: "solid", color: "var(--chrome-line)", width: 1 },
    wrapperBorder: false,
    headerHeight: 36,
    rowHeight: 32,
    fontSize: 12,
    headerFontSize: 12,
  };
  return dark ? themeQuartz.withPart(colorSchemeDark).withParams(params) : themeQuartz.withParams(params);
}

/**
 * 网格行数据 = 数据行 + 内联组头行（全宽渲染）。
 * 分组/折叠/组内聚合全部在数据层构造（社区版 fullWidth 方案；RowGrouping/TreeData 是企业版，不碰）。
 */
type GridHeaderRow = {
  kind: "header";
  id: string;
  groupKey: string;
  label: string;
  count: number;
  option?: BitableOption;
  isCollapsed: boolean;
  /** 组内聚合摘要文本（构造时算好，渲染器纯展示）。 */
  aggSummary: string;
};
type GridDataRow = { kind: "row"; id: string; row: BitableRow };
type GridRow = GridHeaderRow | GridDataRow;

function isHeaderRow(data: GridRow | undefined | null): data is GridHeaderRow {
  return data?.kind === "header";
}

/**
 * 空态 overlay（官方 noRowsOverlayComponent 通道，AG Grid 负责居中——.ag-overlay-wrapper 自带 flex 居中）。
 * 纯空态给「新增记录」入口；过滤空态无动作可给（仅文案，由 params.filtered 区分）。
 * 官方 .ag-overlay 是 pointer-events:none（overlay 纯展示、不挡网格交互），承载按钮的
 * 自定义组件需在自身根元素恢复 auto——内容块尺寸即内容尺寸，不会遮住网格其他区域。
 */
type NoRowsOverlayProps = { onAddRow?: () => void; filtered?: boolean };
const NoRowsOverlay = forwardRef<HTMLDivElement, NoRowsOverlayProps>(function NoRowsOverlay(props, ref) {
  return (
    <div ref={ref} style={{ pointerEvents: "auto" }} className="flex flex-col items-center gap-3">
      <span className="text-[12px] text-[var(--text-tertiary)]">
        {props.filtered ? "没有符合排序条件的行" : "暂无数据"}
      </span>
      {props.filtered ? null : (
        <button
          type="button"
          onClick={() => props.onAddRow?.()}
          className="flex items-center gap-1.5 rounded-md border border-[var(--chrome-line)] px-3 py-1.5 text-[12px] text-[var(--text)] hover:border-[var(--primary)]/50 hover:bg-[var(--nav-item-hover-bg)]"
        >
          <Plus className="size-3.5" aria-hidden />
          新增记录
        </button>
      )}
    </div>
  );
});

/** 全宽组头行渲染器（React cellRenderer 协议：params 展开为 props）：折叠箭头 + 分组标签 + 计数 + 聚合摘要。 */
type GroupHeaderRendererProps = { data?: GridRow; onToggle?: (groupKey: string) => void };
const GroupHeaderRenderer = forwardRef<HTMLDivElement, GroupHeaderRendererProps>(function GroupHeaderRenderer(props, ref) {
  const { data, onToggle } = props;
  if (!isHeaderRow(data)) return null;
  const header = data;
    return (
      <div ref={ref} className="flex h-full w-full items-center gap-2 px-3 text-[12px]">
        <button
          type="button"
          className="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-[var(--nav-item-hover-bg)]"
          onClick={() => onToggle?.(header.groupKey)}
        >
          <span
            className={cn(
              "inline-block text-[9px] text-[var(--text-tertiary)] transition-transform",
              header.isCollapsed ? "-rotate-90" : "rotate-90"
            )}
          >
            ▶
          </span>
          {header.option ? (
            <span
              className="library-bitable-select-pill"
              style={{ background: optionPalette(header.option.color).bg, color: optionPalette(header.option.color).fg }}
            >
              {header.label}
            </span>
          ) : (
            <span className="font-medium text-[var(--text)]">{header.label}</span>
          )}
        </button>
        <span className="text-[11px] tabular-nums text-[var(--text-tertiary)]">{header.count}</span>
        {header.aggSummary ? (
          <span className="truncate text-[11px] text-[var(--text-tertiary)]">{header.aggSummary}</span>
        ) : null}
      </div>
    );
  }
);

/**
 * 自定义单元格编辑器（社区版 React cellEditor 协议）。
 * 关键契约：React 自定义编辑器被 CellEditorComponentProxy 包装，proxy.getValue() 读的是它自己的
 * value state，只有 props.onValueChange 会更新它（forwardRef/useImperativeHandle 的 getValue
 * 不在调用链上，ag-grid-react 源码 cellEditorComponentProxy 取证）。因此必须走受控 value 协议。
 * 飞书语义：打印键开编辑 = 空编辑器 + 首字符（initialValue 即 eventKey，「替换」）；
 * Enter/F2/双击开编辑 = initialValue 为原值（「追加」）。默认行为经 v37 运行时源码核实。
 */
type BitableCellEditorProps = ICellEditorParams<GridRow, BitableCellValue> & {
  column: BitableColumn;
  value: BitableCellValue;
  initialValue: BitableCellValue;
  onValueChange: (value: BitableCellValue) => void;
};
const BitableCellEditor = (props: BitableCellEditorProps) => {
  const { column, value, initialValue, onValueChange, eventKey, onKeyDown: gridKeyDown } = props;
  const printable = eventKey !== null && eventKey !== undefined && eventKey.length === 1;
  // 替换模式：proxy 的初始 value 是原值，先上报空值再种入首字符；追加模式：原值即初始。
  const startValue = printable ? (eventKey as string) : String(initialValue ?? "");
  const [draft, setDraft] = useState(startValue);

  useEffect(() => {
    // printable 场景 proxy 初始 value=原值，必须先归零使 getValue() 返回替换后的草稿。
    onValueChange(printable ? (eventKey as string) : (initialValue ?? null));
  }, []);

  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const parse = (raw: string): BitableCellValue => {
    if (raw === "") return null;
    if (column.type === "number") {
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return raw;
  };

  return (
    <input
      ref={inputRef}
      type={column.type === "number" ? "number" : column.type === "date" ? "date" : "text"}
      value={draft}
      onChange={(event) => {
        const raw = event.currentTarget.value;
        setDraft(raw);
        onValueChange(parse(raw));
      }}
      className="library-ag-editor-input"
      onKeyDown={(event) => {
        // IME 组合中间态的 Enter/Esc 是选候选词/取消候选，不是提交/放弃编辑：
        // 不转发给网格键盘漏斗（AG Grid 运行时无 isComposing 检查，源码取证）。
        if (event.nativeEvent.isComposing) return;
        gridKeyDown(event.nativeEvent);
      }}
    />
  );
};

/** 单元格展示：单选 pill / 勾选 / 文本。 */
function CellContent({ column, value, readOnly }: { column: BitableColumn; value: BitableCellValue; readOnly?: boolean }) {
  if (column.type === "select") {
    const option = (column.options ?? []).find((opt) => opt.id === value);
    if (!option) return <span className="text-[var(--text-tertiary)]" />;
    const palette = optionPalette(option.color);
    return (
      <span className="library-bitable-select-pill" style={{ background: palette.bg, color: palette.fg }}>
        {option.label}
      </span>
    );
  }
  if (column.type === "checkbox") {
    return (
      <input
        type="checkbox"
        className="library-bitable-checkbox"
        checked={Boolean(value)}
        disabled={readOnly}
        onChange={() => {
          /* 点击切换由 onCellClicked 承接（免编辑器列不进网格编辑协议） */
        }}
      />
    );
  }
  const text = value === null || value === undefined ? "" : String(value);
  return <span className="block truncate">{text}</span>;
}

/** 列头：类型图标 + 名称（点击排序）+ 菜单点（完全替换默认头组件）。 */
function HeaderCellContent({
  column,
  hasMenu,
  isSorted,
  sortDir,
  onSort,
  onMenu,
}: {
  column: BitableColumn;
  hasMenu: boolean;
  isSorted?: boolean;
  sortDir?: "asc" | "desc";
  onSort: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  return (
    <div className="flex h-full w-full items-center gap-1.5 overflow-hidden">
      <span className="shrink-0 text-[10px] opacity-60">{COLUMN_TYPE_ICONS[column.type]}</span>
      <button
        type="button"
        className="flex-1 truncate bg-transparent text-left text-[12px] font-medium text-[var(--text)]"
        onClick={onSort}
        title="点击排序"
      >
        {column.name}
        {isSorted ? <span className="ml-1 text-[var(--primary)]">{sortDir === "asc" ? "↑" : "↓"}</span> : null}
      </button>
      {hasMenu ? (
        <button
          type="button"
          className="shrink-0 rounded p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--nav-item-hover-bg)]"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            onMenu(rect.left, rect.bottom);
          }}
          title="列菜单"
        >
          ⋯
        </button>
      ) : null}
    </div>
  );
}

/**
 * 多维表格表格视图（AG Grid Community DOM 底座）：
 * - 受控编辑（readOnlyEdit + onCellEditRequest）：网格永不改数据，onUpdateCell 是唯一写入口；
 * - 键盘语义 = AG Grid 原生即飞书（打印键替换 / Enter・F2・双击追加 / Backspace 直删 / Esc 放弃），
 *   详见 BitableCellEditor 注释与 v37 运行时源码取证；
 * - 分组 = 数据层组头行 + isFullWidthRow 全宽渲染（社区版方案）。
 */
export function LibraryBitableAgGrid({
  doc,
  rows,
  columns,
  dark,
  readOnly = false,
  groupByColumn,
  collapsedGroupKeys,
  onToggleGroupCollapse,
  onUpdateCell,
  onAppendRow,
  onHeaderSort,
  onHeaderMenu,
  onDeleteRows,
  onRowAction,
}: BitableGridProps) {
  // 行右键菜单 state：官方 contextMenuItems 通道在 v37 属企业版 ContextMenu 模块
  // （ENTERPRISE_MODULE_NAMES 取证，AllCommunityModule 不含；注册即错误 #200），
  // 社区版被迫自造 fixed 定位菜单（定位/边界/Escape/外点关闭自担）。
  const [rowMenu, setRowMenu] = useState<{ rowId: string; x: number; y: number } | null>(null);
  const theme = useMemo(() => buildTheme(dark), [dark]);
  const sort = doc.view?.sort;
  // 兜底空集必须稳定引用：内联 new Set 会让 displayRows 的 useMemo 每次渲染失效，
  // App 层无关重渲染穿透成整表 rowData 换引用（多写者共享 props 的引用纪律）。
  const EMPTY_SET = useMemo(() => new Set<string>(), []);
  const collapsed = collapsedGroupKeys ?? EMPTY_SET;
  const sortColumn = sort ? columns.find((col) => col.id === sort.columnId) ?? null : null;

  /**
   * 回调 ref 中转（侧栏 memo 同款标准模式）：上游回调（onHeaderSort 等）即使每次渲染
   * 换引用（LibraryView 的内联 noop 经 commitDoc 链传导），colDefs 的 useMemo deps 也保持
   * 恒定——AG Grid 对 colDef 身份变化做全列重建（行 DOM 销毁重建，hover class 闪断），
   * 这是「悬浮某行选中态一直闪」的根因，必须在 Grid 侧结构免疫而非要求上游守纪律。
   */
  const callbacksRef = useRef({ onHeaderSort, onHeaderMenu, onToggleGroupCollapse, onUpdateCell, onDeleteRows, onRowAction, onAppendRow });
  callbacksRef.current = { onHeaderSort, onHeaderMenu, onToggleGroupCollapse, onUpdateCell, onDeleteRows, onRowAction, onAppendRow };

  // 自造行菜单的 Escape 关闭（官方菜单通道被企业版付费墙挡住，见 rowMenu 注释）。
  useEffect(() => {
    if (!rowMenu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRowMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rowMenu]);

  /** 展示行序列：按分组列排序使同组行相邻，再展开为「组头行 + 数据行」序列（折叠组藏数据行）。 */
  const displayRows = useMemo<GridRow[]>(() => {
    if (!groupByColumn) {
      return rows.map((row): GridDataRow => ({ kind: "row", id: row.id, row }));
    }
    const key = (row: BitableRow) => String(row.cells[groupByColumn.id] ?? "");
    const sorted = [...rows].sort((a, b) => key(a).localeCompare(key(b), "zh-Hans-CN"));
    const headers = new Map<string, GridHeaderRow>();
    const out: GridRow[] = [];
    for (const row of sorted) {
      const raw = row.cells[groupByColumn.id];
      const groupKey = raw === null || raw === undefined || raw === "" ? "__empty__" : String(raw);
      let header = headers.get(groupKey);
      if (!header) {
        const option = groupByColumn.options?.find((opt) => opt.id === groupKey);
        header = {
          kind: "header",
          id: `h:${groupKey}`,
          groupKey,
          label: groupKey === "__empty__" ? "未设置" : option?.label ?? groupKey,
          option,
          count: 0,
          isCollapsed: collapsed.has(groupKey),
          aggSummary: "",
        };
        headers.set(groupKey, header);
        out.push(header);
      }
      header.count += 1;
      if (!collapsed.has(groupKey)) {
        out.push({ kind: "row", id: row.id, row });
      }
    }
    // 组内聚合摘要：对数字/勾选列求和（数据层算好，渲染器纯展示）。
    if (headers.size > 0) {
      const groupRowsByKey = new Map<string, BitableRow[]>();
      for (const row of sorted) {
        const raw = row.cells[groupByColumn.id];
        const groupKey = raw === null || raw === undefined || raw === "" ? "__empty__" : String(raw);
        const bucket = groupRowsByKey.get(groupKey);
        if (bucket) bucket.push(row);
        else groupRowsByKey.set(groupKey, [row]);
      }
      for (const col of columns) {
        if (col.type !== "number" && col.type !== "checkbox") continue;
        for (const [groupKey, header] of headers) {
          const bucket = groupRowsByKey.get(groupKey);
          if (!bucket) continue;
          const summary = aggregateBitableColumn(bucket, col);
          if (summary) header.aggSummary = header.aggSummary ? `${header.aggSummary} · ${summary}` : summary;
        }
      }
    }
    return out;
  }, [rows, groupByColumn, collapsed, columns]);

  const columnById = useMemo(() => new Map(columns.map((col) => [col.id, col])), [columns]);

  const colDefs = useMemo<ColDef<GridRow>[]>(
    () =>
      columns.map((col, index) => ({
        colId: col.id,
        headerName: col.name,
        minWidth: index === 0 ? 160 : 96,
        width: col.type === "checkbox" ? 104 : undefined,
        resizable: !readOnly,
        sortable: false,
        headerComponent: HeaderCellContent,
        headerComponentParams: {
          column: col,
          hasMenu: !readOnly,
          isSorted: sort?.columnId === col.id,
          sortDir: sort?.direction,
          // 回调经 callbacksRef 中转（恒定引用）：此处若直接闭包上游 props，
          // 上游每次渲染换引用都会让 colDefs 重建 → AG Grid 全列重建 → 行 DOM 重建 → hover 闪断。
          onSort: () => callbacksRef.current.onHeaderSort(col.id),
          onMenu: (x: number, y: number) => callbacksRef.current.onHeaderMenu(col.id, x, y),
        },
        valueGetter: (params) => {
          const data = params.data;
          if (!data || data.kind !== "row") return null;
          return data.row.cells[col.id] ?? null;
        },
        editable: (params) => !readOnly && params.data?.kind === "row" && col.type !== "checkbox" && col.type !== "select",
        cellEditor: BitableCellEditor,
        cellEditorParams: { column: col },
        cellRenderer: (params: { data?: GridRow }) => {
          const data = params.data;
          if (!data || data.kind !== "row") return null;
          return <CellContent column={col} value={data.row.cells[col.id] ?? null} readOnly={readOnly} />;
        },
      })),
    // 回调已入 ref，不进 deps：colDefs 身份只随数据/视图签名变化（防全列重建）。
    [columns, readOnly, sort]
  );

  /** 受控编辑落库：编辑器提交（source=edit）与 Backspace/Delete 直删（cellClear）统一映射到 onUpdateCell。 */
  const onCellEditRequest = useCallback(
    (event: CellEditRequestEvent<GridRow, BitableCellValue>) => {
      const data = event.data;
      if (!data || data.kind !== "row" || readOnly) return;
      callbacksRef.current.onUpdateCell(data.row.id, event.column.getColId(), event.newValue ?? null);
    },
    [readOnly]
  );

  const onCellClicked = useCallback(
    (event: CellClickedEvent<GridRow>) => {
      const data = event.data;
      if (!data || data.kind !== "row" || readOnly) return;
      const colId = event.column.getColId();
      const col = columnById.get(colId);
      if (col?.type === "checkbox") {
        callbacksRef.current.onUpdateCell(data.row.id, col.id, !data.row.cells[col.id]);
      }
    },
    // onUpdateCell 经 ref 中转；columnById 只随 columns 变化——回调身份全程恒定。
    [columnById, readOnly]
  );

  const onCellContextMenu = useCallback(
    (event: CellContextMenuEvent<GridRow>) => {
      const data = event.data;
      if (!data || data.kind !== "row") return;
      const mouse = event.event as MouseEvent | null | undefined;
      if (!mouse) return;
      mouse.preventDefault();
      setRowMenu({ rowId: data.row.id, x: mouse.clientX, y: mouse.clientY });
    },
    []
  );

  const getRowId = useCallback((params: { data: GridRow }) => params.data.id, []);
  const isFullWidthRow = useCallback((params: { rowNode: { data?: GridRow } }) => isHeaderRow(params.rowNode.data), []);
  const getRowStyle = useCallback(
    (params: { data?: GridRow }) => (isHeaderRow(params.data) ? { background: "transparent" } : undefined),
    []
  );
  // 组头折叠经 ref 中转 + useCallback 恒定引用；params 对象同样 memo 化——
  // 每渲染新对象会让 AG Grid 走行刷新路径（编辑态下放大成整表 DOM 重建，探针实证）。
  const onGroupToggle = useCallback((groupKey: string) => callbacksRef.current.onToggleGroupCollapse?.(groupKey), []);
  const fullWidthParams = useMemo(() => ({ onToggle: onGroupToggle }), [onGroupToggle]);
  // 空态（无行且未过滤）与过滤空态分开呈现：空态给「新增记录」入口（迁移 RDG 时丢失的加行入口）。
  const isEmpty = displayRows.length === 0;
  const isEmptyByFilter = isEmpty && !!sortColumn;
  const onAddRow = useCallback(() => callbacksRef.current.onAppendRow(), []);
  const noRowsParams = useMemo(() => ({ onAddRow, filtered: isEmptyByFilter }), [onAddRow, isEmptyByFilter]);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-lenis-prevent>
      <AgGridReact<GridRow>
        className={cn("library-bitable-ag", "min-h-0 w-full flex-1")}
        theme={theme}
        columnDefs={colDefs}
        rowData={displayRows}
        getRowId={getRowId}
        readOnlyEdit
        singleClickEdit={false}
        headerHeight={36}
        rowHeight={32}
        isFullWidthRow={isFullWidthRow}
        fullWidthCellRenderer={GroupHeaderRenderer}
        fullWidthCellRendererParams={fullWidthParams}
        getRowStyle={getRowStyle}
        onCellEditRequest={onCellEditRequest}
        onCellClicked={onCellClicked}
        onCellContextMenu={onCellContextMenu}
        // 空态走官方 noRowsOverlayComponent 通道（真 React 组件，params 变更自动刷新），
        // 不再用外层视图+suppress/hideOverlay 补丁压内置 overlay。
        noRowsOverlayComponent={NoRowsOverlay}
        noRowsOverlayComponentParams={noRowsParams}
        defaultColDef={DEFAULT_COL_DEF}
      />

      {/* 行右键菜单：官方 contextMenuItems 在 v37 属企业版 ContextMenu 模块（ENTERPRISE_MODULE_NAMES
          取证，AllCommunity 不含→错误 #200），社区版被迫自造。它是行展开/插入/副本/删除的唯一功能入口，
          自造的只是实现层（fixed 定位+遮罩+Escape），不是多余 UI。 */}
      {rowMenu ? (
        <>
          <div className="fixed inset-0 z-[70]" onMouseDown={() => setRowMenu(null)} />
          <div
            className="library-bitable-row-menu fixed z-[71] w-48 overflow-hidden rounded-xl border border-[var(--chrome-line)] bg-[var(--bg)] p-1 shadow-xl"
            style={{
              left: Math.min(rowMenu.x, window.innerWidth - 200),
              top: Math.min(rowMenu.y, window.innerHeight - 220),
            }}
            role="menu"
          >
            {(
              [
                { id: "expand" as const, label: "展开这一行", icon: Maximize2 },
                { id: "insertAbove" as const, label: "在上方插入一行", icon: ArrowUpToLine },
                { id: "insertBelow" as const, label: "在下方插入一行", icon: ArrowDownToLine },
                { id: "duplicate" as const, label: "创建副本", icon: CopyPlus },
                { id: "delete" as const, label: "删除这一行", icon: Trash2, danger: true },
              ] as const
            ).map((item, index) => (
              <div key={item.id}>
                {index === 1 ? <div className="my-1 border-t border-[var(--chrome-line)]" /> : null}
                <button
                  type="button"
                  role="menuitem"
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-[var(--nav-item-hover-bg)]",
                    "danger" in item && item.danger ? "text-[var(--danger)]" : "text-[var(--text)]"
                  )}
                  onClick={() => {
                    if ("danger" in item && item.danger) onDeleteRows([rowMenu.rowId]);
                    else onRowAction?.(item.id, rowMenu.rowId);
                    setRowMenu(null);
                  }}
                >
                  <item.icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                  <span className="flex-1">{item.label}</span>
                </button>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
