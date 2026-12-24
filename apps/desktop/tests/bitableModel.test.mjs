import assert from "node:assert/strict";
import test from "node:test";

import {
  aggregateBitableColumn,
  applyBitableView,
  compareBitableCells,
  formatBitableCell,
  groupBitableRows,
  parseBitableDoc,
  summarizeBitableColumn,
  visibleBitableColumns
} from "../src/lib/bitableModel.ts";

const columns = [
  { id: "title", name: "标题", type: "text" },
  {
    id: "status",
    name: "状态",
    type: "select",
    options: [
      { id: "todo", label: "待办", color: "gray" },
      { id: "done", label: "已完成", color: "green" }
    ]
  },
  { id: "count", name: "数量", type: "number" },
  { id: "due", name: "截止日期", type: "date" }
];

const rows = [
  { id: "r1", cells: { title: "写方案", status: "todo", count: 3, due: "2026-12-20" } },
  { id: "r2", cells: { title: "评审", status: "done", count: 10, due: "2026-12-18" } },
  { id: "r3", cells: { title: "发布", status: null, count: null, due: null } }
];

const rawDoc = JSON.stringify({ schemaVersion: 1, name: "任务", columns, rows });

test("parseBitableDoc defaults kanban column to first select column", () => {
  const doc = parseBitableDoc(rawDoc);
  assert.equal(doc.view.kanbanColumnId, "status");
  assert.equal(doc.rows.length, 3);
});

test("formatBitableCell resolves select option label instead of raw id", () => {
  assert.equal(formatBitableCell(columns[1], "todo"), "待办");
  assert.equal(formatBitableCell(columns[1], null), "");
});

test("filter matches select by option label and number by value", () => {
  const byLabel = applyBitableView(rows, columns, { filter: { columnId: "status", op: "equals", value: "待办" } });
  assert.deepEqual(byLabel.map((r) => r.id), ["r1"]);

  const byNum = applyBitableView(rows, columns, { filter: { columnId: "count", op: "equals", value: "10" } });
  assert.deepEqual(byNum.map((r) => r.id), ["r2"]);

  const nonEmpty = applyBitableView(rows, columns, { filter: { columnId: "due", op: "notEmpty" } });
  assert.deepEqual(nonEmpty.map((r) => r.id), ["r1", "r2"]);
});

test("numeric sort keeps empty cells last in both directions", () => {
  const asc = applyBitableView(rows, columns, { sort: { columnId: "count", direction: "asc" } });
  assert.deepEqual(asc.map((r) => r.id), ["r1", "r2", "r3"]);

  const desc = applyBitableView(rows, columns, { sort: { columnId: "count", direction: "desc" } });
  assert.deepEqual(desc.map((r) => r.id), ["r2", "r1", "r3"]);
});

test("compareBitableCells compares dates chronologically", () => {
  assert.ok(compareBitableCells(columns[3], "2026-12-18", "2026-12-20") < 0);
});

test("visibleBitableColumns never hides every column", () => {
  const visible = visibleBitableColumns(columns, { hiddenColumnIds: ["title", "status", "count", "due"] });
  assert.equal(visible.length, 1);
  assert.deepEqual(
    visibleBitableColumns(columns, { hiddenColumnIds: ["count"] }).map((c) => c.id),
    ["title", "status", "due"]
  );
});

test("groupBitableRows groups by select options plus 未设置 bucket", () => {
  const groups = groupBitableRows(rows, columns[1]);
  assert.deepEqual(groups.map((g) => [g.key, g.rows.length]), [["todo", 1], ["done", 1], ["__empty__", 1]]);
});

test("summarizeBitableColumn computes count, sum and average", () => {
  assert.equal(summarizeBitableColumn(rows, columns[2]), "2 项 · 和 13 · 均 6.5");
  assert.equal(summarizeBitableColumn(rows, columns[0]), "3");
});

test("aggregateBitableColumn sums numbers per group for AG Grid headers", () => {
  const grouped = groupBitableRows(rows, columns[1]);
  const todo = grouped.find((g) => g.key === "todo");
  assert.equal(aggregateBitableColumn(todo.rows, columns[2]), "数量 Σ3");
  const empty = grouped.find((g) => g.key === "__empty__");
  assert.equal(aggregateBitableColumn(empty.rows, columns[2]), "");
});

test("aggregateBitableColumn counts checked boxes and skips non-numeric columns", () => {
  const checkboxColumn = { id: "ok", name: "验收", type: "checkbox" };
  const checkRows = [
    { id: "a", cells: { ok: true } },
    { id: "b", cells: { ok: false } },
    { id: "c", cells: { ok: true } }
  ];
  assert.equal(aggregateBitableColumn(checkRows, checkboxColumn), "验收 ✓2");
  assert.equal(aggregateBitableColumn(rows, columns[0]), "");
});
