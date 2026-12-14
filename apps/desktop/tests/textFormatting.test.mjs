import assert from "node:assert/strict";
import test from "node:test";

import { formatRelativeTime } from "../src/lib/textFormatting.ts";

test("past timestamps keep existing units", () => {
  const now = Date.now();
  assert.equal(formatRelativeTime(now - 30_000), "now");
  assert.equal(formatRelativeTime(now - 5 * 60_000), "5m");
  assert.equal(formatRelativeTime(now - 3 * 3_600_000), "3h");
  assert.equal(formatRelativeTime(now - 2 * 86_400_000), "2d");
});

test("future timestamps render countdown with 后", () => {
  const now = Date.now();
  assert.equal(formatRelativeTime(now + 30_000), "即将");
  assert.equal(formatRelativeTime(now + 5 * 60_000), "5m 后");
  assert.equal(formatRelativeTime(now + 3 * 3_600_000), "3h 后");
  assert.equal(formatRelativeTime(now + 2 * 86_400_000), "2d 后");
});
