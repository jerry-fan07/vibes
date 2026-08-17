// Vibes desktop entry point.
//
// This file is intentionally tiny — Tauri v2's convention is to put the
// actual app assembly (Builder, plugins, command registration) in lib.rs
// behind a `run()` function, and have both this binary and any future
// mobile entry point (src-tauri's generated mobile shims call
// `vibes_lib::run()` too) share it. See lib.rs for everything that matters.
//
// The `windows_subsystem` attribute suppresses the console window that
// would otherwise flash on launch on Windows release builds; it's a no-op
// on macOS/Linux.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    vibes_lib::run();
}
