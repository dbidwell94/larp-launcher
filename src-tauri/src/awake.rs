//! Keeping the screen on and the computer awake while a game runs.
//!
//! The locks live on one thread of their own: on Windows the request belongs to
//! the thread that made it, and on Linux it is held by D-Bus connections that
//! should not be dropped from wherever a game happened to exit.

use serde::Serialize;
use std::sync::mpsc::{channel, Sender};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AwakeStatus {
    pub active: bool,
    /// What could not be held (the system may still dim or sleep).
    pub error: Option<String>,
}

pub struct Awake {
    tx: Sender<bool>,
}

impl Awake {
    pub fn start(app: AppHandle) -> Self {
        let (tx, rx) = channel::<bool>();
        std::thread::spawn(move || {
            // Display (screen saver, dimming) and system (idle, sleep) are asked for
            // separately, so one being unavailable does not cost the other.
            let mut held: Vec<keepawake::KeepAwake> = Vec::new();
            for want in rx {
                if want == !held.is_empty() {
                    continue;
                }
                let mut status = AwakeStatus::default();
                if want {
                    let mut errors = Vec::new();
                    let display = keepawake::Builder::default()
                        .display(true)
                        .reason("A game is running")
                        .app_name("larp launcher")
                        .app_reverse_domain("dev.larp-launcher.app")
                        .create();
                    match display {
                        Ok(k) => held.push(k),
                        Err(e) => errors.push(format!("keeping the screen on: {e}")),
                    }
                    let system = keepawake::Builder::default()
                        .idle(true)
                        .sleep(true)
                        .reason("A game is running")
                        .app_name("larp launcher")
                        .app_reverse_domain("dev.larp-launcher.app")
                        .create();
                    match system {
                        Ok(k) => held.push(k),
                        Err(e) => errors.push(format!("keeping the computer from sleeping: {e}")),
                    }
                    status.active = !held.is_empty();
                    if !errors.is_empty() {
                        status.error = Some(format!("Could not hold off {}", errors.join("; or ")));
                    }
                } else {
                    held.clear();
                }
                let _ = app.emit("keep-awake", status);
            }
        });
        Awake { tx }
    }

    /// Holds the locks when `on`, lets them go otherwise. Repeats are ignored.
    pub fn set(&self, on: bool) {
        let _ = self.tx.send(on);
    }
}

#[cfg(test)]
mod machine {
    /// Holds both locks for a few seconds: cargo test -- --ignored hold_locks
    #[test]
    #[ignore]
    fn hold_locks() {
        let d = keepawake::Builder::default().display(true).reason("test").app_name("larp launcher").create();
        let s = keepawake::Builder::default().idle(true).sleep(true).reason("test").app_name("larp launcher").create();
        println!("display: {:?}, system: {:?}", d.as_ref().err(), s.as_ref().err());
        std::thread::sleep(std::time::Duration::from_secs(16));
    }
}
