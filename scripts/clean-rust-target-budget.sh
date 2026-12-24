#!/usr/bin/env bash
# 磁盘预算守护：当 cargo target 目录超过阈值且没有编译在跑时清理它。
#
# 背景：cargo 1.100 的新 build-dir 布局会把 rlib/rmeta 放进
# <target>/<profile>/build/<crate>/<hash>/out/，每次 rustc 参数/feature/工具链变化
# 都会生成新 hash 且不回收旧 hash，单日可堆积 30GB+。cargo 官方的 target gc
# （-Z gc / PR #16929）尚未合并，cargo-sweep 也不认新布局，因此只能按总量兜底。
#
# launchd (cn.giteam.rust-target-budget) 每 15 分钟调用 ~/.local/bin/ 下的副本；
# macOS TCC 禁止 launchd 执行 ~/Documents 下的文件，因此副本通过 GITEAM_ROOT
# 环境变量指向仓库根目录。
#
# 用法：
#   GITEAM_ROOT=/path/to/repo scripts/clean-rust-target-budget.sh [--dry-run]
#   MAX_GB=20 IDLE_MIN=30 scripts/clean-rust-target-budget.sh
set -euo pipefail

ROOT="${GITEAM_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
MAX_GB="${MAX_GB:-12}"
IDLE_MIN="${IDLE_MIN:-10}"
EMERGENCY_FREE_GB="${EMERGENCY_FREE_GB:-10}"
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

log() { printf '%s %s\n' "$(date '+%F %T')" "$*"; }

free_kb=$(df -k / | awk 'NR==2 {print $4}')
emergency=0
[ "$free_kb" -lt $((EMERGENCY_FREE_GB * 1024 * 1024)) ] && emergency=1
budget_kb=$((MAX_GB * 1024 * 1024))

TARGETS=(
  "$ROOT/crates/giteam-core/target"
  "$ROOT/apps/desktop/src-tauri/target"
  "$ROOT/apps/cli/target"
)

active_builds=$(pgrep -fl '(^|/)(rustc|cargo)( |$)' 2>/dev/null || true)

for target in "${TARGETS[@]}"; do
  # CACHEDIR.TAG 缺失 = cargo 未认领该目录（或历史 target 早于该机制）；只要求目录
  # 是 cargo 布局（含 .rustc_info.json）即照管，避免历史目录被永久静默跳过。
  if [ ! -f "$target/CACHEDIR.TAG" ] && [ ! -f "$target/.rustc_info.json" ]; then
    continue
  fi
  size_kb=$(du -sk "$target" | cut -f1)
  threshold_kb=$budget_kb
  [ "$emergency" -eq 1 ] && threshold_kb=$((8 * 1024 * 1024))
  [ "$size_kb" -ge "$threshold_kb" ] || continue

  if printf '%s' "$active_builds" | grep -qF "$ROOT"; then
    log "[skip] $target: cargo/rustc running"
    continue
  fi

  recent_min=$IDLE_MIN
  [ "$emergency" -eq 1 ] && recent_min=1
  if [ "$(find "$target" -type f -newermt "-${recent_min} minutes" -print -quit 2>/dev/null | wc -l | tr -d ' ')" != "0" ]; then
    log "[skip] $target: written within ${recent_min}min"
    continue
  fi

  desc="$((size_kb / 1048576))GB, free $((free_kb / 1048576))GB"
  [ "$emergency" -eq 1 ] && desc="$desc, emergency"
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[dry-run] would clean $target ($desc)"
  else
    log "[clean] $target ($desc)"
    cargo clean --target-dir "$target" >/dev/null 2>&1 || find "$target" -mindepth 1 -delete
    # 清理后重立 cargo 的缓存目录声明（cargo clean 会连同旧 tag 一并删除；
    # 内容与 cargo 实写一致，缺失只影响备份工具对目录的识别，不阻塞下次清理）。
    mkdir -p "$target" 2>/dev/null
    printf 'Signature: 8a477f597d28d172789f06886806bc55\n# This file is a cache directory tag created by cargo.\n# For information about cache directory tags see https://bford.info/cachedir/\n' > "$target/CACHEDIR.TAG" 2>/dev/null
  fi
done

log "free: $(df -h / | awk 'NR==2 {print $4}')"