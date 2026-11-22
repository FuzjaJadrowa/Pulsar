use super::{is_terminal_event, terminal_event_succeeded, BridgeState, INTERNAL_BATCH_CANCEL_WAKE};
use crate::app::config::ConfigManager;
use crate::features::downloads::cancel_download_blocking;
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const SUBTASK_POLL_INTERVAL: Duration = Duration::from_millis(50);
const DEFAULT_CANCEL_GRACE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubtaskWaitOutcome {
    Succeeded,
    Failed,
    Cancelled,
}

pub fn wait_for_subtask<FCancel, FMsg>(
    sub_rx: &Receiver<Value>,
    cancel_flag: &AtomicBool,
    cancel_grace_timeout: Duration,
    mut on_cancel: FCancel,
    mut on_message: FMsg,
) -> SubtaskWaitOutcome
where
    FCancel: FnMut(),
    FMsg: FnMut(&Value),
{
    let mut cancel_sent = false;
    let mut cancel_deadline: Option<Instant> = None;

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            if !cancel_sent {
                on_cancel();
                cancel_sent = true;
                cancel_deadline = Some(Instant::now() + cancel_grace_timeout);
            }
            if let Some(deadline) = cancel_deadline {
                if Instant::now() >= deadline {
                    return SubtaskWaitOutcome::Cancelled;
                }
            }
        }

        let wait_time = if let Some(deadline) = cancel_deadline {
            deadline
                .saturating_duration_since(Instant::now())
                .min(SUBTASK_POLL_INTERVAL)
        } else {
            SUBTASK_POLL_INTERVAL
        };

        match sub_rx.recv_timeout(wait_time) {
            Ok(msg) => {
                if msg.get("type").and_then(Value::as_str) == Some(INTERNAL_BATCH_CANCEL_WAKE) {
                    continue;
                }
                if cancel_flag.load(Ordering::SeqCst) {
                    if is_terminal_event(&msg) {
                        return SubtaskWaitOutcome::Cancelled;
                    }
                    continue;
                }
                on_message(&msg);
                if is_terminal_event(&msg) {
                    return if terminal_event_succeeded(&msg) {
                        SubtaskWaitOutcome::Succeeded
                    } else {
                        SubtaskWaitOutcome::Failed
                    };
                }
            }
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => {
                return if cancel_flag.load(Ordering::SeqCst) {
                    SubtaskWaitOutcome::Cancelled
                } else {
                    SubtaskWaitOutcome::Failed
                };
            }
        }
    }
}

pub fn spawn_tauri_batch<T, FStart>(
    app_handle: AppHandle,
    state: &BridgeState,
    task_id: String,
    items: Vec<T>,
    sequential: bool,
    start_item: FStart,
) -> Result<String, String>
where
    T: Send + 'static,
    FStart: Fn(AppHandle, T, String) -> Result<String, String> + Send + Sync + 'static,
{
    let task_id = task_id.trim().to_string();
    if task_id.is_empty() {
        return Err("Task ID cannot be empty.".to_string());
    }
    if items.is_empty() {
        return Err("Batch items list cannot be empty.".to_string());
    }

    let cancel_flag = state.register_batch_cancel(task_id.clone());
    let max_concurrent = app_handle
        .state::<ConfigManager>()
        .config
        .lock()
        .map(|cfg| cfg.maximum_concurrent_processes.max(1) as usize)
        .unwrap_or(1);

    let app_handle_clone = app_handle.clone();
    let task_id_clone = task_id.clone();
    let start_item = Arc::new(start_item);

    std::thread::spawn(move || {
        let failed = Arc::new(AtomicBool::new(false));
        let total = items.len();

        let emit_event = |payload: Value| {
            let _ = app_handle_clone.emit("download-event", payload);
        };

        if sequential {
            for (idx, item) in items.into_iter().enumerate() {
                if cancel_flag.load(Ordering::SeqCst) {
                    break;
                }

                let sub_id = format!("{task_id_clone}_sub_{idx}");
                let bridge_state = app_handle_clone.state::<BridgeState>();
                let sub_rx = bridge_state.register_sub_listener(sub_id.clone());
                if !bridge_state.register_batch_subtask(&task_id_clone, &sub_id) {
                    bridge_state.unregister_sub_listener(&sub_id);
                    break;
                }

                let outcome = match start_item(app_handle_clone.clone(), item, sub_id.clone()) {
                    Ok(_) => wait_for_subtask(
                        &sub_rx,
                        &cancel_flag,
                        DEFAULT_CANCEL_GRACE_TIMEOUT,
                        || {
                            let _ =
                                cancel_download_blocking(app_handle_clone.clone(), sub_id.clone());
                        },
                        |msg| {
                            let sub_pct = msg.get("percent").and_then(Value::as_f64).unwrap_or(0.0);
                            let overall_pct = (((idx as f64) + (sub_pct / 100.0)) / (total as f64)
                                * 100.0)
                                .clamp(0.0, 100.0);
                            emit_event(serde_json::json!({
                                "type": "progress",
                                "id": task_id_clone,
                                "percent": overall_pct,
                                "item_index": idx + 1,
                                "item_count": total
                            }));
                        },
                    ),
                    Err(error) => {
                        if cancel_flag.load(Ordering::SeqCst) {
                            SubtaskWaitOutcome::Cancelled
                        } else {
                            emit_event(serde_json::json!({
                                "type": "item_error",
                                "id": task_id_clone,
                                "item_index": idx + 1,
                                "error": error
                            }));
                            SubtaskWaitOutcome::Failed
                        }
                    }
                };

                if outcome == SubtaskWaitOutcome::Failed && !cancel_flag.load(Ordering::SeqCst) {
                    failed.store(true, Ordering::SeqCst);
                }
                bridge_state.unregister_batch_subtask(&task_id_clone, &sub_id);
                bridge_state.unregister_sub_listener(&sub_id);
            }
        } else {
            let completed = Arc::new(AtomicUsize::new(0));
            let items_queue = Arc::new(Mutex::new(
                items.into_iter().enumerate().collect::<VecDeque<_>>(),
            ));

            let worker_count = max_concurrent.min(total).max(1);
            let mut threads = Vec::with_capacity(worker_count);
            for _ in 0..worker_count {
                let queue = items_queue.clone();
                let completed_ref = completed.clone();
                let cancel_ref = cancel_flag.clone();
                let app = app_handle_clone.clone();
                let tid = task_id_clone.clone();
                let failed_ref = failed.clone();
                let starter = start_item.clone();

                let handle = std::thread::spawn(move || loop {
                    if cancel_ref.load(Ordering::SeqCst) {
                        break;
                    }
                    let next_item = {
                        let Ok(mut q) = queue.lock() else {
                            break;
                        };
                        q.pop_front()
                    };

                    let Some((idx, item)) = next_item else {
                        break;
                    };

                    let sub_id = format!("{tid}_sub_{idx}");
                    let bridge_state = app.state::<BridgeState>();
                    let sub_rx = bridge_state.register_sub_listener(sub_id.clone());
                    if !bridge_state.register_batch_subtask(&tid, &sub_id) {
                        bridge_state.unregister_sub_listener(&sub_id);
                        break;
                    }

                    let outcome = match starter(app.clone(), item, sub_id.clone()) {
                        Ok(_) => wait_for_subtask(
                            &sub_rx,
                            &cancel_ref,
                            DEFAULT_CANCEL_GRACE_TIMEOUT,
                            || {
                                let _ = cancel_download_blocking(app.clone(), sub_id.clone());
                            },
                            |_| {},
                        ),
                        Err(error) => {
                            if cancel_ref.load(Ordering::SeqCst) {
                                SubtaskWaitOutcome::Cancelled
                            } else {
                                failed_ref.store(true, Ordering::SeqCst);
                                let _ = app.emit(
                                    "download-event",
                                    serde_json::json!({
                                        "type": "item_error",
                                        "id": tid,
                                        "item_index": idx + 1,
                                        "error": error
                                    }),
                                );
                                SubtaskWaitOutcome::Failed
                            }
                        }
                    };

                    if outcome == SubtaskWaitOutcome::Failed && !cancel_ref.load(Ordering::SeqCst) {
                        failed_ref.store(true, Ordering::SeqCst);
                    }
                    bridge_state.unregister_batch_subtask(&tid, &sub_id);
                    bridge_state.unregister_sub_listener(&sub_id);

                    if cancel_ref.load(Ordering::SeqCst) {
                        break;
                    }

                    let count = completed_ref.fetch_add(1, Ordering::SeqCst) + 1;
                    let pct = ((count as f64) / (total as f64) * 100.0).clamp(0.0, 100.0);
                    let _ = app.emit(
                        "download-event",
                        serde_json::json!({
                            "type": "progress",
                            "id": tid,
                            "percent": pct,
                            "item_index": count,
                            "item_count": total
                        }),
                    );
                });
                threads.push(handle);
            }

            for t in threads {
                let _ = t.join();
            }
        }

        if cancel_flag.load(Ordering::SeqCst) {
            emit_event(serde_json::json!({ "type": "cancelled", "id": task_id_clone }));
        } else {
            emit_event(serde_json::json!({
                "type": "finished",
                "id": task_id_clone,
                "success": !failed.load(Ordering::SeqCst)
            }));
        }

        let bridge_state = app_handle_clone.state::<BridgeState>();
        bridge_state.unregister_batch_cancel(&task_id_clone);
    });

    Ok(task_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn batch_cancel_reacts_immediately_without_subtask_progress_events() {
        let state = BridgeState::new();
        let batch_id = "batch-silent-1".to_string();
        let sub_id = "batch-silent-1_sub_0".to_string();

        let cancel_flag = state.register_batch_cancel(batch_id.clone());
        let sub_rx = state.register_sub_listener(sub_id.clone());
        assert!(state.register_batch_subtask(&batch_id, &sub_id));

        let cancel_called = Arc::new(AtomicBool::new(false));
        let cancel_called_clone = cancel_called.clone();
        let cancel_flag_worker = cancel_flag.clone();

        let start = Instant::now();
        let worker = std::thread::spawn(move || {
            wait_for_subtask(
                &sub_rx,
                &cancel_flag_worker,
                Duration::from_millis(120),
                || {
                    cancel_called_clone.store(true, Ordering::SeqCst);
                },
                |_| {},
            )
        });

        std::thread::sleep(Duration::from_millis(25));

        let collected = state
            .cancel_batch_and_collect_subtasks(&batch_id)
            .expect("batch should be registered");
        assert_eq!(collected, vec![sub_id.clone()]);

        let outcome = worker.join().unwrap();
        let elapsed = start.elapsed();

        assert_eq!(outcome, SubtaskWaitOutcome::Cancelled);
        assert!(cancel_called.load(Ordering::SeqCst));
        assert!(
            elapsed < Duration::from_secs(1),
            "Batch cancellation should not hang waiting for progress events (elapsed: {elapsed:?})"
        );
    }

    #[test]
    fn batch_cancel_exits_early_once_subtask_emits_cancelled_confirmation() {
        let state = BridgeState::new();
        let batch_id = "batch-confirm-1".to_string();
        let sub_id = "batch-confirm-1_sub_0".to_string();

        let cancel_flag = state.register_batch_cancel(batch_id.clone());
        let sub_rx = state.register_sub_listener(sub_id.clone());
        assert!(state.register_batch_subtask(&batch_id, &sub_id));

        let state_for_cancel = state.sub_listeners_handle();
        let sub_id_for_cancel = sub_id.clone();
        let cancel_flag_worker = cancel_flag.clone();

        let start = Instant::now();
        let worker = std::thread::spawn(move || {
            wait_for_subtask(
                &sub_rx,
                &cancel_flag_worker,
                Duration::from_secs(5),
                || {
                    if let Some(tx) = state_for_cancel.lock().unwrap().get(&sub_id_for_cancel) {
                        let _ = tx.send(json!({ "type": "cancelled", "id": sub_id_for_cancel }));
                    }
                },
                |_| {},
            )
        });

        std::thread::sleep(Duration::from_millis(20));
        state.cancel_batch_and_collect_subtasks(&batch_id);

        let outcome = worker.join().unwrap();
        assert_eq!(outcome, SubtaskWaitOutcome::Cancelled);
        assert!(
            start.elapsed() < Duration::from_millis(500),
            "Should exit immediately upon receiving cancelled confirmation rather than waiting full grace timeout"
        );
    }
}
