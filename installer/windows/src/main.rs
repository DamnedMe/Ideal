//! Ideal Setup: the Windows installer window. It carries the electron-builder NSIS
//! package and runs it silently, so installs, auto-updates (electron-updater runs
//! the same package) and uninstalls keep using the tested NSIS logic underneath.
#![cfg_attr(windows, windows_subsystem = "windows")]

mod payload;
mod plan;
#[cfg(windows)]
mod win;

#[cfg(windows)]
fn main() {
    std::process::exit(win::run(plan::parse_args(std::env::args().skip(1))));
}

#[cfg(not(windows))]
fn main() {
    let args = plan::parse_args(std::env::args().skip(1));
    eprintln!("Ideal Setup runs on Windows only (parsed: {args:?})");
    std::process::exit(2);
}
