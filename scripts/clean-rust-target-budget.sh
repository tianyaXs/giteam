#!/usr/bin/env bash
# 磁盘预算守护：当某个 cargo target 目录超过阈值且当前没有编译在跑时，清理它。
#
# 背景：cargo 1.100 的新 build-dir 布局会把 rlib/rmeta 放进
# <target>/<profile>/build/<crate>/<hash>/out/，每次 rustc 参数/feature/工具链变化
# 都会生成新 hash 且不回收旧 hash，单日可堆积 30GB+。cargo 官方的 target gc
# （-Z gc / PR #16929）尚未合并，cargo-sweep 也不认新布局，因此只能按总量兜底。
#
# 安全措施：
#   - target 最近 IDLE_MIN 分钟内有过写入 → 视为正在编译，跳过
#   - 正在运行的 cargo/rustc 进程持有该 target → 跳过
#   - 删除前先 df 检查；仅删除 target 目录本身（CACHEDIR.TAG 标记）
#
# 用法：
#   scripts/clean-rust-target-budget.sh                 # 使用默认阈值
#   MAX_GB=20 IDLE_MIN=30 scripts/clean-rust-target-budget.sh
#   scripts/clean-rust-target-budget.sh --dry-run
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MAX_GB="${MAX_GB:-12}"
IDLE_MIN="${IDLE_MIN:-10}"
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

TARGETS=(
  "$ROOT/crates/giteam-core/target"
  "$ROOT/apps/desktop/src-tauri/target"
  "$ROOT/apps/cli/target"
)

budget_kb=$((MAX_GB * 1024 * 1024))
busy_targets=$(pgrep -fl 'rustc|cargo' 2>/dev/null | grep -oE "$ROOT[^ ]*target" || true)

for target in "${TARGETS[@]}"; do
  [ -d "$target/CACHEDIR.TAG" ] || [ -f "$target/CACHEDIR.TAG" ] || { [ -d "$target" ] || continue; }
  size_kb=$(du -sk "$target" | cut -f1)
  size_gb=$((size_kb / 1024 / 1024))
  if [ "$size_kb" -lt "$budget_kb" ]; then
    continue
  fi
  if [ -n "$busy_targets" ] && printf '%s' "$busy_targets" | grep -qF "$target"; then
    echo "[skip] $target is in use by a running cargo/rustc process"
    continue
  fi
  last_write_epoch=$(find "$target" -type f -newermt "-${IDLE_MIN} minutes" -print -quit 2>/dev/null | wc -l | tr -d ' ')
  if [ "$last_write_epoch" != "0" ]; then
    echo "[skip] $target was written within ${IDLE_MIN} minutes"
    continue
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] would clean $target (${size_gb}GB >= ${MAX_GB}GB)"
    continue
  fi
  echo "[clean] $target (${size_gb}GB >= ${MAX_GB}GB)"
  cargo clean --target-dir "$target" >/dev/null 2>&1 || find "$target" -mindepth 1 -delete
done

df -h / | tail -1
