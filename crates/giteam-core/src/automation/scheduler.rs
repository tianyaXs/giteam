//! 进程内调度循环：定期 claim due tasks 并执行。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use super::notify::deliver_run_notification;
use super::runner::{execute_task, RunOutcome};
use super::store::with_store;
use super::types::{now_ms, RunTrigger};
use super::AutomationResult;

const DEFAULT_TICK: Duration = Duration::from_secs(20);

/// 通知回调：由 Desktop 注入系统通知。
pub type NotifyHook = Arc<dyn Fn(&str, &str) + Send + Sync>;

/// 错误落盘：eprintln 只进 dev 终端，打包版无终端可看——2026-12-14「17:49 任务
/// 到点未执行」排查时调度线程已死且死因零痕迹，正是只写 stderr 的后果。
/// 落盘约定与 ~/.giteam/ui-debug.log 同款：数据根下单文件，append 写。
/// 错误级才写，增长极慢，不做轮转。
fn log_line(msg: &str) {
    use std::io::Write;
    let path = super::store::default_db_path()
        .and_then(|p| p.parent().map(|d| d.join("automation-scheduler.log")));
    let Some(path) = path else { return };
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let _ = writeln!(f, "{ts} [automation] {msg}");
    }
    eprintln!("[automation] {msg}");
}

fn panic_msg(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "non-string panic payload".to_string()
    }
}

/// 启动后台调度（幂等：重复调用忽略）。
pub fn start_scheduler(notify: Option<NotifyHook>) {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    // 启动时校准 next_run
    let _ = with_store(|s| s.recalibrate_next_runs());

    let spawned = std::thread::Builder::new()
        .name("giteam-automation".into())
        .spawn(move || loop {
            // runtime 构建失败（暂态资源问题）：记录后重试，不放弃线程。
            let rt = match tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
            {
                Ok(rt) => rt,
                Err(err) => {
                    log_line(&format!("failed to build runtime: {err}; retry in 5s"));
                    std::thread::sleep(Duration::from_secs(5));
                    continue;
                }
            };
            log_line("scheduler loop started");
            // block_on 内任何 panic（store/runner/通知路径的 bug）都曾直接杀死
            // 线程，而 STARTED 永不重置 → 进程内调度永久瘫痪且零痕迹。捕获 →
            // 落盘 → 5s 后重建 runtime 继续。
            let round_notify = notify.clone();
            let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                rt.block_on(async move {
                    loop {
                        if let Err(err) = tick_once(round_notify.as_ref()).await {
                            log_line(&format!("tick error: {err}"));
                        }
                        tokio::time::sleep(DEFAULT_TICK).await;
                    }
                });
            }));
            drop(rt);
            if let Err(payload) = panicked {
                log_line(&format!("scheduler loop panicked: {}", panic_msg(payload)));
            }
            log_line("scheduler loop exited; restarting in 5s");
            std::thread::sleep(Duration::from_secs(5));
        });
    if let Err(err) = spawned {
        log_line(&format!("failed to spawn scheduler thread: {err}"));
    }
}

async fn tick_once(notify: Option<&NotifyHook>) -> AutomationResult<()> {
    let due = with_store(|s| s.claim_due_tasks(now_ms()))?;
    for task in due {
        match execute_task(task, RunTrigger::Schedule).await {
            Ok(outcome) => emit_notify(notify, &outcome),
            Err(err) => log_line(&format!("execute failed: {err}")),
        }
    }
    Ok(())
}

fn emit_notify(notify: Option<&NotifyHook>, outcome: &RunOutcome) {
    if let Some(err) = deliver_run_notification(outcome, notify) {
        log_line(&format!("notify delivery failed: {err}"));
    }
}

/// 手动立即运行（供 Tauri command）。
pub async fn run_now(task_id: &str) -> AutomationResult<RunOutcome> {
    let task = with_store(|s| {
        s.get_task(task_id)?
            .ok_or_else(|| super::AutomationError::NotFound(task_id.to_string()))
    })?;
    execute_task(task, RunTrigger::Manual).await
}
