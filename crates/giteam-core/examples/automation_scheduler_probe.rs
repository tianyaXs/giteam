//! 诊断 probe：沙箱 GITEAM_HOME 下启动 automation 调度线程，
//! 观察线程是否存活、tick 是否报错。仅供排查，不进生产路径。
//!
//! 运行：GITEAM_HOME=/tmp/giteam-probe-home cargo run --example automation_scheduler_probe

use std::time::Duration;

fn main() {
    let dir = std::path::PathBuf::from(
        std::env::var("GITEAM_PROBE_HOME").unwrap_or_else(|_| "/tmp/giteam-probe-home".into()),
    );
    std::fs::create_dir_all(&dir).expect("create probe home");
    std::env::set_var("GITEAM_HOME", &dir);
    std::env::set_var("HOME", "/tmp/giteam-probe-home-root");
    std::fs::create_dir_all("/tmp/giteam-probe-home-root").ok();

    println!("[probe] starting scheduler, home={}", dir.display());
    giteam_core::automation::start_scheduler(None);
    println!("[probe] scheduler start_scheduler() returned");

    for i in 1..=36 {
        std::thread::sleep(Duration::from_secs(5));
        println!("[probe] heartbeat {} ({}s)", i, i * 5);
    }
    println!("[probe] done");
}
