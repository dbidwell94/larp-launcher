#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Err(e) = larp_launcher_lib::run() {
        eprintln!("larp launcher: {e:#}");
        std::process::exit(1);
    }
}
