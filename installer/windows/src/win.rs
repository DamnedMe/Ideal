//! Windows side: the window (tao + WebView2 through wry), the registry, and the
//! NSIS package and uninstaller run silently with their progress shown here.

use crate::payload;
use crate::plan::{self, Args, InstallChoice, Mode};
use serde_json::{json, Value};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Icon, WindowBuilder};
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
use winreg::RegKey;
use wry::{WebContext, WebViewBuilder};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const APP_EXE: &str = "Ideal.exe";
const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
const VERSION: &str = match option_env!("IDEAL_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

/// An Ideal already on this PC, from its uninstall entry.
#[derive(Clone, Debug)]
struct Existing {
    dir: PathBuf,
    uninstall_cmd: String,
    per_machine: bool,
}

enum UserEvent {
    /// a message for the page
    Js(Value),
    /// a message from the page
    Ipc(String),
    /// close the window with this exit code
    Exit(i32),
}

pub fn run(args: Args) -> i32 {
    if args.silent {
        return run_silent(&args);
    }
    match &args.mode {
        Mode::Update { pid, .. } if *pid == 0 => 0,
        _ => run_window(args),
    }
}

// ---------------------------------------------------------------------------------
// headless mode, for scripts and the CI smoke test

fn run_silent(args: &Args) -> i32 {
    let noop = |_: Value| {};
    let result = match &args.mode {
        Mode::Install => {
            let existing = find_existing();
            let choice = InstallChoice {
                dir: args.dir.clone().or_else(|| existing.as_ref().map(|e| e.dir.clone())).unwrap_or_else(default_dir),
                desktop: args.desktop,
                menu: args.menu,
                md: args.md,
                per_machine: existing.map(|e| e.per_machine).unwrap_or(false),
            };
            install(&choice, &noop)
        }
        Mode::Uninstall { dir } => uninstall(dir.clone(), args.wipe, &noop).map(|_| ()),
        Mode::Update { .. } => Ok(()),
    };
    match result {
        Ok(()) => 0,
        Err(e) => {
            let _ = std::fs::write(std::env::temp_dir().join("ideal-setup-error.txt"), &e);
            1
        }
    }
}

// ---------------------------------------------------------------------------------
// the window

fn run_window(args: Args) -> i32 {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let icon = window_icon();
    let window = match WindowBuilder::new()
        .with_title("Ideal Setup")
        .with_inner_size(LogicalSize::new(760.0, 500.0))
        .with_resizable(false)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_visible(false)
        .with_window_icon(icon.clone())
        .with_taskbar_icon(icon)
        .build(&event_loop)
    {
        Ok(w) => w,
        Err(_) => return classic_fallback(&args),
    };
    round_corners(window.hwnd() as isize);
    center(&window);

    let mut context = WebContext::new(Some(std::env::temp_dir().join("ideal-setup-webview")));
    let ipc_proxy = proxy.clone();
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_html(include_str!(concat!(env!("OUT_DIR"), "/index.html")))
        .with_background_color((9, 9, 11, 255))
        .with_devtools(false)
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(req.body().clone()));
        })
        .build(&window);
    let webview = match webview {
        Ok(w) => w,
        // no WebView2 runtime (rare on Windows 10/11): the classic NSIS wizard still works
        Err(_) => return classic_fallback(&args),
    };

    let mut app = App { args, proxy, existing: None, dir: PathBuf::new(), exit_code: 0 };

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if !app.busy() {
                    *control_flow = ControlFlow::ExitWithCode(app.exit_code);
                }
            }
            Event::UserEvent(UserEvent::Js(v)) => {
                let _ = webview.evaluate_script(&format!("window.setupReceive({v})"));
            }
            Event::UserEvent(UserEvent::Exit(code)) => {
                *control_flow = ControlFlow::ExitWithCode(code);
            }
            Event::UserEvent(UserEvent::Ipc(body)) => {
                let msg: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                match msg["cmd"].as_str().unwrap_or("") {
                    "ready" => {
                        app.ready();
                        window.set_visible(true);
                        window.set_focus();
                    }
                    "drag" => {
                        let _ = window.drag_window();
                    }
                    "minimize" => window.set_minimized(true),
                    "close" => {
                        if !app.busy() {
                            *control_flow = ControlFlow::ExitWithCode(app.exit_code);
                        }
                    }
                    "browse" => app.browse(),
                    "closeIdeal" => app.close_ideal(),
                    "install" => app.start_install(&msg),
                    "uninstall" => app.start_uninstall(&msg),
                    "launch" => {
                        launch_ideal(&app.dir);
                        *control_flow = ControlFlow::ExitWithCode(0);
                    }
                    "classic" => {
                        window.set_visible(false);
                        *control_flow = ControlFlow::ExitWithCode(classic_fallback(&app.args));
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    })
}

struct App {
    args: Args,
    proxy: EventLoopProxy<UserEvent>,
    existing: Option<Existing>,
    dir: PathBuf,
    exit_code: i32,
}

static BUSY: Mutex<bool> = Mutex::new(false);

impl App {
    fn busy(&self) -> bool {
        *BUSY.lock().unwrap()
    }

    fn send(&self, v: Value) {
        let _ = self.proxy.send_event(UserEvent::Js(v));
    }

    fn ready(&mut self) {
        self.existing = find_existing();
        let lang = ui_language();
        match self.args.mode.clone() {
            Mode::Install => {
                self.dir = self.args.dir.clone()
                    .or_else(|| self.existing.as_ref().map(|e| e.dir.clone()))
                    .unwrap_or_else(default_dir);
                self.send(json!({
                    "type": "init", "mode": "install", "lang": lang, "version": VERSION,
                    "dir": self.dir.to_string_lossy(), "existing": self.existing.is_some(),
                    "admin": self.existing.as_ref().map(|e| e.per_machine).unwrap_or(false),
                    "running": ideal_running(),
                }));
            }
            Mode::Uninstall { dir } => {
                self.dir = dir.or_else(|| self.existing.as_ref().map(|e| e.dir.clone())).unwrap_or_else(default_dir);
                self.send(json!({
                    "type": "init", "mode": "uninstall", "lang": lang, "version": installed_version().unwrap_or_default(),
                    "dir": self.dir.to_string_lossy(), "running": ideal_running(),
                }));
            }
            Mode::Update { pid, version } => {
                self.send(json!({ "type": "init", "mode": "update", "lang": lang, "version": version }));
                self.watch_update(pid);
            }
        }
    }

    fn browse(&mut self) {
        let start = self.dir.parent().map(Path::to_path_buf).unwrap_or_else(default_dir);
        if let Some(picked) = rfd::FileDialog::new().set_directory(start).pick_folder() {
            self.dir = plan::install_dir_for_pick(&picked);
            self.send(json!({ "type": "dir", "dir": self.dir.to_string_lossy() }));
        }
    }

    fn close_ideal(&self) {
        let proxy = self.proxy.clone();
        thread::spawn(move || {
            let closed = close_ideal_and_wait();
            let _ = proxy.send_event(UserEvent::Js(json!({ "type": "running", "running": !closed, "failed": !closed })));
        });
    }

    fn start_install(&mut self, msg: &Value) {
        if let Some(d) = msg["dir"].as_str().filter(|d| !d.trim().is_empty()) {
            self.dir = PathBuf::from(d.trim());
        }
        let choice = InstallChoice {
            dir: self.dir.clone(),
            desktop: msg["desktop"].as_bool().unwrap_or(true),
            menu: msg["menu"].as_bool().unwrap_or(true),
            md: msg["md"].as_bool().unwrap_or(true),
            per_machine: self.existing.as_ref().map(|e| e.per_machine).unwrap_or(false),
        };
        let proxy = self.proxy.clone();
        *BUSY.lock().unwrap() = true;
        thread::spawn(move || {
            let emit = |v: Value| {
                let _ = proxy.send_event(UserEvent::Js(v));
            };
            let result = install(&choice, &emit);
            *BUSY.lock().unwrap() = false;
            emit(match result {
                Ok(()) => json!({ "type": "done" }),
                Err(e) => json!({ "type": "error", "message": e }),
            });
        });
    }

    fn start_uninstall(&mut self, msg: &Value) {
        let wipe = msg["wipe"].as_bool().unwrap_or(false);
        let dir = Some(self.dir.clone());
        let proxy = self.proxy.clone();
        *BUSY.lock().unwrap() = true;
        thread::spawn(move || {
            let emit = |v: Value| {
                let _ = proxy.send_event(UserEvent::Js(v));
            };
            let result = uninstall(dir, wipe, &emit);
            *BUSY.lock().unwrap() = false;
            emit(match result {
                Ok(wiped) => json!({ "type": "done", "wiped": wiped }),
                Err(e) => json!({ "type": "error", "message": e }),
            });
        });
    }

    /// Silent auto-update: the package started us and runs on; follow it until it exits.
    fn watch_update(&self, pid: u32) {
        let proxy = self.proxy.clone();
        thread::spawn(move || {
            let start = Instant::now();
            let handle = Process::open(pid);
            loop {
                let alive = handle.as_ref().map(|h| h.wait(Duration::from_millis(400))).unwrap_or(false);
                if !alive || start.elapsed() > Duration::from_secs(300) {
                    break;
                }
                let pct = plan::update_percent(start.elapsed().as_secs_f64());
                let _ = proxy.send_event(UserEvent::Js(json!({ "type": "progress", "pct": pct, "phase": "phaseCopy" })));
            }
            let _ = proxy.send_event(UserEvent::Js(json!({ "type": "done" })));
            thread::sleep(Duration::from_millis(1200));
            let _ = proxy.send_event(UserEvent::Exit(0));
        });
    }
}

// ---------------------------------------------------------------------------------
// install and uninstall

fn install(choice: &InstallChoice, emit: &dyn Fn(Value)) -> Result<(), String> {
    if ideal_running() {
        return Err("Ideal is running: close it and try again.".into());
    }
    let setup = std::env::current_exe().map_err(|e| e.to_string())?;
    let work = std::env::temp_dir().join(format!("ideal-setup-{}", std::process::id()));
    std::fs::create_dir_all(&work).map_err(|e| format!("cannot create {}: {e}", work.display()))?;
    let package = work.join("Ideal-Package.exe");

    let mut last = Instant::now();
    let info = payload::extract(&setup, &package, |done, total| {
        if last.elapsed() > Duration::from_millis(120) {
            last = Instant::now();
            emit(json!({ "type": "progress", "pct": 8.0 * done as f64 / total.max(1) as f64, "phase": "phaseExtract" }));
        }
    })
    .map_err(|e| format!("cannot unpack the Ideal package: {e}"))?;

    emit(json!({ "type": "progress", "pct": 8, "phase": "phaseCopy" }));
    let mut child = Command::new(&package)
        .raw_arg(plan::package_args(choice))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("cannot start the Ideal package: {e}"))?;
    let mut pct = 8.0;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        thread::sleep(Duration::from_millis(300));
        pct = plan::install_percent(dir_size(&choice.dir), info.installed_size, pct);
        emit(json!({ "type": "progress", "pct": pct, "phase": if pct >= 92.0 { "phaseFinish" } else { "phaseCopy" } }));
    };
    let _ = std::fs::remove_dir_all(&work);

    if !status.success() {
        return Err(format!("the Ideal package ended with code {}", status.code().unwrap_or(-1)));
    }
    if !choice.dir.join(APP_EXE).exists() {
        return Err(format!("{} is missing after the install", choice.dir.join(APP_EXE).display()));
    }
    Ok(())
}

/// Returns whether the user data was deleted too.
fn uninstall(dir: Option<PathBuf>, wipe: bool, emit: &dyn Fn(Value)) -> Result<bool, String> {
    if ideal_running() {
        return Err("Ideal is running: close it and try again.".into());
    }
    let existing = find_existing();
    let dir = dir.or_else(|| existing.as_ref().map(|e| e.dir.clone())).ok_or("Ideal is not installed")?;
    let (exe, reg_args) = existing
        .as_ref()
        .and_then(|e| plan::split_command(&e.uninstall_cmd))
        .unwrap_or_else(|| (dir.join("Uninstall Ideal.exe"), "/currentuser".into()));
    if !exe.exists() {
        return Err(format!("{} not found", exe.display()));
    }
    emit(json!({ "type": "progress", "pct": 10, "phase": "phaseRemove" }));
    let before = dir_size(&dir).max(1);
    let mut child: Child = Command::new(&exe)
        .raw_arg(plan::uninstall_args(&reg_args, &dir))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("cannot start the uninstaller: {e}"))?;
    let mut pct: f64 = 10.0;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        thread::sleep(Duration::from_millis(300));
        let left = dir_size(&dir) as f64 / before as f64;
        pct = pct.max(10.0 + (1.0 - left.min(1.0)) * 80.0);
        emit(json!({ "type": "progress", "pct": pct, "phase": "phaseRemove" }));
    };
    if !status.success() {
        return Err(format!("the uninstaller ended with code {}", status.code().unwrap_or(-1)));
    }
    // with _?= NSIS leaves itself (and so the folder) behind. An Ideal that the
    // uninstaller had to close (e.g. relaunched by an update a moment earlier) can
    // also keep Ideal.exe locked for a while after it exits, and NSIS then skips it:
    // the uninstaller already removed everything else of ours, so clear what is
    // left, retrying for a few seconds
    for _ in 0..60 {
        if std::fs::remove_dir_all(&dir).is_ok() || !dir.exists() {
            break;
        }
        thread::sleep(Duration::from_millis(250));
    }
    let mut wiped = false;
    if wipe {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let data = PathBuf::from(appdata).join("Ideal");
            wiped = !data.exists() || std::fs::remove_dir_all(&data).is_ok();
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let _ = std::fs::remove_dir_all(PathBuf::from(local).join("ideal-updater"));
        }
    }
    emit(json!({ "type": "progress", "pct": 100, "phase": "phaseRemove" }));
    Ok(wiped)
}

/// No WebView2, or the person asked for it: the NSIS wizard as it always was.
fn classic_fallback(args: &Args) -> i32 {
    match &args.mode {
        Mode::Install => {
            let work = std::env::temp_dir().join(format!("ideal-setup-{}", std::process::id()));
            let package = work.join("Ideal-Package.exe");
            let ok = std::fs::create_dir_all(&work).is_ok()
                && std::env::current_exe().ok().map(|s| payload::extract(&s, &package, |_, _| {}).is_ok()).unwrap_or(false);
            if !ok {
                return 1;
            }
            let code = Command::new(&package).status().map(|s| s.code().unwrap_or(1)).unwrap_or(1);
            let _ = std::fs::remove_dir_all(&work);
            code
        }
        Mode::Uninstall { dir } => {
            let existing = find_existing();
            let dir = dir.clone().or_else(|| existing.as_ref().map(|e| e.dir.clone()));
            let (exe, rest) = existing
                .and_then(|e| plan::split_command(&e.uninstall_cmd))
                .or_else(|| dir.map(|d| (d.join("Uninstall Ideal.exe"), "/currentuser".to_string())))
                .unwrap_or_default();
            // --ideal-classic: the uninstaller must not hand over to this window again
            Command::new(exe).raw_arg(format!("{rest} --ideal-classic")).spawn().map(|_| 0).unwrap_or(1)
        }
        Mode::Update { .. } => 0,
    }
}

// ---------------------------------------------------------------------------------
// system helpers

fn default_dir() -> PathBuf {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Users\Public\AppData\Local"));
    local.join("Programs").join("Ideal")
}

fn find_existing() -> Option<Existing> {
    let roots = [
        (HKEY_CURRENT_USER, KEY_READ, false),
        (HKEY_LOCAL_MACHINE, KEY_READ | KEY_WOW64_64KEY, true),
        (HKEY_LOCAL_MACHINE, KEY_READ | KEY_WOW64_32KEY, true),
    ];
    for (hive, flags, per_machine) in roots {
        let Ok(list) = RegKey::predef(hive).open_subkey_with_flags(UNINSTALL_KEY, flags) else { continue };
        for name in list.enum_keys().flatten() {
            let Ok(key) = list.open_subkey_with_flags(&name, flags) else { continue };
            let display: String = key.get_value("DisplayName").unwrap_or_default();
            let cmd: String = key.get_value("UninstallString").unwrap_or_default();
            let is_ideal = (display == "Ideal" || display.starts_with("Ideal ")) && cmd.contains("Uninstall Ideal.exe");
            if !is_ideal {
                continue;
            }
            if let Some((exe, _)) = plan::split_command(&cmd) {
                if let Some(dir) = exe.parent() {
                    return Some(Existing { dir: dir.to_path_buf(), uninstall_cmd: cmd, per_machine });
                }
            }
        }
    }
    None
}

fn installed_version() -> Option<String> {
    let flags = KEY_READ;
    let list = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(UNINSTALL_KEY, flags).ok()?;
    list.enum_keys().flatten().find_map(|name| {
        let key = list.open_subkey_with_flags(&name, flags).ok()?;
        let display: String = key.get_value("DisplayName").ok()?;
        if display.starts_with("Ideal ") { key.get_value("DisplayVersion").ok() } else { None }
    })
}

fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(_) => e.metadata().map(|m| m.len()).unwrap_or(0),
            Err(_) => 0,
        })
        .sum()
}

fn hidden(cmd: &str) -> Command {
    let mut c = Command::new(cmd);
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

fn ideal_running() -> bool {
    hidden("tasklist")
        .args(["/FI", &format!("IMAGENAME eq {APP_EXE}"), "/NH", "/FO", "CSV"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_ascii_lowercase().contains("\"ideal.exe\""))
        .unwrap_or(false)
}

/// Asks Ideal to close (like the window's ×) and waits up to 15 s.
fn close_ideal_and_wait() -> bool {
    let _ = hidden("taskkill").args(["/IM", APP_EXE]).output();
    for _ in 0..50 {
        if !ideal_running() {
            return true;
        }
        thread::sleep(Duration::from_millis(300));
    }
    false
}

fn launch_ideal(dir: &Path) {
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    let exe = dir.join(APP_EXE);
    let _ = Command::new(&exe).current_dir(dir).creation_flags(DETACHED_PROCESS).spawn();
}

fn ui_language() -> &'static str {
    // primary language id of the Windows display language: 0x10 = Italian
    let langid = unsafe { windows_sys::Win32::Globalization::GetUserDefaultUILanguage() };
    if langid & 0x3ff == 0x10 { "it" } else { "en" }
}

fn round_corners(hwnd: isize) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    let pref = DWMWCP_ROUND;
    // Windows 11 only; on Windows 10 the call fails and the corners stay square
    unsafe {
        DwmSetWindowAttribute(hwnd as _, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &pref as *const _ as *const _, std::mem::size_of_val(&pref) as u32);
    }
}

fn center(window: &tao::window::Window) {
    if let Some(monitor) = window.current_monitor() {
        let m = monitor.size();
        let w = window.outer_size();
        let pos = monitor.position();
        window.set_outer_position(tao::dpi::PhysicalPosition::new(
            pos.x + (m.width as i32 - w.width as i32) / 2,
            pos.y + (m.height as i32 - w.height as i32) / 2,
        ));
    }
}

fn window_icon() -> Option<Icon> {
    // the exe's own icon resource (setup.rc), id 1
    Icon::from_resource(1, None).ok()
}

/// A process handle opened only to wait on it.
struct Process(windows_sys::Win32::Foundation::HANDLE);

impl Process {
    fn open(pid: u32) -> Option<Self> {
        use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE};
        let h = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        if h.is_null() { None } else { Some(Process(h)) }
    }

    /// true while the process is still running after `timeout`
    fn wait(&self, timeout: Duration) -> bool {
        use windows_sys::Win32::System::Threading::WaitForSingleObject;
        const WAIT_TIMEOUT: u32 = 0x102;
        unsafe { WaitForSingleObject(self.0, timeout.as_millis() as u32) == WAIT_TIMEOUT }
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

// the handle is only waited on
unsafe impl Send for Process {}
