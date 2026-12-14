fn main() {
    // 图标经 generate_context! 嵌进二进制（Dock/窗口默认图标），但 tauri-build 不观察
    // icons 目录——不声明则改图标不触发重编译，dev 重启也一直用旧图（2026-12-11 踩坑）。
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
