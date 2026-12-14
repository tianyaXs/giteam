fn main() {
    let groups = giteam_core::pi_agent::list_plugin_marketplace_groups("/tmp").unwrap();
    let available: Vec<_> = groups
        .iter()
        .flat_map(|g| g.plugins.iter())
        .filter(|e| !e.installed && e.kind == giteam_core::pi_agent::PluginKind::Codex)
        .collect();
    let openai: Vec<_> = available
        .iter()
        .filter(|e| {
            e.marketplace
                .as_deref()
                .map(|m| m.starts_with("openai-"))
                .unwrap_or(false)
        })
        .collect();
    println!(
        "可安装总数 {}（OpenAI 官方库 {}）",
        available.len(),
        openai.len()
    );
    for e in &openai {
        let src_flag = if e.source_repo.is_some() {
            "远程"
        } else {
            "本地"
        };
        println!("  {} [{}] {}", e.id, src_flag, e.display_name);
    }
}
