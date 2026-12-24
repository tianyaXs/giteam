/** `.gtable` 多维表格纯数据模型：解析、筛选、排序、分组与汇总（磁盘 JSON 为唯一真相）。 */

export type BitableOption = { id: string; label: string; color: string };
export type BitableColumnType = "text" | "number" | "select" | "date" | "checkbox";
export type BitableColumn = {
  id: string;
  name: string;
  type: BitableColumnType;
  options?: BitableOption[];
};
export type BitableCellValue = string | number | boolean | null;
export type BitableRow = { id: string; cells: Record<string, BitableCellValue> };

export type BitableFilterOp = "contains" | "equals" | "notEmpty" | "empty";
export type BitableFilter = {
  columnId: string;
  op: BitableFilterOp;
  value?: string;
};

export type BitableSort = {
  columnId: string;
  direction: "asc" | "desc";
};

export type BitableViewState = {
  mode?: "table" | "kanban";
  kanbanColumnId?: string;
  groupByColumnId?: string;
  hiddenColumnIds?: string[];
  filter?: BitableFilter | null;
  sort?: BitableSort | null;
};

export type BitableDoc = {
  schemaVersion: number;
  name?: string;
  columns: BitableColumn[];
  rows: BitableRow[];
  view?: BitableViewState;
};

export function parseBitableDoc(raw: string): BitableDoc {
  const parsed = JSON.parse(raw) as Partial<BitableDoc>;
  if (!Array.isArray(parsed.columns) || parsed.columns.length === 0) {
    throw new Error("invalid table schema");
  }
  const columns = parsed.columns;
  return {
    schemaVersion: parsed.schemaVersion ?? 1,
    name: parsed.name,
    columns,
    rows: Array.isArray(parsed.rows) ? parsed.rows : [],
    view: parsed.view || {
      mode: "table",
      kanbanColumnId: columns.find((col) => col.type === "select")?.id,
    },
  };
}

/** 单元格展示文本（单选 id → 选项 label；勾选 → 是/否；空值 → ""）。 */
export function formatBitableCell(column: BitableColumn, value: BitableCellValue | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  if (column.type === "select") {
    return column.options?.find((option) => option.id === value)?.label ?? String(value);
  }
  if (column.type === "checkbox") return value ? "是" : "否";
  return String(value);
}

export function matchesBitableFilter(column: BitableColumn, value: BitableCellValue | undefined, filter: BitableFilter): boolean {
  const text = formatBitableCell(column, value).toLowerCase();
  if (filter.op === "empty") return text === "";
  if (filter.op === "notEmpty") return text !== "";
  const needle = (filter.value ?? "").trim().toLowerCase();
  if (!needle) return true;
  if (filter.op === "equals") {
    if (column.type === "number") return Number(value) === Number(needle);
    return text === needle;
  }
  return text.includes(needle);
}

/** 比较两个单元格：空值恒排最后；数字按数值、日期按时间戳、其余按中文本地化字符串。 */
export function compareBitableCells(column: BitableColumn, a: BitableCellValue | undefined, b: BitableCellValue | undefined): number {
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  return compareNonEmptyBitableCells(column, a, b);
}

function compareNonEmptyBitableCells(column: BitableColumn, a: BitableCellValue, b: BitableCellValue): number {
  if (column.type === "number") return Number(a) - Number(b);
  if (column.type === "date") return new Date(String(a)).getTime() - new Date(String(b)).getTime();
  if (column.type === "checkbox") return Number(Boolean(a)) - Number(Boolean(b));
  return formatBitableCell(column, a).localeCompare(formatBitableCell(column, b), "zh-Hans-CN", { numeric: true });
}

export function applyBitableView(rows: BitableRow[], columns: BitableColumn[], view?: BitableViewState): BitableRow[] {
  const filterColumn = view?.filter ? columns.find((col) => col.id === view.filter!.columnId) : undefined;
  const filtered = view?.filter && filterColumn
    ? rows.filter((row) => matchesBitableFilter(filterColumn, row.cells[filterColumn.id], view.filter!))
    : rows;
  const sortColumn = view?.sort ? columns.find((col) => col.id === view.sort!.columnId) : undefined;
  if (!sortColumn || !view?.sort) return filtered;
  const direction = view.sort.direction === "desc" ? -1 : 1;
  return [...filtered].sort((a, b) => {
    const va = a.cells[sortColumn.id];
    const vb = b.cells[sortColumn.id];
    const aEmpty = va === null || va === undefined || va === "";
    const bEmpty = vb === null || vb === undefined || vb === "";
    // 空值恒排最后（不随升降序翻转）。
    if (aEmpty || bEmpty) return compareBitableCells(sortColumn, va, vb);
    return direction * compareNonEmptyBitableCells(sortColumn, va as BitableCellValue, vb as BitableCellValue);
  });
}

export function visibleBitableColumns(columns: BitableColumn[], view?: BitableViewState): BitableColumn[] {
  const hidden = new Set(view?.hiddenColumnIds ?? []);
  const visible = columns.filter((col) => !hidden.has(col.id));
  return visible.length > 0 ? visible : columns.slice(0, 1);
}

export type BitableGroup = {
  key: string;
  label: string;
  option?: BitableOption;
  rows: BitableRow[];
};

/** 表格分组：按单选/文本列分组，未填值归入「未设置」组（无分组列时返回单组）。 */
export function groupBitableRows(rows: BitableRow[], column: BitableColumn | null): BitableGroup[] {
  if (!column) return [{ key: "__all__", label: "全部", rows }];
  const groups: BitableGroup[] = [];
  const byKey = new Map<string, BitableGroup>();
  if (column.type === "select") {
    for (const option of column.options ?? []) {
      const group: BitableGroup = { key: option.id, label: option.label, option, rows: [] };
      byKey.set(option.id, group);
      groups.push(group);
    }
  }
  for (const row of rows) {
    const raw = row.cells[column.id];
    const key = raw === null || raw === undefined || raw === "" ? "__empty__" : String(raw);
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        label: key === "__empty__" ? "未设置" : formatBitableCell(column, raw) || "未设置",
        rows: [],
      };
      byKey.set(key, group);
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups.filter((group) => group.rows.length > 0 || (column.type === "select" && group.key !== "__empty__"));
}

/** 组内聚合摘要（组头行展示）：数字列=和，勾选列=已选数；空组返回 ""。 */
export function aggregateBitableColumn(rows: BitableRow[], column: BitableColumn): string {
  if (rows.length === 0) return "";
  if (column.type === "number") {
    let sum = 0;
    let count = 0;
    for (const row of rows) {
      const value = row.cells[column.id];
      if (typeof value === "number" && Number.isFinite(value)) {
        sum += value;
        count += 1;
      }
    }
    if (count === 0) return "";
    return `${column.name} Σ${Number(sum.toFixed(4))}`;
  }
  if (column.type === "checkbox") {
    const checked = rows.filter((row) => Boolean(row.cells[column.id])).length;
    return checked > 0 ? `${column.name} ✓${checked}` : "";
  }
  return "";
}

/** 数值列汇总（底栏计数/求和/平均值）。 */
export function summarizeBitableColumn(rows: BitableRow[], column: BitableColumn): string {
  if (column.type === "number") {
    const nums = rows
      .map((row) => row.cells[column.id])
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    if (nums.length === 0) return "0";
    const sum = nums.reduce((acc, n) => acc + n, 0);
    return `${nums.length} 项 · 和 ${Number(sum.toFixed(4))} · 均 ${Number((sum / nums.length).toFixed(2))}`;
  }
  if (column.type === "checkbox") {
    return `${rows.filter((row) => Boolean(row.cells[column.id])).length} 已选`;
  }
  const filled = rows.filter((row) => formatBitableCell(column, row.cells[column.id]) !== "").length;
  return `${filled}`;
}
