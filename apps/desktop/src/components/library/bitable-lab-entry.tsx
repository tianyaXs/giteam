import { useEffect, useMemo, useState } from "react";
// 与生产 main.tsx 同序：shadcn(theme/base/utilities 层) → index(tokens…library)
import "../../styles/shadcn.css";
import "../../styles/index.css";
import { LibraryBitableAgGrid, type BitableRowMenuAction } from "./LibraryBitableAgGrid";
import { LibraryBitableEditor } from "./LibraryBitableEditor";
import type { BitableDoc, BitableRow } from "../../lib/bitableModel";

const LAB_DOC: BitableDoc = {
  schemaVersion: 1,
  name: "Bitable 样式验证",
  columns: [
    { id: "c1", name: "标题", type: "text" },
    { id: "c2", name: "状态", type: "select", options: [
      { id: "o1", label: "待办", color: "gray" },
      { id: "o2", label: "进行中", color: "blue" },
      { id: "o3", label: "已完成", color: "green" },
      { id: "o4", label: "阻塞", color: "red" },
    ] },
    { id: "c3", name: "负责人", type: "text" },
    { id: "c4", name: "工时", type: "number" },
    { id: "c5", name: "截止", type: "date" },
    { id: "c6", name: "验收", type: "checkbox" },
  ],
  rows: [
    { id: "r1", cells: { c1: "AG Grid 迁移收尾", c2: "o2", c3: "张岚", c4: 6.5, c5: "2026-12-20", c6: false } },
    { id: "r2", cells: { c1: "看板视图拖拽", c2: "o1", c3: "陈默", c4: 3, c5: "2026-12-24", c6: false } },
    { id: "r3", cells: { c1: "筛选/排序回归", c2: "o3", c3: "张岚", c4: 2, c5: "2026-12-12", c6: true } },
    { id: "r4", cells: { c1: "详情侧栏联动", c2: "o4", c3: "", c4: null, c5: null, c6: false } },
    { id: "r5", cells: { c1: "", c2: null, c3: "", c4: null, c5: null, c6: false } },
  ],
  view: { mode: "table" },
};

const initialRows = LAB_DOC.rows;

export function BitableLabApp() {
  const [rows, setRows] = useState<BitableRow[]>(initialRows);
  const [grouped, setGrouped] = useState(false);
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(() => new Set());
  // 真机复现：App 层周期性重渲染（agent 流式/轮询）穿透到 Grid。勾选后每 800ms 空转一次父级 state。
  const [churn, setChurn] = useState(false);
  const [, bump] = useState(0);
  useEffect(() => {
    if (!churn) return;
    const timer = window.setInterval(() => bump((n) => n + 1), 800);
    return () => window.clearInterval(timer);
  }, [churn]);
  const dark = true;

  const logRef = useMemo(() => ({ current: [] as string[] }), []);
  // 完整 Editor 模式：复现列头菜单→改名→Enter 链路（真机「回车弹右侧栏」需要 Editor 全栈）。
  // invoke（写盘/rename）在纯浏览器不可用：自动保存失败只影响落盘，Enter 复现不依赖它。
  const [mode, setMode] = useState<"grid" | "editor">("grid");
  const labDoc = useMemo<BitableDoc>(() => ({ ...LAB_DOC, rows }), [rows]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg)", color: "var(--text)" }}>
      <div style={{ padding: "10px 14px", fontSize: 12, opacity: 0.8, display: "flex", gap: 12 }}>
        <span>Bitable lab — 点击单元格进入编辑 / 回车提交 / Esc 取消；右键行菜单；拖列宽</span>
        <label style={{ marginLeft: "auto", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={mode === "editor"}
            onChange={(e) => setMode(e.target.checked ? "editor" : "grid")}
          />
          {" "}完整 Editor
        </label>
        <label style={{ marginLeft: "auto", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={grouped}
            onChange={(e) => {
              setGrouped(e.target.checked);
              setCollapsedKeys(new Set());
            }}
          />
          {" "}按「状态」分组
        </label>
        <label style={{ cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={churn}
            onChange={(e) => setChurn(e.target.checked)}
          />
          {" "}模拟 App 重渲染
        </label>
      </div>
      <div style={{ flex: 1, minHeight: 0, padding: "0 14px 14px", display: "flex", flexDirection: "column" }}>
        {mode === "editor" ? (
          <LibraryBitableEditor
            path="lab/验证.gtable"
            content={JSON.stringify(labDoc, null, 2)}
            onClose={() => setMode("grid")}
          />
        ) : (
        <LibraryBitableAgGrid
          doc={{ ...LAB_DOC, rows }}
          rows={rows}
          columns={LAB_DOC.columns}
          dark={dark}
          groupByColumn={grouped ? (LAB_DOC.columns.find((c) => c.id === "c2") ?? null) : null}
          collapsedGroupKeys={collapsedKeys}
          onToggleGroupCollapse={(groupKey) => {
            setCollapsedKeys((prev) => {
              const next = new Set(prev);
              if (next.has(groupKey)) next.delete(groupKey);
              else next.add(groupKey);
              return next;
            });
          }}
          onUpdateCell={(rowId, columnId, value) => {
            logRef.current.push(`update ${rowId}.${columnId} = ${String(value)}`);
            setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [columnId]: value } } : r)));
          }}
          onAppendRow={() => {
            const id = `r${Date.now()}`;
            logRef.current.push(`append ${id}`);
            setRows((prev) => [...prev, { id, cells: {} }]);
          }}
          onHeaderSort={(columnId) => logRef.current.push(`sort ${columnId}`)}
          onHeaderMenu={(columnId, x, y) => logRef.current.push(`menu ${columnId} @${x},${y}`)}
          onDeleteRows={(ids) => {
            logRef.current.push(`delete ${ids.join(",")}`);
            setRows((prev) => prev.filter((r) => !ids.includes(r.id)));
          }}
          onRowAction={(action: BitableRowMenuAction, rowId) => logRef.current.push(`rowAction ${action} ${rowId}`)}
        />
        )}
      </div>
    </div>
  );
}
