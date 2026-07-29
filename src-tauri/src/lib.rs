use enigo::{Enigo, Keyboard, Mouse, Settings, Key, Direction, Coordinate, Button as EnigoButton};
use rdev::{listen, Event, EventType, Key as RdevKey, Button as RdevButton};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;
use tokio::time::{sleep, Duration};
use tauri::{AppHandle, Emitter, Manager, State};

// ---------- Config del macro ----------

#[derive(Clone, Serialize, Deserialize)]
pub struct MacroConfig {
    pub search_text: String,
    pub click_x: i32,
    pub click_y: i32,
    pub cooldown_ms: u64,
}

pub struct MacroState {
    pub running: bool,
    pub config: Option<MacroConfig>,
}

pub struct AppState {
    pub macro_state: Arc<AsyncMutex<MacroState>>,
}

// ---------- Estado de captura (hotkey / coordenadas) ----------

#[derive(Clone, Copy, PartialEq)]
enum PickMode {
    Idle,
    Key,
    Mouse,
}

pub struct InputState {
    mode: StdMutex<PickMode>,
    hotkey: StdMutex<Option<RdevKey>>,
    hotkey_held: AtomicBool,
    mouse_x: AtomicI32,
    mouse_y: AtomicI32,
}

impl Default for InputState {
    fn default() -> Self {
        Self {
            mode: StdMutex::new(PickMode::Idle),
            hotkey: StdMutex::new(None),
            hotkey_held: AtomicBool::new(false),
            mouse_x: AtomicI32::new(0),
            mouse_y: AtomicI32::new(0),
        }
    }
}

// ---------- Loop del macro ----------

async fn run_macro_loop(app: AppHandle, state: Arc<AsyncMutex<MacroState>>) {
    let mut enigo = Enigo::new(&Settings::default()).unwrap();

    loop {
        let (should_run, config) = {
            let guard = state.lock().await;
            (guard.running, guard.config.clone())
        };
        if !should_run {
            break;
        }
        let Some(cfg) = config else { break };

        let _ = enigo.key(Key::Control, Direction::Press);
        let _ = enigo.key(Key::Unicode('f'), Direction::Click);
        let _ = enigo.key(Key::Control, Direction::Release);
        sleep(Duration::from_millis(150)).await;

        let _ = enigo.text(&cfg.search_text);
        let _ = enigo.key(Key::Return, Direction::Click);
        sleep(Duration::from_millis(150)).await;

        let _ = enigo.move_mouse(cfg.click_x, cfg.click_y, Coordinate::Abs);
        let _ = enigo.button(EnigoButton::Left, Direction::Click);
        sleep(Duration::from_millis(150)).await;

        let _ = enigo.key(Key::F5, Direction::Click);

        let _ = app.emit("macro-tick", ());
        sleep(Duration::from_millis(cfg.cooldown_ms)).await;
    }

    let _ = app.emit("macro-stopped", ());
}

#[tauri::command]
async fn start_macro(
    app: AppHandle,
    state: State<'_, AppState>,
    config: MacroConfig,
) -> Result<(), String> {
    let mut guard = state.macro_state.lock().await;
    if guard.running {
        return Ok(());
    }
    guard.running = true;
    guard.config = Some(config);
    drop(guard);

    let state_clone = state.macro_state.clone();
    tauri::async_runtime::spawn(run_macro_loop(app, state_clone));
    Ok(())
}

#[tauri::command]
async fn stop_macro(state: State<'_, AppState>) -> Result<(), String> {
    state.macro_state.lock().await.running = false;
    Ok(())
}

// ---------- Comandos de captura ----------

#[tauri::command]
fn start_key_picker(state: State<'_, Arc<InputState>>) {
    *state.mode.lock().unwrap() = PickMode::Key;
}

#[tauri::command]
fn start_mouse_picker(state: State<'_, Arc<InputState>>) {
    *state.mode.lock().unwrap() = PickMode::Mouse;
}

#[tauri::command]
fn cancel_picker(state: State<'_, Arc<InputState>>) {
    *state.mode.lock().unwrap() = PickMode::Idle;
}

// ---------- Handler global de rdev ----------

fn handle_event(event: Event, app: &AppHandle, state: &Arc<InputState>) {
    match event.event_type {
        EventType::MouseMove { x, y } => {
            state.mouse_x.store(x as i32, Ordering::Relaxed);
            state.mouse_y.store(y as i32, Ordering::Relaxed);
            if *state.mode.lock().unwrap() == PickMode::Mouse {
                let _ = app.emit("mouse-position", (x as i32, y as i32));
            }
        }
        EventType::ButtonPress(RdevButton::Left) => {
            if *state.mode.lock().unwrap() == PickMode::Mouse {
                let x = state.mouse_x.load(Ordering::Relaxed);
                let y = state.mouse_y.load(Ordering::Relaxed);
                *state.mode.lock().unwrap() = PickMode::Idle;
                let _ = app.emit("coordinate-picked", (x, y));
            }
        }
        EventType::KeyPress(key) => {
            let mode = *state.mode.lock().unwrap();
            if mode == PickMode::Key {
                *state.hotkey.lock().unwrap() = Some(key);
                *state.mode.lock().unwrap() = PickMode::Idle;
                let _ = app.emit("hotkey-picked", format!("{:?}", key));
            } else {
                let configured = *state.hotkey.lock().unwrap();
                if Some(key) == configured && !state.hotkey_held.load(Ordering::Relaxed) {
                    state.hotkey_held.store(true, Ordering::Relaxed);
                    let _ = app.emit("hotkey-pressed", ());
                }
            }
        }
        EventType::KeyRelease(key) => {
            if Some(key) == *state.hotkey.lock().unwrap() {
                state.hotkey_held.store(false, Ordering::Relaxed);
            }
        }
        _ => {}
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState {
            macro_state: Arc::new(AsyncMutex::new(MacroState {
                running: false,
                config: None,
            })),
        })
        .setup(|app| {
            let input_state = Arc::new(InputState::default());
            app.manage(input_state.clone());

            let app_handle = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(e) = listen(move |event| {
                    handle_event(event, &app_handle, &input_state);
                }) {
                    eprintln!("rdev listen error: {:?}", e);
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_macro,
            stop_macro,
            start_key_picker,
            start_mouse_picker,
            cancel_picker
        ])
        .run(tauri::generate_context!())
        .expect("error running tauri app");
}