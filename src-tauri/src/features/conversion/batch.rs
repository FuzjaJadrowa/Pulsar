use super::*;
use crate::infrastructure::bridge::batch::spawn_tauri_batch;

#[tauri::command]
pub fn start_batch_convert(
    app_handle: AppHandle,
    state: State<BridgeState>,
    options: BatchConvertOptions,
) -> Result<String, String> {
    if options.items.is_empty() {
        return Err("Batch items list cannot be empty.".to_string());
    }

    let category = options.items[0]
        .category
        .as_deref()
        .unwrap_or("image")
        .trim()
        .to_lowercase();
    let sequential = category == "video" || category == "audio";

    spawn_tauri_batch(
        app_handle,
        &state,
        options.client_task_id,
        options.items,
        sequential,
        |app, mut item_opts, sub_id| {
            item_opts.client_task_id = Some(sub_id);
            start_convert_blocking(app, item_opts)
        },
    )
}
