// Windows 发行版用 WINDOWS 子系统，避免双击打开时多出一个会拖垮应用的 cmd 窗口；
// debug 仍保留控制台，方便看日志。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// generate_handler 命令元组加深后，部分 async command 的布局计算超出默认
// 查询深度（见 automation_run_now 报错），按编译器建议放宽。
#![recursion_limit = "256"]

mod commands;
mod os_overlay;
mod pet_window;
mod remote_repo;

use tauri::{Emitter, Manager};

#[cfg(target_os = "macos")]
mod macos_context_menu {
    use std::sync::atomic::{AtomicBool, Ordering};

    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::sel;
    use objc2_app_kit::{NSEvent, NSMenu, NSView, NSWindow, NSWindowButton};
    use objc2_foundation::NSPoint;
    use tauri::{App, AppHandle, Manager, WebviewWindow, WindowEvent};

    static PATCHED: AtomicBool = AtomicBool::new(false);

    // 与 tauri.conf trafficLightPosition 对齐；正式包冷启动会把按钮 origin.y
    // 清成 0（贴容器底）→ 同样 y 看起来偏下。钉死底部余量复现 tauri:dev
    // 里 macOS 残留的 origin.y，避免两端不一致。
    const TRAFFIC_LIGHT_X: f64 = 16.0;
    const TRAFFIC_LIGHT_Y: f64 = 25.0;
    const TRAFFIC_LIGHT_BOTTOM: f64 = 8.0;

    // Instead of suppressing menuForEvent: (which also breaks the JS contextmenu
    // event chain), we let the native menu build normally and intercept
    // willOpenMenu:withEvent: to clear the menu just before it is shown.
    // This keeps right-mouse-down events flowing to the frontend while hiding
    // the native Reload / Inspect Element menu.
    unsafe extern "C-unwind" fn suppress_will_open_menu(
        _this: &AnyObject,
        _cmd: Sel,
        menu: &NSMenu,
        _event: &NSEvent,
    ) {
        menu.removeAllItems();
    }

    /// 官方 wry `inset_traffic_lights` 同款，并显式钉垂直原点，避免冷启动竞态。
    unsafe fn inset_traffic_lights(native_window: &NSWindow, x: f64, y: f64) {
        let Some(close) = native_window.standardWindowButton(NSWindowButton::CloseButton) else {
            return;
        };
        let Some(mini) = native_window.standardWindowButton(NSWindowButton::MiniaturizeButton)
        else {
            return;
        };
        let zoom = native_window.standardWindowButton(NSWindowButton::ZoomButton);
        let Some(title_bar) = close.superview() else {
            return;
        };
        let Some(title_bar_container) = title_bar.superview() else {
            return;
        };

        let close_frame = close.frame();
        // title bar 高度 = 按钮高 + 顶 inset；按钮保留底部余量（对齐历史 dev）。
        let title_bar_frame_height = close_frame.size.height + y;
        let mut title_bar_rect = title_bar_container.frame();
        title_bar_rect.size.height = title_bar_frame_height;
        title_bar_rect.origin.y = native_window.frame().size.height - title_bar_frame_height;
        title_bar_container.setFrame(title_bar_rect);

        let space_between = mini.frame().origin.x - close_frame.origin.x;
        let mut buttons = vec![close, mini];
        if let Some(zoom) = zoom {
            buttons.push(zoom);
        }
        let max_bottom = (title_bar_frame_height - close_frame.size.height).max(0.0);
        let button_y = TRAFFIC_LIGHT_BOTTOM.clamp(0.0, max_bottom);
        for (index, button) in buttons.into_iter().enumerate() {
            let mut rect = button.frame();
            rect.origin.x = x + (index as f64) * space_between;
            // AppKit y 从容器底向上；钉死底部余量，避免正式包清成 0 后整组下沉。
            rect.origin.y = button_y;
            button.setFrameOrigin(NSPoint::new(rect.origin.x, rect.origin.y));
        }
    }

    fn position_traffic_lights(window: &WebviewWindow) {
        // 必须走 with_webview → NSView::window()，与历史可用路径一致。
        // ns_window() 裸指针强转在 objc2 下不可靠，会导致“改了没变化”。
        let _ = window.with_webview(|webview| unsafe {
            let native_view = &*webview.inner().cast::<NSView>();
            if let Some(native_window) = native_view.window() {
                inset_traffic_lights(&native_window, TRAFFIC_LIGHT_X, TRAFFIC_LIGHT_Y);
            }
        });
    }

    fn patch_context_menu(window: &WebviewWindow) {
        let _ = window.with_webview(|webview| unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let cls = view.class();
            if let Some(method) = cls.instance_method(sel!(willOpenMenu:withEvent:)) {
                let replacement: Imp = std::mem::transmute(
                    suppress_will_open_menu
                        as unsafe extern "C-unwind" fn(&AnyObject, Sel, &NSMenu, &NSEvent),
                );
                method.set_implementation(replacement);
            }
        });
    }

    pub fn reapply(app: &AppHandle) {
        if let Some(window) = app.get_webview_window("main") {
            position_traffic_lights(&window);
        }
    }

    pub fn install(app: &App) {
        if PATCHED.swap(true, Ordering::SeqCst) {
            return;
        }

        let Some(window) = app.get_webview_window("main") else {
            return;
        };

        position_traffic_lights(&window);
        patch_context_menu(&window);

        let reapply_window = window.clone();
        window.on_window_event(move |event| match event {
            WindowEvent::Resized(_)
            | WindowEvent::Moved(_)
            | WindowEvent::Focused(_)
            | WindowEvent::ThemeChanged(_)
            | WindowEvent::ScaleFactorChanged { .. } => {
                position_traffic_lights(&reapply_window);
            }
            _ => {}
        });

        // 正式包前端挂载 / setTitleBarStyle / window-state 恢复比 dev 晚，
        // 主题与首帧 layout 会把按钮打回默认位；拉长延迟再钉几次。
        let delayed = app.handle().clone();
        std::thread::spawn(move || {
            for delay_ms in [50_u64, 250, 800, 1600, 3200] {
                std::thread::sleep(std::time::Duration::from_millis(delay_ms));
                let _ = delayed.run_on_main_thread({
                    let handle = delayed.clone();
                    move || reapply(&handle)
                });
            }
        });
    }
}

/// 把临时目录放到与应用同一卷，避免 updater `rename` 触发 EXDEV（os error 18）。
///
/// 仅 macOS：跨卷 `.app` 安装是 macOS updater 的坑。Windows 上改写 `TEMP`/`TMP`
/// 会干扰 WebView2 / 托盘 / 安装器，极端情况下表现为启动时不断弹出新窗口。
fn align_temp_dir_with_app_volume() {
    #[cfg(not(target_os = "macos"))]
    {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        let app_path = resolve_app_install_path(&exe);
        let Ok(app_meta) = std::fs::metadata(&app_path) else {
            return;
        };

        let mut candidates: Vec<std::path::PathBuf> = Vec::new();
        if let Some(parent) = app_path.parent() {
            candidates.push(parent.join(".giteam-updater-tmp"));
        }
        if let Some(home) = std::env::var_os("HOME") {
            let home = std::path::PathBuf::from(home);
            candidates.push(home.join(".giteam").join("updater-tmp"));
            candidates.push(home.join("Library").join("Caches").join("giteam-updater"));
        }

        for candidate in candidates {
            if std::fs::create_dir_all(&candidate).is_err() {
                continue;
            }
            let Ok(tmp_meta) = std::fs::metadata(&candidate) else {
                continue;
            };
            if !same_fs_device(&app_path, &candidate, &app_meta, &tmp_meta) {
                continue;
            }
            std::env::set_var("TMPDIR", &candidate);
            return;
        }
    }
}

#[cfg(target_os = "macos")]
fn resolve_app_install_path(exe: &std::path::Path) -> std::path::PathBuf {
    // …/App.app/Contents/MacOS/binary → App.app
    if let (Some(macos), Some(contents), Some(bundle)) = (
        exe.parent(),
        exe.parent().and_then(|p| p.parent()),
        exe.parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent()),
    ) {
        let _ = macos;
        let _ = contents;
        if bundle.extension().and_then(|ext| ext.to_str()) == Some("app") {
            return bundle.to_path_buf();
        }
    }
    exe.to_path_buf()
}

#[cfg(target_os = "macos")]
fn same_fs_device(
    _a_path: &std::path::Path,
    _b_path: &std::path::Path,
    a: &std::fs::Metadata,
    b: &std::fs::Metadata,
) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev()
}

fn main() {
    // Updater 用 rename 安装；TMPDIR 与 .app 跨卷会触发 Cross-device link (os error 18)。
    align_temp_dir_with_app_volume();

    // macOS App Nap 抑制(全生命周期):Tahoe 的窗口节能判定会把本 app 的 WKWebView
    // DisplayLink 压到 ~10Hz(记忆图谱等 rAF 驱动渲染「一顿一顿」、切 Space 回来白屏,
    // 同根症状)。实测同机 wry 最小栈恒定全速而本 app 前台 10Hz、声明 activity 后恢复
    // 68-72Hz 且切 Space 回来不再粘滞。NSActivityUserInitiated(0x00FFFFFF | 1<<20)
    // | NSActivityLatencyCritical(0xFF<<32);token 不释放,进程存活即有效。
    #[cfg(target_os = "macos")]
    {
        use objc2::class;
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        unsafe {
            let pi: *mut AnyObject = msg_send![class!(NSProcessInfo), processInfo];
            let opts: u64 = (0x00FFFFFFu64 | (1u64 << 20)) | (0xFFu64 << 32);
            let reason = objc2_foundation::ns_string!("render-smoothness");
            let token: *mut AnyObject = msg_send![pi, beginActivityWithOptions: opts reason: reason];
            std::mem::forget(token);
        }
    }

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .manage(commands::watch::GitWorktreeWatcherState::default())
        .manage(commands::library::LibraryWatcherState::default())
        // 窗口状态持久化：保存/恢复 size、position、maximized（首次启动用 tauri.conf 默认）。
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&["desktop-pet"])
                .build(),
        );

    // 关到托盘后进程仍在；无单实例守卫时，再点快捷方式 / 安装器会再起一个进程 → 无限叠窗。
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }));
    }

    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_deep_link::init())
            // os 插件：platform()/type() 等编译期常量注入 window.__TAURI_OS_PLUGIN_INTERNALS__，
            // 前端平台检测不再依赖 UA（可被策略/缩减影响）。
            .plugin(tauri_plugin_os::init());
    }

    // agent 覆盖层（os_overlay）：NSPanel 转换经插件完成，仅 macOS。
    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(tauri_nspanel::init());
    }

    let app = builder
        .setup(|app| {
            // 统一权威数据根（~/.giteam），并迁入旧 Application Support / Tauri bundle 残留。
            giteam_core::pi_agent::migrate_legacy_tauri_data_into_canonical();
            let pi_dir = giteam_core::pi_agent::ensure_pi_agent_dir_env();
            // 私有 rg/fd（缺则下载到 ~/.giteam/bin）并注入 PATH；须早于 agent grep/find。
            let _ = giteam_core::pi_agent::ensure_agent_bins();
            // #35 诊断：asupersync connect 全生命周期日志，排查 Windows WSAENOTCONN 10057。
            // 落 PI_CODING_AGENT_DIR/asupersync-connect.log；asupersync 仅在设此环境变量时写文件。
            if let Some(dir) = pi_dir {
                std::env::set_var("ASUPERSYNC_CONNECT_LOG", dir.join("asupersync-connect.log"));
            }
            commands::ui::apply_saved_window_theme(app.handle());
            // 内置浏览器 controller（desktop 全局注入）：service 跨 session 持有，
            // 冷启动恢复 / set_session_options 重建 handle 时复用，避免 browser_use
            // 在热切/恢复后失效（旧 session 报「内置浏览器仅在桌面端可用」）。
            // CDP 版：chromiumoxide 经 Chrome DevTools Protocol 操作真实 Chrome，绕开 Tauri
            // 外部 URL 子 webview 的 IPC 断链（旧 TauriBrowserController 保留作 fallback，不再注入）。
            giteam_core::pi_agent::PiAgentService::global()
                .set_browser_controller(Some(commands::chromiumoxide_controller::new_controller()));
            // 电脑操作 controller（desktop 全局注入）：computer_use 工具的
            // 执行层（enigo 键鼠 + xcap 截屏 + os_overlay 引导标记）。与 browser
            // controller 同构，跨 session 热切/重建复用；CLI/control 路径无注入，
            // 工具返回「仅桌面端可用」。
            giteam_core::pi_agent::PiAgentService::global().set_os_controller(Some(
                commands::os_controller::new_controller(app.handle().clone()),
            ));
            // browser_use action 的 requestId 配对注册表（app state 共享）：
            // controller 注册 sender + eval JS，browser_event command 按 request_id 唤醒。
            app.manage(std::sync::Arc::new(
                commands::browser_controller::BrowserActionRegistry::default(),
            ));
            // 长驻 client.db 连接：WAL/-shm 随应用存活常驻，不再随命令级连接开关闪现。
            // 失败降级（不阻断启动）：各命令仍走 open_db 兜底，仅退化为旁路文件闪现。
            match commands::db::open_db(app.handle()) {
                Ok(conn) => {
                    app.manage(commands::db::PinnedClientDb(std::sync::Mutex::new(conn)));
                }
                Err(e) => eprintln!("pinned client.db open failed: {e}"),
            }
            // 钳制主窗口不超出当前屏幕可用区：Windows 高 DPI（125%/150%）+ 任务栏下，
            // 默认或恢复的窗口尺寸可能超出屏幕致底部被任务栏遮挡，需手动最大化才完整。
            if let Some(window) = app.get_webview_window("main") {
                let _ = clamp_window_to_monitor(&window);
            }
            // 系统托盘：关闭最小化到托盘时，点托盘图标或菜单恢复窗口、或真正退出。
            let _ = build_tray(app.handle());

            // 本地自动化调度（进程内 tick + 桌面通知）。
            commands::automation::start_automation_scheduler(app.handle().clone());

            #[cfg(target_os = "macos")]
            macos_context_menu::install(app);

            // 手机/HTTP control 发起的 prompt 也要把 agent 事件打进桌面 UI。
            {
                let handle = app.handle().clone();
                giteam_core::pi_agent::set_ui_event_hook(std::sync::Arc::new(move |event| {
                    let _ = handle.emit("giteam://agent-event", event);
                }));
            }

            // 首页消息流（系统检查 / home_notify / 任务失败）追加时即时推给前端。
            {
                let handle = app.handle().clone();
                giteam_core::pi_agent::set_home_feed_hook(std::sync::Arc::new(move || {
                    let _ = handle.emit("giteam://home-messages-changed", ());
                }));
            }

            // giteam://import?url=… 深链（落地页「在 Giteam 中打开」）→ 前端确认导入。
            #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        let text = url.to_string();
                        if text.starts_with("giteam://import") {
                            show_main_window(&handle);
                            commands::share::stash_pending_import_url(text.clone());
                            let _ = handle.emit("giteam://share-import", text);
                        }
                    }
                });
            }

            // 手机端模型开关 → 落盘 → 桌面低频轮询同步 UI（可见性仍互通）。
            // Composer 模型列表主路径为 GET /api/v1/mobile/models，不再依赖高频推送。
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let mut last_updated_at: Option<u64> = None;
                    loop {
                        let value = giteam_core::control::get_mobile_model_state_for_desktop()
                            .unwrap_or(serde_json::Value::Null);
                        let ts = value.get("updatedAt").and_then(|v| v.as_u64());
                        if !value.is_null() && ts != last_updated_at {
                            let _ = handle.emit("mobile-model-state-pulled", value);
                            last_updated_at = ts;
                        }
                        std::thread::sleep(std::time::Duration::from_secs(60));
                    }
                });
            }

            std::thread::spawn(|| {
                commands::giteam_cli::start_managed_mobile_service();
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::entire::run_entire_status_detailed,
            commands::entire::run_entire_explain_commit,
            commands::entire::run_entire_explain_commit_short,
            commands::entire::run_entire_explain_checkpoint,
            commands::entire::run_entire_explain_checkpoint_raw_transcript,
            commands::env::check_runtime_requirements,
            commands::env::check_runtime_dependency,
            commands::env::start_runtime_dependency_action,
            commands::env::get_runtime_dependency_action,
            commands::os_permissions::get_os_permissions,
            commands::os_permissions::request_os_permission,
            commands::os_permissions::open_os_permission_settings,
            os_overlay::os_overlay_ready,
            pet_window::pet_sync,
            pet_window::pet_ready,
            pet_window::pet_pointer,
            pet_window::pet_open_client,
            pet_window::pet_save_position,
            commands::release_notes::fetch_latest_release,
            commands::ui::pick_agent_attachments,
            commands::ui::read_agent_attachments_from_paths,
            commands::ui::read_clipboard_file_paths,
            commands::ui::read_clipboard_image_attachment,
            commands::ui::stage_agent_prompt_images,
            commands::office::office_run_manifest_begin,
            commands::office::office_run_manifest_diff,
            commands::office::office_turn_snapshots_list,
            commands::office::office_turn_snapshots_read,
            commands::office::office_turn_snapshots_gc,
            commands::ui::read_local_attachment_preview,
            commands::ui::append_ui_debug_log,
            commands::ui::document_quicklook_thumbnail,
            commands::ui::office_restore_previous_version,
            commands::ui::office_previous_version_count,
            commands::ui::open_local_path,
            commands::git::run_git_head_commit,
            commands::git::run_git_pull,
            commands::git::run_git_push,
            commands::git::run_git_commit,
            commands::git::run_git_show_patch,
            commands::git::run_git_recent_commits,
            commands::git::run_git_local_branches,
            commands::git::run_git_branch_commits,
            commands::git::run_git_commit_graph,
            commands::git::run_git_commit_changed_files,
            commands::git::run_git_commit_file_patch,
            commands::git::run_git_worktree_overview,
            commands::git::run_git_worktree_status_stat,
            commands::git::run_git_worktree_list,
            commands::git::run_git_worktree_file_patch,
            commands::git::run_git_worktree_file_content,
            commands::git::run_git_checkout_branch,
            commands::git::run_git_checkout_remote_branch,
            commands::git::run_git_discard_changes,
            commands::git::run_git_cherry_pick_commit,
            commands::git::run_git_revert_commit,
            commands::git::run_git_stage_file,
            commands::git::run_git_unstage_file,
            commands::git::run_git_create_branch,
            commands::git::run_git_delete_branch,
            commands::git::run_git_create_worktree_from_branch,
            commands::git::run_git_create_detached_worktree,
            commands::git::run_git_remove_worktree,
            commands::git::run_repo_terminal_command,
            commands::git::start_repo_terminal_session,
            commands::git::send_repo_terminal_input,
            commands::git::resize_repo_terminal_session,
            commands::git::read_repo_terminal_output,
            commands::git::complete_repo_terminal_input,
            commands::git::list_repo_terminal_completions,
            commands::git::clear_repo_terminal_session,
            commands::git::close_repo_terminal_session,
            commands::git::run_git_user_identity,
            commands::asset_graph::asset_graph_summary,
            commands::asset_graph::asset_graph_search,
            commands::asset_graph::asset_graph_subgraph,
            commands::asset_graph::asset_graph_full,
            commands::asset_graph::asset_graph_session_node,
            commands::asset_graph::asset_graph_sessions,
            commands::asset_graph::asset_graph_rebuild,
            commands::pi_agent::agent_runtime_info,
            commands::onboarding::onboarding_bootstrap_home,
            commands::onboarding::onboarding_get_state,
            commands::onboarding::onboarding_set_state,
            commands::onboarding::onboarding_home_dir,
            commands::onboarding::onboarding_get_profile,
            commands::pi_agent::agent_create_session,
            commands::pi_agent::agent_list_sessions,
            commands::pi_agent::agent_usage_stats,
            commands::pi_agent::agent_list_child_sessions,
            commands::pi_agent::agent_get_session,
            commands::pi_agent::agent_get_session_messages,
            commands::pi_agent::agent_get_session_message_page,
            commands::pi_agent::agent_prompt,
            commands::pi_agent::agent_steer,
            commands::pi_agent::agent_abort,
            commands::pi_agent::agent_abort_session,
            commands::pi_agent::agent_delete_session,
            commands::pi_agent::agent_list_providers,
            commands::pi_agent::agent_list_models,
            commands::pi_agent::agent_find_model,
            commands::pi_agent::agent_save_api_key,
            commands::pi_agent::agent_remove_api_key,
            commands::pi_agent::agent_has_credential,
            commands::pi_agent::agent_save_custom_provider,
            commands::pi_agent::agent_remove_custom_provider,
            commands::pi_agent::agent_connect_openai_compatible,
            commands::pi_agent::agent_update_provider_endpoint,
            commands::pi_agent::agent_refresh_provider_models,
            commands::pi_agent::agent_set_model,
            commands::pi_agent::agent_set_thinking,
            commands::pi_agent::agent_list_interactions,
            commands::pi_agent::agent_reply_interaction,
            commands::pi_agent::agent_set_auto_approve,
            commands::pi_agent::agent_set_permission_preset,
            commands::pi_agent::agent_set_session_options,
            commands::pi_agent::list_installed_agent_skills,
            commands::pi_agent::install_builtin_agent_skill,
            commands::pi_agent::remove_installed_agent_skills_by_path,
            commands::pi_agent::save_agent_skill_source_groups,
            commands::pi_agent::fetch_agent_skill_detail_api,
            commands::pi_agent::fetch_agent_skill_audit_api,
            commands::pi_agent::fetch_skillsmp_skill_search,
            commands::pi_agent::fetch_skillsmp_ai_search,
            commands::pi_agent_mcp::agent_mcp_list_services,
            commands::pi_agent_mcp::agent_mcp_list_tools,
            commands::pi_agent_mcp::agent_mcp_add_service,
            commands::pi_agent_mcp::agent_mcp_remove_service,
            commands::pi_agent_mcp::agent_mcp_connect_service,
            commands::pi_agent_mcp::agent_mcp_disconnect_service,
            commands::pi_agent_mcp::agent_mcp_authenticate_service,
            commands::pi_agent_plugins::plugin_marketplace_list,
            commands::pi_agent_plugins::plugin_icon_read,
            commands::pi_agent_plugins::plugin_icon_resolve,
            commands::pi_agent_plugins::plugin_install_from_git,
            commands::pi_agent_plugins::plugin_install_marketplace,
            commands::pi_agent_plugins::plugin_set_enabled,
            commands::pi_agent_plugins::plugin_remove,
            commands::pi_agent_plugins::plugin_set_skill_enabled,
            commands::pi_agent_plugins::plugin_detail,
            commands::pi_agent_plugins::plugin_set_hooks_trusted,
            commands::db::db_save_review_record,
            commands::db::db_list_review_records,
            commands::db::db_save_review_action,
            commands::db::db_list_review_actions,
            commands::db::db_add_repository,
            commands::db::db_list_repositories,
            commands::db::db_remove_repository,
            commands::library::library_settings_get,
            commands::library::library_storage_overview,
            commands::library::library_settings_set,
            commands::library::library_root,
            commands::library::library_bootstrap,
            commands::library::library_rescan,
            commands::library::library_list,
            commands::library::library_search,
            commands::library::library_pin,
            commands::library::library_hide_recent,
            commands::library::library_watch_start,
            commands::library::library_read_text,
            commands::library::library_read_binary,
            commands::library::library_write_binary,
            commands::library::library_migrate,
            commands::library::library_write_text,
            commands::library::library_trash,
            commands::library::library_restore,
            commands::library::library_purge,
            commands::library::library_trash_empty,
            commands::library::library_create_doc,
            commands::library::library_create_group,
            commands::library::library_groups,
            commands::library::library_rename,
            commands::library::library_move,
            commands::library::library_pick_files,
            commands::library::library_upload,
            commands::share::share_create,
            commands::share::share_import,
            commands::share::share_import_cancel,
            commands::share::share_take_pending_import,
            commands::automation::automation_list_tasks,
            commands::automation::automation_get_task,
            commands::automation::automation_create_task,
            commands::dashboard::dashboard_snapshot,
            commands::dashboard::dashboard_clear_stale_approvals,
            
            commands::curate::home_latest_curation,
            commands::home_feed::home_messages_list,
            commands::home_feed::system_inspect_run,
            commands::home_feed::home_proactive_get,
            commands::home_feed::home_proactive_set,
            commands::home_feed::system_inspect_last_run,
            commands::home_feed::system_data_dir,
            commands::automation::automation_update_task,
            commands::automation::automation_set_enabled,
            commands::automation::automation_delete_task,
            commands::automation::automation_list_runs,
            commands::automation::automation_run_now,
            commands::automation::automation_test_dingtalk_notify,
            remote_repo::commands::remote_repo,
            commands::db::pick_repository_folder,
            commands::ui::set_window_theme,
            commands::ui::reposition_macos_traffic_lights,
            commands::ui::open_external_url,
            commands::viewport_capture::capture_main_viewport,
            commands::browser_panel::open_browser_embedded,
            commands::browser_panel::select_browser_tab,
            commands::browser_panel::navigate_browser,
            commands::browser_panel::set_browser_bounds,
            commands::browser_panel::hide_browser,
            commands::browser_panel::hide_all_browser,
            commands::browser_panel::close_browser,
            commands::browser_panel::reload_browser,
            commands::browser_panel::browser_go,
            commands::browser_panel::browser_event,
            commands::ui::send_desktop_notification,
            commands::giteam_cli::giteam_cli_get_settings,
            commands::giteam_cli::giteam_cli_get_mobile_service_status,
            commands::giteam_cli::giteam_cli_start_mobile_service_background,
            commands::giteam_cli::giteam_cli_set_settings,
            commands::giteam_cli::giteam_cli_get_pair_code,
            commands::giteam_cli::giteam_cli_refresh_pair_code,
            commands::giteam_cli::giteam_cli_get_access_info,
            commands::giteam_cli::giteam_cloud_status,
            commands::giteam_cli::giteam_cloud_link,
            commands::giteam_cli::giteam_cloud_unlink,
            commands::giteam_cli::giteam_cloud_forget_key,
            commands::giteam_cli::giteam_cloud_rename_key,
            commands::giteam_cli::giteam_cloud_use_key,
            commands::giteam_cli::giteam_cloud_qr_payload,
            commands::giteam_cli::giteam_cloud_list_clients,
            commands::giteam_cli::giteam_cloud_disconnect_client,
            commands::control::set_mobile_model_state_from_desktop,
            commands::control::get_mobile_model_state_for_desktop,
            commands::watch::start_git_worktree_watcher,
            commands::watch::stop_git_worktree_watcher
        ])
        .build(tauri::generate_context!())
        .expect("failed to build tauri app");

    app.run(|app_handle, event| {
        match event {
            tauri::RunEvent::Exit => {
                giteam_core::pi_agent::PiAgentService::global().shutdown();
            }
            // macOS：关闭按钮 hide 到托盘后，点 Dock 图标走 Reopen 而不是再起进程。
            // 不处理的话图标点了没反应，窗口仍藏着。
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => show_main_window(app_handle),
            _ => {}
        }
    });
}

/// 钳制主窗口不超出当前屏幕可用区。最大化状态由 window-state 插件恢复、不干预；
/// 仅对非最大化的窗口，按 monitor 尺寸（扣除任务栏/dock + 标题栏余量）约束宽高并居中。
fn clamp_window_to_monitor(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    if window.is_maximized().unwrap_or(false) {
        return Ok(());
    }
    let Some(monitor) = window.current_monitor()? else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    // 全部转逻辑像素统一比较。
    let mon_w = monitor.size().width as f64 / scale;
    let mon_h = monitor.size().height as f64 / scale;
    // monitor.size() 是显示器全分辨率（含任务栏区），扣保守余量估算工作区：
    // Windows 任务栏约 48px + 标题栏，macOS/Linux dock 可变，统一取 80。
    let max_w = (mon_w - 16.0).max(640.0);
    let max_h = (mon_h - 80.0).max(480.0);
    let cur = window.outer_size()?;
    let cur_w = cur.width as f64 / scale;
    let cur_h = cur.height as f64 / scale;
    if cur_w <= max_w && cur_h <= max_h {
        return Ok(());
    }
    let new_w = cur_w.min(max_w).round();
    let new_h = cur_h.min(max_h).round();
    window.set_size(tauri::LogicalSize::new(new_w, new_h))?;
    let mon_pos = monitor.position();
    let mon_x = mon_pos.x as f64 / scale;
    let mon_y = mon_pos.y as f64 / scale;
    let x = (mon_x + (mon_w - new_w) / 2.0).round();
    let y = (mon_y + (mon_h - new_h) / 2.0).round();
    let _ = window.set_position(tauri::LogicalPosition::new(x, y));
    Ok(())
}

/// 从托盘 / Dock 图标 / 桌面宠物把主窗口拉回前台。
pub(crate) fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// 构建系统托盘图标与菜单。关闭按钮由前端按 `closeBehavior` 决定 hide（最小化到
/// 托盘）或 destroy（退出）；托盘提供「显示窗口」恢复、「退出 Giteam」真正关闭
/// （触发 `RunEvent::Exit` 走既有 pi_agent shutdown）。
fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = tauri::menu::MenuItem::with_id(app, "tray_show", "显示窗口", true, None::<&str>)?;
    let quit = tauri::menu::MenuItem::with_id(app, "tray_quit", "退出 Giteam", true, None::<&str>)?;
    let demo_marker = tauri::menu::MenuItem::with_id(
        app,
        "tray_guide_demo",
        "演示覆盖层标记",
        true,
        None::<&str>,
    )?;
    let menu = tauri::menu::Menu::with_items(app, &[&show, &demo_marker, &quit])?;
    #[cfg(not(target_os = "macos"))]
    let icon = app.default_window_icon().cloned();
    let mut builder = tauri::tray::TrayIconBuilder::new()
        .tooltip("Giteam")
        .menu(&menu)
        .menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => show_main_window(app),
            "tray_guide_demo" => {
                if let Err(err) = os_overlay::demo_guide_marker(app) {
                    eprintln!("覆盖层标记演示失败：{err}");
                }
            }
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // 左键单击恢复窗口（menu_on_left_click=false 让左键不弹菜单，改由这里处理）。
            if matches!(
                event,
                tauri::tray::TrayIconEvent::Click {
                    button: tauri::tray::MouseButton::Left,
                    ..
                }
            ) {
                show_main_window(tray.app_handle());
            }
        });
    // macOS 菜单栏用单色模板剪影（系统按深浅模式自动反色）；其余平台沿用窗口图标。
    #[cfg(target_os = "macos")]
    {
        let template = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?;
        builder = builder.icon(template).icon_as_template(true);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = icon {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}
